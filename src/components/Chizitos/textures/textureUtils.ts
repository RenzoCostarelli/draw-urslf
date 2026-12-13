import * as THREE from "three";
import { type Rng } from "../model/rng";

/**
 * Herramientas para texturas procedurales que repiten sin costura.
 * Convención: se trabaja en coordenadas (u, v) ∈ [0, 1) y las filas de los
 * buffers crecen con v (las DataTexture no se dan vuelta: flipY = false).
 */

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Ruido de valor 2D en [0, 1] que repite cada `cellsX × cellsY` celdas. */
export function tileableValueNoise(cellsX: number, cellsY: number, rng: Rng) {
  const grid = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  return (u: number, v: number) => {
    const x = u * cellsX;
    const y = v * cellsY;
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const tx = smooth(x - fx);
    const ty = smooth(y - fy);
    const x0 = ((fx % cellsX) + cellsX) % cellsX;
    const y0 = ((fy % cellsY) + cellsY) % cellsY;
    const x1 = (x0 + 1) % cellsX;
    const y1 = (y0 + 1) % cellsY;
    const a = grid[y0 * cellsX + x0];
    const b = grid[y0 * cellsX + x1];
    const c = grid[y1 * cellsX + x0];
    const d = grid[y1 * cellsX + x1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

export interface WorleySample {
  /** Distancia al punto más cercano (en celdas). */
  f1: number;
  /** Distancia al segundo más cercano (en celdas). */
  f2: number;
  /** Celda del punto más cercano. */
  id: number;
}

/** Ruido celular (Worley) que repite cada `cells × cells` celdas. */
export function tileableWorley(cells: number, rng: Rng) {
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < px.length; i++) {
    px[i] = rng();
    py[i] = rng();
  }
  const out: WorleySample = { f1: 0, f2: 0, id: 0 };
  return (u: number, v: number): WorleySample => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let f1 = 1e9;
    let f2 = 1e9;
    let id = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const cy = iy + dy;
      const wy = ((cy % cells) + cells) % cells;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const wx = ((cx % cells) + cells) % cells;
        const w = wy * cells + wx;
        const ddx = cx + px[w] - x;
        const ddy = cy + py[w] - y;
        const d = ddx * ddx + ddy * ddy;
        if (d < f1) {
          f2 = f1;
          f1 = d;
          id = w;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
    out.f1 = Math.sqrt(f1);
    out.f2 = Math.sqrt(f2);
    out.id = id;
    return out;
  };
}

/**
 * Normal map (RGBA, espacio tangente, +y = +v) a partir de un mapa de altura,
 * con diferencias centrales. `wrapX`/`wrapY` para texturas que repiten.
 */
export function normalFromHeight(
  height: Float32Array,
  width: number,
  heightPx: number,
  strength: number,
  wrapX = true,
  wrapY = true,
): Uint8Array {
  const out = new Uint8Array(width * heightPx * 4);
  const at = (x: number, y: number) => {
    if (wrapX) x = (x + width) % width;
    else x = Math.min(width - 1, Math.max(0, x));
    if (wrapY) y = (y + heightPx) % heightPx;
    else y = Math.min(heightPx - 1, Math.max(0, y));
    return height[y * width + x];
  };
  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * width + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

export interface DataTextureOptions {
  color?: boolean;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
}

/** DataTexture RGBA con mipmaps, lista para usar. */
export function makeDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  { color = false, wrapS = THREE.RepeatWrapping, wrapT = THREE.RepeatWrapping }: DataTextureOptions = {},
) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Pasa un buffer de floats [0, 1] (1 o 3 canales) a RGBA de 8 bits. */
export function toRGBA(values: Float32Array, channels: 1 | 3): Uint8Array {
  const n = values.length / channels;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const v = values[i * channels + (channels === 1 ? 0 : c)];
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}
