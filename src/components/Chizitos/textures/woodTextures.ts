import * as THREE from "three";
import { clamp, mulberry32, smoothstep } from "../model/rng";
import {
  makeDataTexture,
  normalFromHeight,
  tileableValueNoise,
  toRGBA,
} from "./textureUtils";

/**
 * Madera de la mesa: tablas enteras a lo largo de v, barnizadas satinado.
 *
 * Todo el relieve va al normal map (nada de geometría): las juntas entre tablas
 * con el canto redondeado, el leve abombado de cada tabla, la veta (el leño
 * tardío queda apenas más alto), los poros y rayones finos del uso. El color
 * sale del mismo modelo, así relieve y dibujo coinciden.
 *
 * Veta: cada tabla es un corte de un tronco cuyo eje corre a lo largo de la
 * tabla a una profundidad que ondula. Los anillos son cilindros alrededor de
 * ese eje, así que la distancia al eje dibuja las "catedrales" de un corte
 * tangencial; con el eje muy de costado salen vetas casi rectas (corte radial).
 */

export interface WoodOptions {
  /** Píxeles a través de las tablas. */
  width: number;
  /** Píxeles a lo largo de la veta. */
  height: number;
  seed: number;
  /** Tablas por repetición de la textura. */
  planks: number;
  /** Lo que mide una repetición, en unidades de escena (1 = 10 cm). */
  tileAcross: number;
  tileAlong: number;
  /** Leño temprano (claro), leño tardío (las líneas de la veta) y fondo de las juntas. */
  early: THREE.ColorRepresentation;
  late: THREE.ColorRepresentation;
  gap: THREE.ColorRepresentation;
}

export interface WoodTextures {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

const TAU = Math.PI * 2;
/** Milímetros por unidad de escena. */
const MM = 100;

interface Board {
  /** Desplazamiento lateral del eje del tronco respecto del centro de la tabla (mm). */
  pith: number;
  /** Cuánto se corre el eje de costado a lo largo de la tabla (mm). */
  drift: number;
  driftPhase: number;
  /** Profundidad del eje bajo la cara (mm) y sus ondulaciones a lo largo. */
  depth: number;
  waves: [amplitude: number, phase: number][];
  /** Ancho de los anillos (mm). */
  spacing: number;
  jitterOffset: number;
  tone: number;
  warmth: number;
  /** Abombado de la tabla (mm, + convexa). */
  cup: number;
  knot: { x: number; y: number; r: number } | null;
}

function srgb(color: THREE.ColorRepresentation): [number, number, number] {
  const c = new THREE.Color(color).convertLinearToSRGB();
  return [c.r, c.g, c.b];
}

/**
 * Rayones finos (en px): trazos cortos en cualquier dirección y unos pocos
 * largos casi a lo largo de la veta, como de arrastrar platos.
 */
function scratchMap(
  W: number,
  H: number,
  pxMm: number,
  rng: () => number,
): Float32Array {
  const out = new Float32Array(W * H);
  const splat = (fx: number, fy: number, w: number) => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    for (let k = 0; k < 4; k++) {
      const dx = k & 1;
      const dy = k >> 1;
      const weight = w * (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
      const i = ((((y0 + dy) % H) + H) % H) * W + ((((x0 + dx) % W) + W) % W);
      if (weight > out[i]) out[i] = weight;
    }
  };
  const area = (W * pxMm * H * pxMm) / 1e6; // m²
  const count = Math.round(area * 260);
  for (let k = 0; k < count; k++) {
    const long = rng() < 0.08;
    const lengthPx = (long ? 70 + rng() * 200 : 3 + rng() * 30) / pxMm;
    let angle = long ? Math.PI / 2 + (rng() - 0.5) * 0.35 : rng() * Math.PI;
    const bend = ((rng() - 0.5) * (long ? 0.3 : 1.2)) / lengthPx;
    const strength = 0.15 + 0.85 * rng() ** 2;
    let x = rng() * W;
    let y = rng() * H;
    const steps = Math.ceil(lengthPx * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      splat(x, y, strength * Math.sqrt(Math.sin(Math.PI * t)));
      angle += bend * 0.5;
      x += Math.cos(angle) * 0.5;
      y += Math.sin(angle) * 0.5;
    }
  }
  return out;
}

export function createWoodTextures(o: WoodOptions): WoodTextures {
  const W = o.width;
  const H = o.height;
  const rng = mulberry32(o.seed);
  const acrossMm = o.tileAcross * MM;
  const alongMm = o.tileAlong * MM;
  const plankMm = acrossMm / o.planks;
  const pxMm = acrossMm / W;
  const cells = (mm: number, total: number) =>
    Math.max(1, Math.round(total / mm));

  // Ruidos: todos repiten con la textura
  const warpA = tileableValueNoise(
    cells(26, acrossMm),
    cells(150, alongMm),
    rng,
  );
  const warpB = tileableValueNoise(cells(8, acrossMm), cells(40, alongMm), rng);
  const ringJitter = tileableValueNoise(512, 1, rng);
  const fiber = tileableValueNoise(
    Math.round(W / 1.5),
    cells(28, alongMm),
    rng,
  );
  const pores = tileableValueNoise(W, Math.round(H / 8), rng);
  const clouds = tileableValueNoise(
    cells(70, acrossMm),
    cells(240, alongMm),
    rng,
  );
  const wear = tileableValueNoise(
    cells(140, acrossMm),
    cells(300, alongMm),
    rng,
  );

  const boards: Board[] = Array.from({ length: o.planks }, () => {
    const radial = rng() < 0.3;
    const side = rng() < 0.5 ? -1 : 1;
    return {
      pith: radial ? side * (75 + rng() * 90) : (rng() - 0.5) * 50,
      drift: (rng() - 0.5) * 18,
      driftPhase: rng() * TAU,
      depth: radial ? 12 + rng() * 25 : 22 + rng() * 50,
      waves: [
        [5 + rng() * 10, rng() * TAU],
        [2 + rng() * 5, rng() * TAU],
        [1 + rng() * 2.5, rng() * TAU],
      ],
      spacing: 2.6 + rng() * 2.6,
      jitterOffset: rng(),
      tone: 0.86 + rng() * 0.24,
      warmth: (rng() - 0.5) * 2,
      cup: (rng() - 0.3) * 0.5,
      knot:
        rng() < 0.4
          ? {
              x: (rng() - 0.5) * 0.5 * plankMm,
              y: rng() * alongMm,
              r: 4 + rng() * 6,
            }
          : null,
    };
  });

  const early = srgb(o.early);
  const late = srgb(o.late);
  const gapColor = srgb(o.gap);
  const scratches = scratchMap(W, H, pxMm, rng);

  const N = W * H;
  const hgt = new Float32Array(N);
  const albedo = new Float32Array(N * 3);
  const rough = new Float32Array(N);
  // Lo que depende solo de la fila: profundidad y corrimiento del eje de cada tabla
  const rowDepth = new Float32Array(o.planks);
  const rowPith = new Float32Array(o.planks);

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const yMm = v * alongMm;
    for (let p = 0; p < o.planks; p++) {
      const b = boards[p];
      let depth = b.depth;
      for (let k = 0; k < 3; k++)
        depth += b.waves[k][0] * Math.sin(TAU * (k + 1) * v + b.waves[k][1]);
      rowDepth[p] = depth * depth;
      rowPith[p] = b.pith + b.drift * Math.sin(TAU * v + b.driftPhase);
    }
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const i = y * W + x;
      const pu = u * o.planks;
      const pi = Math.floor(pu);
      const s = pu - pi;
      const b = boards[pi];
      const xMm = (s - 0.5) * plankMm;
      const edge = Math.min(s, 1 - s) * plankMm;

      // Distancia al eje del tronco: las ondas de profundidad dibujan las catedrales
      const dx = xMm - rowPith[pi];
      let R = Math.sqrt(dx * dx + rowDepth[pi]);
      R += (warpA(u, v) - 0.5) * 5 + (warpB(u, v) - 0.5) * 1.4;

      // Nudo: los anillos lo rodean y el centro es oscuro, con sus propios anillitos
      let knot = 0;
      let knotRing = 0;
      const kn = b.knot;
      if (kn) {
        let ky = yMm - kn.y;
        ky -= alongMm * Math.round(ky / alongMm);
        if (Math.abs(ky) < kn.r * 12) {
          const kx = xMm - kn.x;
          const kd = Math.sqrt(kx * kx + ky * ky * 0.3);
          const kf = kd / (kn.r * 2.4);
          R += Math.exp(-kf * kf) * kn.r * 1.8;
          knot = 1 - smoothstep(kn.r * 0.75, kn.r * 1.05, kd);
          const kp = kd / 1.1;
          knotRing = knot * (kp - Math.floor(kp));
        }
      }

      const q = R / b.spacing;
      const qj = q + (ringJitter(q / 512 + b.jitterOffset, 0) - 0.5) * 0.45;
      const phase = qj - Math.floor(qj);
      let lateWood = smoothstep(0.4, 0.95, phase);
      lateWood *= lateWood;

      const fib = fiber(u, v) - 0.5;
      const pore = smoothstep(0.66, 0.9, pores(u, v)) * (1 - 0.75 * lateWood);
      const cl = clouds(u, v) - 0.5;
      const wr = wear(u, v);
      const scr = scratches[i];

      // Junta: ranura angosta y oscura con el canto redondeado a los costados
      let gap = 0;
      let bevel = 0;
      if (edge < 12) {
        const g = edge / 0.8;
        const e = edge / 3.2;
        gap = Math.exp(-g * g);
        bevel = Math.exp(-e * e);
      }
      const across = 2 * s - 1;

      hgt[i] =
        lateWood * 0.05 +
        fib * 0.025 -
        pore * 0.07 -
        gap * 0.9 -
        bevel * 0.28 +
        b.cup * (1 - across * across) -
        knot * 0.03 -
        scr * 0.06;

      const t = clamp(
        lateWood * 0.7 + fib * 0.22 + cl * 0.3 + knot * 0.6 + knotRing * 0.3,
        0,
        1,
      );
      const shade =
        b.tone *
        (1 + cl * 0.12) *
        (1 - pore * 0.2) *
        (1 - bevel * 0.06) *
        (1 - knot * 0.35) *
        (1 + scr * 0.05);
      const warm = b.warmth;
      const tint0 = 1 + warm * 0.035;
      const tint2 = 1 - warm * 0.06;
      for (let k = 0; k < 3; k++) {
        const base =
          (early[k] + (late[k] - early[k]) * t) *
          shade *
          (k === 0 ? tint0 : k === 2 ? tint2 : 1);
        albedo[i * 3 + k] = clamp(
          base + (gapColor[k] - base) * gap * 0.85,
          0,
          1,
        );
      }
      rough[i] = clamp(
        0.6 +
          pore * 0.22 +
          gap * 0.45 +
          bevel * 0.05 +
          wr * 0.14 -
          lateWood * 0.03 +
          fib * 0.04 -
          knot * 0.06 +
          scr * 0.22,
        0,
        1,
      );
    }
  }

  return {
    map: makeDataTexture(toRGBA(albedo, 3), W, H, { color: true }),
    normalMap: makeDataTexture(normalFromHeight(hgt, W, H, 1 / pxMm), W, H),
    roughnessMap: makeDataTexture(toRGBA(rough, 1), W, H),
  };
}
