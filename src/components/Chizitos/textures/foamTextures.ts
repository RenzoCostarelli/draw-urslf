import * as THREE from "three";
import { clamp, mulberry32, smoothstep } from "../model/rng";
import { makeDataTexture, normalFromHeight, tileableValueNoise, tileableWorley } from "./textureUtils";

/**
 * Superficie de chizito (espuma de maíz inflada, amarillo pálido, aceitosa) y de
 * miga (interior del palito).
 *
 * - Base apenas ondulada, irregular (domos parejos se leen como cáscara de limón).
 * - Poros y agujeritos de varios tamaños, con borde marcado y apenas levantado.
 * - Grano fino para que el reflejo no sea de plástico.
 * Los destellos de los cristalitos de aceite no van acá: los calcula el shader
 * (ver `foamMaterial`), así no dependen de la resolución de la textura.
 *
 * Salidas (repiten sin costura, se proyectan en triplanar):
 * - `normal`: normal map en espacio tangente.
 * - `data`: R = cavidad (oclusión y oscurecimiento), G = rugosidad,
 *   B = brillo del color (0.5 = neutro).
 */

export interface FoamTextures {
  normal: THREE.DataTexture;
  data: THREE.DataTexture;
}

interface PoreLayer {
  cells: number;
  /** Fracción de celdas con poro. */
  density: number;
  depth: number;
  /** Radio del poro (en celdas). */
  radius: [number, number];
}

/** Altura de la ondulación irregular de la superficie. */
const UNDULATION = 0.4;

const PORES: PoreLayer[] = [
  { cells: 6, density: 0.12, depth: 0.9, radius: [0.1, 0.2] },
  { cells: 16, density: 0.16, depth: 0.7, radius: [0.14, 0.28] },
  { cells: 38, density: 0.2, depth: 0.4, radius: [0.15, 0.28] },
];

export function createFoamTextures(size: number, seed: number): FoamTextures {
  const rng = mulberry32(seed);
  const waveA = tileableValueNoise(6, 6, rng);
  const waveB = tileableValueNoise(14, 14, rng);
  const waveC = tileableValueNoise(31, 31, rng);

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
  const grain = tileableValueNoise(250, 250, rng);
  const mottle = tileableValueNoise(8, 8, rng);

  const height = new Float32Array(size * size);
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const g = grain(u, v) - 0.5;

      // ondulación irregular (tres escalas)
      const wave = waveA(u, v) * 0.6 + waveB(u, v) * 0.3 + waveC(u, v) * 0.1 - 0.5;
      let h = UNDULATION * wave + g * 0.06;

      // poros: agujero de pared empinada con el borde apenas levantado
      let pore = 0;
      let rim = 0;
      for (const layer of pores) {
        const s = layer.worley(u, v);
        if (layer.roll[s.id] > layer.density) continue;
        const r = layer.rad[s.id];
        pore = Math.max(pore, (1 - smoothstep(r * 0.7, r, s.f1)) * layer.depth);
        rim = Math.max(rim, Math.exp(-(((s.f1 - r * 1.1) / (r * 0.25)) ** 2)) * layer.depth * 0.12);
      }
      h += rim - pore;

      const i = y * size + x;
      height[i] = h;
      const cavity = clamp(pore * 1.1, 0, 1);
      const rough = clamp(0.45 + g * 0.06 + cavity * 0.35 - wave * 0.08, 0, 1);
      const bright = 0.5 + (mottle(u, v) - 0.5) * 0.15 + wave * 0.1 - cavity * 0.3;
      data[i * 4] = cavity * 255;
      data[i * 4 + 1] = rough * 255;
      data[i * 4 + 2] = clamp(bright, 0, 1) * 255;
      data[i * 4 + 3] = 255;
    }
  }

  return {
    // la pendiente por píxel depende de la resolución: se compensa para que se vea igual
    normal: makeDataTexture(normalFromHeight(height, size, size, (40 * size) / 1024), size, size),
    data: makeDataTexture(data, size, size),
  };
}
