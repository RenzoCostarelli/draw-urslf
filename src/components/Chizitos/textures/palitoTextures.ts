import * as THREE from "three";
import { clamp, mulberry32, smoothstep } from "../model/rng";
import { makeDataTexture, normalFromHeight, tileableValueNoise, toRGBA } from "./textureUtils";

/**
 * Corteza de palito: u a lo largo del palito, v alrededor (repite en v).
 *
 * - Color: dorado con vetas de horneado estiradas a lo largo, la panza más
 *   clara (el lado que apoyaba en la bandeja), puntas más tostadas, pintitas
 *   quemadas y grietas que muestran la miga clara.
 * - Relieve: vetas, ampollas de la corteza, poros y grietas.
 * - Rugosidad: satinado general; las grietas son mate.
 */

export interface PalitoTextures {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

// 2026-12-14: un poco más claros y más amarillos (menos naranja), como los de la bolsa;
// después, otro toque apenas más amarillo claro
const BASES = ["#e6bc6e", "#ddb163", "#ecc77c", "#d7aa5b"];
const TOAST = new THREE.Color("#ae7835");
const PALE = new THREE.Color("#f0d69c");
const CRACK = new THREE.Color("#f2dfae");
const BURNT = new THREE.Color("#7a4520");

type Rgb = [number, number, number];
const rgb = (hex: string | THREE.Color): Rgb => {
  const c = typeof hex === "string" ? new THREE.Color(hex) : hex;
  // trabajamos en sRGB: el mapa se marca como SRGBColorSpace
  const s = c.clone().convertLinearToSRGB();
  return [s.r, s.g, s.b];
};

export function createPalitoTextures(variant: number, seed: number, width = 1024, height = 256): PalitoTextures {
  const rng = mulberry32(seed + variant * 7919);
  const W = width;
  const H = height;
  const N = W * H;

  const base = rgb(BASES[variant % BASES.length]);
  const toast = rgb(TOAST);
  const pale = rgb(PALE);
  const crack = rgb(CRACK);
  const burnt = rgb(BURNT);

  const albedo = new Float32Array(N * 3);
  const hgt = new Float32Array(N);
  const rough = new Float32Array(N);

  const streak = tileableValueNoise(7, 3, rng);
  const streakFine = tileableValueNoise(48, 20, rng);
  const mottled = tileableValueNoise(24, 8, rng);
  const grain = tileableValueNoise(300, 80, rng);
  const bellyPhase = rng();
  const toastBias = (rng() - 0.5) * 0.3;

  // ---------- Capa base ----------
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const belly = smoothstep(0.2, 1, Math.cos(2 * Math.PI * (v - bellyPhase)));
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const i = y * W + x;
      const endFactor = 1 - smoothstep(0, 0.07, Math.min(u, 1 - u));
      const sf = streakFine(u, v) - 0.5;
      const g = grain(u, v) - 0.5;
      const t =
        (streak(u, v) - 0.5) * 1.2 + sf * 0.5 + endFactor * 0.9 - belly * 0.6 + toastBias;
      const target = t > 0 ? toast : pale;
      const amount = Math.min(Math.abs(t), 1) * (t > 0 ? 0.75 : 0.7);
      for (let c = 0; c < 3; c++) {
        albedo[i * 3 + c] = (base[c] + (target[c] - base[c]) * amount) * (1 + g * 0.06);
      }
      hgt[i] = sf * 0.35 + g * 0.12 + (mottled(u, v) - 0.5) * 0.25;
      rough[i] = 0.5 + g * 0.12 + Math.max(t, 0) * 0.04;
    }
  }

  // ---------- Detalles estampados ----------
  const stamp = (count: number, radius: [number, number], fn: (i: number, k: number) => void) => {
    for (let n = 0; n < count; n++) {
      const cx = rng() * W;
      const cy = rng() * H;
      const rad = radius[0] + rng() * (radius[1] - radius[0]);
      const x0 = Math.floor(cx - rad - 1);
      const x1 = Math.ceil(cx + rad + 1);
      const y0 = Math.floor(cy - rad - 1);
      const y1 = Math.ceil(cy + rad + 1);
      for (let y = y0; y <= y1; y++) {
        const wy = ((y % H) + H) % H;
        for (let x = x0; x <= x1; x++) {
          if (x < 0 || x >= W) continue;
          const dx = (x + 0.5 - cx) / rad;
          const dy = (y + 0.5 - cy) / rad;
          const d = Math.hypot(dx, dy);
          if (d >= 1) continue;
          const k = (1 - d * d) ** 2;
          fn(wy * W + x, k);
        }
      }
    }
  };
  const tint = (i: number, color: Rgb, amount: number) => {
    for (let c = 0; c < 3; c++) albedo[i * 3 + c] += (color[c] - albedo[i * 3 + c]) * amount;
  };

  // ampollas de la corteza
  stamp(700, [2, 6], (i, k) => {
    hgt[i] += 0.6 * k;
    tint(i, toast, 0.08 * k);
    rough[i] -= 0.06 * k;
  });
  // poros
  stamp(1200, [0.8, 2], (i, k) => {
    hgt[i] -= 0.5 * k;
    for (let c = 0; c < 3; c++) albedo[i * 3 + c] *= 1 - 0.1 * k;
  });
  // pintitas quemadas
  stamp(350, [0.8, 1.6], (i, k) => tint(i, burnt, 0.6 * k));

  // grietas a lo largo
  for (let n = 0; n < 30; n++) {
    const len = 40 + rng() * 220;
    const x0 = rng() * (W - len);
    const yBase = rng() * H;
    const wobble = tileableValueNoise(8, 1, rng);
    const strength = 0.5 + rng() * 0.5;
    for (let x = Math.floor(x0); x < x0 + len; x++) {
      const along = (x - x0) / len;
      const fade = Math.sin(along * Math.PI) * strength;
      const yc = yBase + (wobble(along, 0) - 0.5) * 12;
      for (let dy = -3; dy <= 3; dy++) {
        const y = Math.round(yc) + dy;
        const wy = ((y % H) + H) % H;
        const d = (y - yc) / 1.1;
        const k = Math.exp(-d * d * 2) * fade;
        if (k < 0.01) continue;
        const i = wy * W + x;
        hgt[i] -= 0.9 * k;
        tint(i, crack, 0.5 * k);
        rough[i] += 0.15 * k;
      }
    }
  }

  for (let i = 0; i < N; i++) rough[i] = clamp(rough[i], 0.12, 1);

  return {
    map: makeDataTexture(toRGBA(albedo, 3), W, H, {
      color: true,
      wrapS: THREE.ClampToEdgeWrapping,
    }),
    normalMap: makeDataTexture(normalFromHeight(hgt, W, H, 4, false, true), W, H, {
      wrapS: THREE.ClampToEdgeWrapping,
    }),
    roughnessMap: makeDataTexture(toRGBA(rough, 1), W, H, {
      wrapS: THREE.ClampToEdgeWrapping,
    }),
  };
}
