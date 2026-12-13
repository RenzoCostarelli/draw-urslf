import * as THREE from "three";
import { PALITO_TYPES } from "../model/catalog";
import type { Part } from "../model/design";
import { chizitoCapsule, palitoAxis } from "../model/shapes";

/**
 * Colisionadores de las piezas: una cadena de cápsulas del mismo radio. El
 * chizito es una sola cápsula; el palito, unos tramos sobre su eje (sigue la
 * curva y la bisagra). Son las piezas reales: los golpes y los escombros usan
 * la misma forma que se ve.
 */

export interface Chain {
  points: THREE.Vector3[];
  radius: number;
}

/** Cadena de una pieza en el espacio del diseño; los palitos con `pieces` tramos como mucho. */
export function partChain(part: Part, pieces = 5): Chain {
  if (part.kind === "chizito") {
    const c = chizitoCapsule(part);
    return { points: [c.a, c.b], radius: c.radius };
  }
  const { points } = palitoAxis(part);
  const n = Math.max(1, Math.min(pieces, points.length - 1));
  const out: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) out.push(points[Math.round((i * (points.length - 1)) / n)].clone());
  return { points: out, radius: PALITO_TYPES[part.type].shape.radius };
}

/** La cadena llevada al mundo con la matriz `m` (reusa `out` si alcanza). */
export function transformChain(chain: Chain, m: THREE.Matrix4, out: THREE.Vector3[] = []) {
  chain.points.forEach((p, i) => (out[i] ??= new THREE.Vector3()).copy(p).applyMatrix4(m));
  out.length = chain.points.length;
  return out;
}

/**
 * Puntos más cercanos entre los segmentos p1q1 y p2q2 (Ericson, "Real-Time
 * Collision Detection" 5.1.9). Los deja en c1 y c2 y devuelve la distancia².
 */
export function closestSegments(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  c1: THREE.Vector3,
  c2: THREE.Vector3,
): number {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0;
  let t = 0;
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  if (a <= 1e-12 && e <= 1e-12) {
    s = 0;
    t = 0;
  } else if (a <= 1e-12) {
    t = clamp01(f / e);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      s = clamp01(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  c1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  c2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
  return c1.distanceToSquared(c2);
}

/** Distancia mínima entre dos cadenas ya en el mundo (y dónde), o null si están a más de `margin`. */
export function chainContact(
  a: THREE.Vector3[],
  ra: number,
  b: THREE.Vector3[],
  rb: number,
  margin = 0,
): { pointA: THREE.Vector3; pointB: THREE.Vector3; distance: number } | null {
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  let best = Infinity;
  const pointA = new THREE.Vector3();
  const pointB = new THREE.Vector3();
  const reach = ra + rb + margin;
  for (let i = 0; i < a.length - 1; i++) {
    for (let j = 0; j < b.length - 1; j++) {
      const d2 = closestSegments(a[i], a[i + 1], b[j], b[j + 1], c1, c2);
      if (d2 < best) {
        best = d2;
        pointA.copy(c1);
        pointB.copy(c2);
      }
    }
  }
  const distance = Math.sqrt(best);
  return distance < reach ? { pointA, pointB, distance } : null;
}
