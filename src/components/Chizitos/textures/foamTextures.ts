import * as THREE from "three";
import { clamp, mulberry32, smoothstep } from "../model/rng";
import { makeDataTexture, normalFromHeight, tileableValueNoise, tileableWorley } from "./textureUtils";

/**
 * Superficie de chizito (fritura de maíz inflada, amarillo pálido) y de miga
 * (interior del palito). Un parche de la textura mide 14 mm en el chizito y
 * 7 mm en la miga (ver `assets`); las medidas de abajo son para 10 mm.
 *
 * La espuma es aire con paredes finas: la superficie no es una cáscara lisa con
 * agujeros sino **burbujas pegadas**, como un Cheese Ball:
 * - bultos blandos y redondos de 1 a 3 mm, unos sobre otros (los de ~6 mm van
 *   en la geometría), con grietas poco marcadas: la luz se difunde adentro de
 *   la espuma y no las deja oscuras;
 * - encima, un granulado cristalino de ~0.3 mm, facetado (conitos, no domos),
 *   que es lo que destella;
 * - pocos poros, en las grietas (burbujas que reventaron);
 * - manchas aceitosas de 2 a 5 mm: más lisas, brillan más.
 *
 * Los destellos de los cristalitos no van acá: los calcula el shader (ver
 * `foamMaterial`), así no dependen de la resolución de la textura.
 *
 * Salidas (repiten sin costura, se proyectan en triplanar):
 * - `normal`: normal map en espacio tangente.
 * - `data`: R = cavidad (oclusión y oscurecimiento), G = rugosidad,
 *   B = brillo del color (0.5 = neutro), A = mancha de aceite (0..1).
 */

export interface FoamTextures {
  normal: THREE.DataTexture;
  data: THREE.DataTexture;
}

interface PuffLayer {
  /** Celdas por parche (10 mm / cells = separación entre burbujas). */
  cells: number;
  /** Altura del bulto (en las unidades del mapa de altura). */
  height: number;
  /** Radio de la burbuja (en celdas). */
  radius: [number, number];
  /** Deformación del contorno (en celdas): las burbujas no son círculos. */
  warp: number;
  /** Exponente del domo (más bajo, costados más empinados); `facet`: cono. */
  profile: number | "facet";
}

interface PoreLayer {
  cells: number;
  /** Fracción de celdas con poro. */
  density: number;
  depth: number;
  /** Radio del poro (en celdas). */
  radius: [number, number];
}

// Los bultos grandes y marcados se leían como espuma de poliuretano: van muy
// suaves y manda el granulado cristalino (como en la fritura de verdad).
const PUFFS: PuffLayer[] = [
  { cells: 4, height: 0.45, radius: [0.6, 1], warp: 0.12, profile: 1 },
  { cells: 10, height: 0.22, radius: [0.55, 0.9], warp: 0.08, profile: 0.8 },
  // cristalitos
  { cells: 30, height: 0.3, radius: [0.55, 0.95], warp: 0.05, profile: "facet" },
  { cells: 58, height: 0.16, radius: [0.55, 0.95], warp: 0.05, profile: "facet" },
];

/** Poros: pocos, en las grietas entre burbujas. */
const PORES: PoreLayer[] = [
  { cells: 9, density: 0.25, depth: 0.9, radius: [0.18, 0.3] },
  { cells: 20, density: 0.25, depth: 0.5, radius: [0.2, 0.32] },
];

interface Bubble {
  /** Altura del bulto más alto en este punto (con su amplitud). */
  dome: number;
  /** Qué tan adentro de esa burbuja está el punto (1 en el centro, 0 en el borde). */
  t: number;
}

/**
 * Campo de burbujas que repite cada `cells × cells`: un punto por celda, cada
 * uno con su radio y su altura. Se queda con el bulto más alto de los vecinos
 * (las burbujas se pisan); tomar solo el punto más cercano deja escalones.
 */
function bubbleField(cells: number, radius: [number, number], profile: number | "facet", rng: () => number) {
  const n = cells * cells;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const rad = new Float32Array(n);
  const amp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = rng();
    py[i] = rng();
    rad[i] = radius[0] + rng() * (radius[1] - radius[0]);
    amp[i] = 0.45 + 0.55 * rng();
  }
  const out: Bubble = { dome: 0, t: 0 };
  return (u: number, v: number): Bubble => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let best = 0;
    let bestT = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = iy + dy;
      const wy = ((cy % cells) + cells) % cells;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const w = wy * cells + (((cx % cells) + cells) % cells);
        const ddx = cx + px[w] - x;
        const ddy = cy + py[w] - y;
        const r = rad[w];
        const t = 1 - (ddx * ddx + ddy * ddy) / (r * r);
        if (t <= 0) continue;
        const shape = profile === "facet" ? 1 - Math.sqrt(1 - t) : Math.pow(t, profile);
        const dome = shape * amp[w];
        if (dome > best) {
          best = dome;
          bestT = t;
        }
      }
    }
    out.dome = best;
    out.t = bestT;
    return out;
  };
}

export function createFoamTextures(size: number, seed: number): FoamTextures {
  const rng = mulberry32(seed);
  const warpU = tileableValueNoise(16, 16, rng);
  const warpV = tileableValueNoise(16, 16, rng);
  const warpFineU = tileableValueNoise(45, 45, rng);
  const warpFineV = tileableValueNoise(45, 45, rng);

  const puffs = PUFFS.map((layer) => ({
    ...layer,
    field: bubbleField(layer.cells, layer.radius, layer.profile, rng),
  }));

  const pores = PORES.map((layer) => {
    const n = layer.cells * layer.cells;
    const roll = new Float32Array(n);
    const rad = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      roll[i] = rng();
      rad[i] = layer.radius[0] + rng() * (layer.radius[1] - layer.radius[0]);
    }
    return { ...layer, worley: tileableWorley(layer.cells, rng), roll, rad };
  });
  const grain = tileableValueNoise(150, 150, rng);
  const mottle = tileableValueNoise(6, 6, rng);
  const oilA = tileableValueNoise(3, 3, rng);
  const oilB = tileableValueNoise(7, 7, rng);

  const height = new Float32Array(size * size);
  const data = new Uint8Array(size * size * 4);
  const bright = new Float32Array(size * size);
  let brightSum = 0;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const wu = warpU(u, v) - 0.5 + (warpFineU(u, v) - 0.5) * 0.5;
      const wv = warpV(u, v) - 0.5 + (warpFineV(u, v) - 0.5) * 0.5;

      // bultos blandos y cristalitos, cada capa encima de la anterior
      let h = 0;
      let open = 1; // 0 en el fondo de una grieta
      let top = 0; // qué tan arriba de su bulto grande está el punto (0..1)
      let crystal = 0;
      for (let l = 0; l < puffs.length; l++) {
        const layer = puffs[l];
        const k = (layer.warp * 2) / layer.cells;
        const { dome, t } = layer.field(u + wu * k, v + wv * k);
        h += dome * layer.height;
        if (l === 0) {
          open = smoothstep(0, 0.3, t);
          top = t;
        } else if (layer.profile === "facet") {
          crystal = Math.max(crystal, dome);
        } else {
          open = Math.min(open, smoothstep(0, 0.2, t) * 0.4 + 0.6);
        }
      }
      const crevice = 1 - open;

      // poros: solo donde hay grieta (burbujas reventadas)
      let pore = 0;
      if (crevice > 0.05) {
        for (const layer of pores) {
          const s = layer.worley(u + wu * 0.04, v + wv * 0.04);
          if (layer.roll[s.id] > layer.density) continue;
          const r = layer.rad[s.id];
          pore = Math.max(pore, (1 - smoothstep(r * 0.55, r, s.f1)) * layer.depth * crevice);
        }
      }

      const g = grain(u, v) - 0.5;
      h += g * 0.05 - pore;

      // manchas de aceite: más lisas (ver el shader: menos rugosidad, más clearcoat)
      const oil = smoothstep(0.48, 0.7, oilA(u, v) * 0.6 + oilB(u, v) * 0.4);

      const i = y * size + x;
      height[i] = h;
      // grietas apenas marcadas: la espuma deja pasar la luz
      const cavity = clamp(crevice * 0.2 + pore * 0.8, 0, 1);
      const rough = clamp(0.62 - top * 0.12 + cavity * 0.2 + g * 0.12 - oil * 0.3, 0, 1);
      data[i * 4] = cavity * 255;
      data[i * 4 + 1] = rough * 255;
      data[i * 4 + 3] = oil * 255;
      // puntas de los cristales más claras (escarcha), grietas más oscuras
      const b = (mottle(u, v) - 0.5) * 0.12 + top * 0.08 + crystal * 0.25 - cavity * 0.15;
      bright[i] = b;
      brightSum += b;
    }
  }
  // el brillo se centra en 0.5: la textura reparte luces y sombras pero no
  // cambia el color promedio (ese lo deciden los vertex colors)
  const brightMean = brightSum / (size * size);
  for (let i = 0; i < size * size; i++) data[i * 4 + 2] = clamp(0.5 + bright[i] - brightMean, 0, 1) * 255;

  return {
    // la pendiente por píxel depende de la resolución: se compensa para que se vea igual
    normal: makeDataTexture(normalFromHeight(height, size, size, (40 * size) / 1024), size, size),
    data: makeDataTexture(data, size, size),
  };
}
