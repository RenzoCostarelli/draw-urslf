import * as THREE from "three";
import { clamp, mulberry32 } from "../model/rng";
import { makeDataTexture, normalFromHeight, tileableValueNoise, toRGBA } from "./textureUtils";

/**
 * Papel y cartón: mantel de papel (con los pliegues del paquete) y el cartón
 * del plato. Fibra con ruido de valor en dos escalas más grano por píxel; los
 * pliegues van sobre el borde de la textura, así al repetirla forman la grilla
 * de dobleces de un mantel recién abierto.
 */

export interface PaperOptions {
  size: number;
  seed: number;
  color: THREE.ColorRepresentation;
  /** Pliegues en el borde de cada repetición. */
  creases: boolean;
  roughness: number;
}

export interface PaperTextures {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

/** Perfil del surco de un pliegue: valle con lomas suaves a los costados. */
function creaseProfile(d: number, sigma: number) {
  const a = Math.abs(d);
  return -Math.exp(-((a / sigma) ** 2)) + 0.32 * Math.exp(-(((a - 2.4 * sigma) / (1.3 * sigma)) ** 2));
}

export function createPaperTextures({ size, seed, color, creases, roughness }: PaperOptions): PaperTextures {
  const rng = mulberry32(seed);
  const fiber = tileableValueNoise(300, 300, rng);
  const clouds = tileableValueNoise(26, 26, rng);
  const jitterX = tileableValueNoise(9, 1, rng);
  const jitterY = tileableValueNoise(9, 1, rng);
  const strengthX = tileableValueNoise(5, 1, rng);
  const strengthY = tileableValueNoise(5, 1, rng);

  const c = new THREE.Color(color).convertLinearToSRGB();
  const base = [c.r, c.g, c.b];
  const N = size * size;
  const hgt = new Float32Array(N);
  const albedo = new Float32Array(N * 3);
  const rough = new Float32Array(N);
  const sigma = 3.4 * (size / 1024);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const i = y * size + x;
      const f = fiber(u, v) - 0.5;
      const cl = clouds(u, v) - 0.5;
      const g = (rng() - 0.5) * 0.07;
      let h = f * 0.22 + cl * 0.8 + g;
      let crease = 0;
      if (creases) {
        // distancia con signo (en px) al borde de la textura, con recorrido irregular
        const ox = (jitterX(v, 0) - 0.5) * 8 * (size / 1024);
        const oy = (jitterY(u, 0) - 0.5) * 8 * (size / 1024);
        const dx = ((x + ox + size * 1.5) % size) - size / 2;
        const dy = ((y + oy + size * 1.5) % size) - size / 2;
        const cx = creaseProfile(dx, sigma) * (0.55 + 0.6 * strengthX(v, 0));
        const cy = creaseProfile(dy, sigma) * (0.55 + 0.6 * strengthY(u, 0));
        crease = cx + cy;
        h += crease * 2.2;
      }
      hgt[i] = h;
      // el papel se aclara en el lomo del pliegue y tiene leves manchas
      const shade = 1 + cl * 0.05 + f * 0.03 - Math.max(-crease, 0) * 0.03 + Math.max(crease, 0) * 0.04;
      for (let k = 0; k < 3; k++) albedo[i * 3 + k] = clamp(base[k] * shade, 0, 1);
      rough[i] = clamp(roughness + f * 0.08 + Math.max(-crease, 0) * 0.05, 0, 1);
    }
  }

  return {
    map: makeDataTexture(toRGBA(albedo, 3), size, size, { color: true }),
    normalMap: makeDataTexture(normalFromHeight(hgt, size, size, 2.8), size, size),
    roughnessMap: makeDataTexture(toRGBA(rough, 1), size, size),
  };
}
