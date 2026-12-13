import * as THREE from "three";
import { mulberry32, type Rng } from "../model/rng";
import { makeDataTexture } from "./textureUtils";

/**
 * Sombra de hojas: campo de distancia con signo de ramas y hojas en un plano
 * perpendicular al sol, que repite cada `tile` unidades. Guardar la distancia
 * (y no la máscara) deja que el shader desenfoque cada fragmento lo que
 * corresponda con un solo `smoothstep`, nítido o muy difuso, con una lectura.
 *
 * Se descartó el follaje hecho con ruido (se veía como manchas): acá cada hoja
 * es una figura con punta, pecíolo y escorzo (girada respecto del sol), colgada
 * de ramitas que crecen con gravedad.
 *
 * - Canal R: ramas cercanas. Hojas reconocibles, apenas desenfocadas.
 * - Canal G: copa lejana. Grupos densos de hojas que llegan muy difusos, con
 *   claros por donde pasa el sol en manchas.
 *
 * Coordenadas: (x, y) en unidades de escena sobre el plano, con +y hacia
 * arriba (la gravedad tira hacia -y). El píxel (i, j) es el punto
 * ((i + 0.5) / size - 0.5, (j + 0.5) / size - 0.5) * tile.
 */

export interface LeafShadowOptions {
  size: number;
  seed: number;
  /** Lado del mosaico, en unidades de escena. */
  tile: number;
  /** Rango (±) del campo de cada capa: tiene que cubrir la penumbra más ancha. */
  range: readonly [near: number, far: number];
}

const DOWN = -Math.PI / 2;

/** Cuánto hay que girar `a` para llegar a `target` (el camino corto). */
function turn(a: number, target: number) {
  return Math.atan2(Math.sin(target - a), Math.cos(target - a));
}

/** Gaussiana aproximada (suma de uniformes), media 0 y desvío ~1. */
function gauss(rng: Rng) {
  return (rng() + rng() + rng() + rng() - 2) * 1.73;
}

/** Campo de distancia que repite; las figuras se unen con `min`. */
class Field {
  readonly d: Float32Array;
  private readonly size: number;
  private readonly tile: number;
  private readonly range: number;

  constructor(size: number, tile: number, range: number) {
    this.size = size;
    this.tile = tile;
    this.range = range;
    this.d = new Float32Array(size * size).fill(range);
  }

  /**
   * Une una figura centrada en (cx, cy) que entra en un círculo de radio
   * `radius`. `sdf` recibe coordenadas relativas al centro.
   */
  add(cx: number, cy: number, radius: number, sdf: (x: number, y: number) => number) {
    const S = this.size;
    const T = this.tile;
    const px = T / S;
    const d = this.d;
    const reach = radius + this.range;
    const i0 = Math.floor((cx - reach + T / 2) / px - 0.5);
    const i1 = Math.ceil((cx + reach + T / 2) / px - 0.5);
    const j0 = Math.floor((cy - reach + T / 2) / px - 0.5);
    const j1 = Math.ceil((cy + reach + T / 2) / px - 0.5);
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5) * px - T / 2 - cy;
      const row = (((j % S) + S) % S) * S;
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * px - T / 2 - cx;
        const k = row + (((i % S) + S) % S);
        // la figura entera queda más lejos que lo que ya hay: no hace falta evaluarla
        if (Math.sqrt(x * x + y * y) - radius >= d[k]) continue;
        const v = sdf(x, y);
        if (v < d[k]) d[k] = v;
      }
    }
  }

  /** Tramo de rama: cápsula que se afina de r0 a r1. */
  segment(x0: number, y0: number, x1: number, y1: number, r0: number, r1: number) {
    const hx = x1 - x0;
    const hy = y1 - y0;
    const len2 = Math.max(hx * hx + hy * hy, 1e-9);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    this.add(cx, cy, Math.sqrt(len2) / 2 + Math.max(r0, r1), (x, y) => {
      const px = x + cx - x0;
      const py = y + cy - y0;
      const h = Math.min(Math.max((px * hx + py * hy) / len2, 0), 1);
      const dx = px - hx * h;
      const dy = py - hy * h;
      return Math.sqrt(dx * dx + dy * dy) - (r0 + (r1 - r0) * h);
    });
  }

  /**
   * Hoja con base en (x, y) que apunta hacia `angle`: una vesica (dos arcos,
   * punta en los dos extremos) más ancha hacia la base y con la nervadura
   * curvada. `a` es media longitud y `c` medio ancho.
   */
  leaf(x: number, y: number, angle: number, a: number, c: number, taper: number, bend: number) {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const r = (a * a) / c / 2 + c / 2;
    const off = r - c;
    this.add(x + ca * a, y + sa * a, a * (1.05 + Math.abs(bend)), (px, py) => {
      const Y = px * ca + py * sa;
      const t = Y / a;
      let X = -px * sa + py * ca - bend * a * (1 - t * t);
      X *= 1 + taper * t;
      X = Math.abs(X);
      const Ya = Math.abs(Y);
      return (Ya - a) * off > X * a ? Math.sqrt(X * X + (Ya - a) * (Ya - a)) : Math.sqrt((X + off) * (X + off) + Ya * Ya) - r;
    });
  }
}

/** Hoja colgada de un pecíolo corto, con escorzo al azar. */
function hangLeaf(f: Field, rng: Rng, x: number, y: number, angle: number, scale: number) {
  angle += turn(angle, DOWN) * (0.15 + rng() * 0.3);
  const petiole = (0.04 + rng() * 0.06) * scale;
  const ex = x + Math.cos(angle) * petiole;
  const ey = y + Math.sin(angle) * petiole;
  f.segment(x, y, ex, ey, 0.012 * scale, 0.009 * scale);
  const a = (0.2 + rng() * 0.16) * scale;
  // escorzo: la hoja girada respecto del sol se ve más angosta o más corta
  const c = a * (0.42 + rng() * 0.16) * (0.45 + 0.55 * Math.sqrt(rng()));
  const length = Math.max(a * (0.6 + 0.4 * Math.sqrt(rng())), c * 1.3);
  f.leaf(ex, ey, angle + (rng() - 0.5) * 0.3, length, c, 0.12 + rng() * 0.16, (rng() - 0.5) * 0.3);
}

/** Rama que crece desde (x, y), se curva, se inclina con el peso y reparte hojas alternas. */
function growBranch(
  f: Field,
  rng: Rng,
  x: number,
  y: number,
  angle: number,
  length: number,
  radius: number,
  depth: number,
  leafScale: number,
) {
  const step = 0.1;
  const curl = (rng() - 0.5) * 0.5;
  let a = angle;
  let r = radius;
  let s = 0;
  let next = 0.12 + rng() * 0.2;
  let side = rng() < 0.5 ? 1 : -1;
  while (s < length) {
    a += curl * step + (rng() - 0.5) * 0.1 + turn(a, DOWN) * 0.035;
    const nx = x + Math.cos(a) * step;
    const ny = y + Math.sin(a) * step;
    s += step;
    const r1 = radius * (1 - (0.6 * s) / length);
    f.segment(x, y, nx, ny, r, r1);
    x = nx;
    y = ny;
    r = r1;
    if (s >= next) {
      next += 0.13 + rng() * 0.15;
      side = -side;
      if (depth > 0 && s < length * 0.8 && rng() < 0.17) {
        growBranch(f, rng, x, y, a + side * (0.45 + rng() * 0.5), length * (0.3 + rng() * 0.35), r * 0.85, depth - 1, leafScale);
      } else if (s > length * 0.12) {
        hangLeaf(f, rng, x, y, a + side * (0.55 + rng() * 0.6), leafScale * (0.85 + rng() * 0.3));
      }
    }
  }
  // brote de la punta
  hangLeaf(f, rng, x, y, a + (rng() - 0.5) * 0.3, leafScale * 0.8);
  hangLeaf(f, rng, x, y, a + 0.6 + rng() * 0.4, leafScale * 0.7);
  hangLeaf(f, rng, x, y, a - 0.6 - rng() * 0.4, leafScale * 0.7);
}

/** Copa lejana: grupos densos de hojas sueltas con claros entre grupos. */
function canopy(f: Field, rng: Rng, tile: number, clusters: number, clearing: [number, number]) {
  for (let k = 0; k < clusters; k++) {
    let cx = 0;
    let cy = 0;
    // claro elíptico alrededor del centro del mosaico (donde está el plato)
    for (let tries = 0; tries < 20; tries++) {
      cx = (rng() - 0.5) * tile;
      cy = (rng() - 0.5) * tile;
      if ((cx / clearing[0]) ** 2 + (cy / clearing[1]) ** 2 > 1) break;
    }
    const spread = 0.6 + rng() * 0.8;
    const count = Math.round(90 + rng() * 80);
    for (let n = 0; n < count; n++) {
      const x = cx + gauss(rng) * spread;
      const y = cy + gauss(rng) * spread * 0.8;
      const angle = DOWN + (rng() - 0.5) * 3.6;
      const a = 0.15 + rng() * 0.13;
      const c = a * (0.42 + rng() * 0.16) * (0.45 + 0.55 * Math.sqrt(rng()));
      f.leaf(x, y, angle, Math.max(a * (0.6 + 0.4 * rng()), c * 1.3), c, 0.15, (rng() - 0.5) * 0.3);
    }
  }
}

/** Los dos campos, codificados en R (cercano) y G (lejano): 0.5 es el borde de la hoja. */
export function bakeLeafShadow({ size, seed, tile, range }: LeafShadowOptions): Uint8Array {
  const rng = mulberry32(seed);

  const near = new Field(size, tile, range[0]);
  const branches = 7;
  for (let b = 0; b < branches; b++) {
    // las ramas entran desde arriba y de costado, repartidas a lo ancho
    const x = ((b + rng() * 0.8) / branches - 0.5) * tile;
    const y = tile * (0.15 + rng() * 0.3);
    const angle = DOWN + (rng() - 0.5) * 1.6;
    growBranch(near, rng, x, y, angle, 4 + rng() * 4, 0.04 + rng() * 0.015, 2, 1);
  }

  // La copa llega muy desenfocada: alcanza con media resolución
  const half = size >> 1;
  const far = new Field(half, tile, range[1]);
  canopy(far, rng, tile, 18, [5.5, 2.8]);

  const encode = (d: number, r: number) => Math.round(Math.min(Math.max(d / r, -1), 1) * 127.5 + 127.5);
  const out = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    const fy = (j + 0.5) / 2 - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const r0 = ((y0 + half) % half) * half;
    const r1 = ((y0 + 1) % half) * half;
    for (let i = 0; i < size; i++) {
      const fx = (i + 0.5) / 2 - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const c0 = (x0 + half) % half;
      const c1 = (x0 + 1) % half;
      const fd =
        (far.d[r0 + c0] * (1 - tx) + far.d[r0 + c1] * tx) * (1 - ty) + (far.d[r1 + c0] * (1 - tx) + far.d[r1 + c1] * tx) * ty;
      const k = (j * size + i) * 4;
      out[k] = encode(near.d[j * size + i], range[0]);
      out[k + 1] = encode(fd, range[1]);
      out[k + 2] = 0;
      out[k + 3] = 255;
    }
  }
  return out;
}

export function createLeafShadowTexture(options: LeafShadowOptions): THREE.DataTexture {
  return makeDataTexture(bakeLeafShadow(options), options.size, options.size);
}
