import * as THREE from "three";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { chizitoCapsule, palitoAxis } from "../model/shapes";

/**
 * Cómo cae un muñeco que se suelta sobre el plato (lo usan la prueba del
 * constructor y el sandbox de movimiento): cuánto baja hasta apoyarse y, si no
 * se sostiene, alrededor de qué borde vuelca y hasta qué ángulo.
 */

/**
 * Ángulo hasta el que vuelca: se gira el muñeco alrededor del borde de apoyo
 * hasta que alguna pieza toca el piso (no un ángulo fijo: si ya arranca
 * inclinado, cae menos).
 */
function restingAngle(design: DollDesign, pivot: THREE.Vector3, axis: THREE.Vector3) {
  // puntos bajos de cada pieza, relativos al pivote (y = 0 es el piso)
  const samples: { p: THREE.Vector3; r: number }[] = [];
  for (const part of design.parts) {
    if (part.kind === "chizito") {
      const c = chizitoCapsule(part);
      for (let i = 0; i <= 4; i++) samples.push({ p: c.a.clone().lerp(c.b, i / 4).sub(pivot), r: c.radius });
    } else {
      const { points } = palitoAxis(part);
      for (let i = 0; i < points.length; i += 3) samples.push({ p: points[i].clone().sub(pivot), r: 0.02 });
    }
  }
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const step = 0.02;
  for (let angle = step; angle < Math.PI / 2; angle += step) {
    q.setFromAxisAngle(axis, angle);
    for (const s of samples) {
      // lo que ya tocaba el piso en el pivote no cuenta
      if (s.p.length() < s.r + 0.03) continue;
      if (v.copy(s.p).applyQuaternion(q).y - s.r < -0.004) return Math.max(angle - step, 0.1);
    }
  }
  return Math.PI / 2;
}

/** La prueba (al entrar al modo libre): lo que tarda en caer al plato y, si no se para, en volcar. */
export const FALL_TIME = 0.55;
export const TIP_TIME = 0.7;

export function easeOutBounce(x: number) {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

export interface FallPlan {
  /** Cuánto se mueve en Y hasta que lo más bajo toca el piso. */
  drop: number;
  /** Punto del borde de apoyo sobre el que vuelca (espacio del diseño). */
  pivot: THREE.Vector3;
  tipAxis: THREE.Vector3;
  tipAngle: number;
  tips: boolean;
  sways: boolean;
}

export function fallPlan(anatomy: Anatomy, design: DollDesign): FallPlan {
  const com = new THREE.Vector3(...anatomy.centerOfMass);
  const ground = anatomy.groundY;
  const pts = anatomy.support.map((p) => new THREE.Vector2(p[0], p[2]));
  const c = new THREE.Vector2(com.x, com.z);
  // punto del borde de apoyo más cercano al centro de masa
  let pivot2 = pts[0]?.clone() ?? c.clone();
  if (pts.length >= 2) {
    let best = Infinity;
    const edges = pts.length === 2 ? [[0, 1]] : pts.map((_, i) => [i, (i + 1) % pts.length]);
    for (const [i, j] of edges) {
      const a = pts[i];
      const ab = pts[j].clone().sub(a);
      const t = THREE.MathUtils.clamp(c.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-8), 0, 1);
      const q = a.clone().addScaledVector(ab, t);
      const d = q.distanceTo(c);
      if (d < best) {
        best = d;
        pivot2 = q;
      }
    }
  }
  const towards = c.clone().sub(pivot2);
  const dir = towards.lengthSq() > 1e-6 ? new THREE.Vector3(towards.x, 0, towards.y).normalize() : new THREE.Vector3(0, 0, 1);
  const pivot = new THREE.Vector3(pivot2.x, ground, pivot2.y);
  const tipAxis = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const tips = anatomy.balance === "se cae";
  return {
    drop: -ground,
    pivot,
    tipAxis,
    tipAngle: tips ? restingAngle(design, pivot, tipAxis) : 0,
    tips,
    sways: anatomy.balance === "dinámico",
  };
}
