import * as THREE from "three";
import { CHIZITO_TYPES, PALITO_TYPES } from "./catalog";
import type { ChizitoPart, PalitoPart } from "./design";

/**
 * Formas simplificadas de las piezas, en el espacio del muñeco, para el análisis
 * y (más adelante) los golpes: el chizito es una cápsula y el palito una
 * polilínea sobre su eje. Usan la misma matemática que la geometría (arco con
 * curvatura constante y bisagra del quebrado), sin los grumos.
 */

export interface Capsule {
  a: THREE.Vector3;
  b: THREE.Vector3;
  radius: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export function chizitoCapsule(part: ChizitoPart): Capsule {
  const { radius, halfLength } = CHIZITO_TYPES[part.type].shape;
  const q = new THREE.Quaternion(...part.quaternion);
  const p = new THREE.Vector3(...part.position);
  return {
    a: new THREE.Vector3(0, -halfLength, 0).applyQuaternion(q).add(p),
    b: new THREE.Vector3(0, halfLength, 0).applyQuaternion(q).add(p),
    radius,
  };
}

/** Volumen en unidades³ (cápsula). */
export function chizitoVolume(part: ChizitoPart) {
  const { radius: r, halfLength: h } = CHIZITO_TYPES[part.type].shape;
  return Math.PI * r * r * 2 * h + (4 / 3) * Math.PI * r ** 3;
}

/** Pedazo de palito que queda (fracciones del largo); [0, 1] si está entero. */
export function palitoSpan(part: PalitoPart): [number, number] {
  return part.span ?? [0, 1];
}

/** Largo del pedazo que queda. */
export function palitoLength(part: PalitoPart) {
  const [s0, s1] = palitoSpan(part);
  return PALITO_TYPES[part.type].shape.length * (s1 - s0);
}

export function palitoVolume(part: PalitoPart) {
  const { radius } = PALITO_TYPES[part.type].shape;
  return Math.PI * radius * radius * palitoLength(part);
}

/** Punto del arco de un tramo a distancia `s` del inicio (espacio local del tramo). */
function arcPoint(s: number, kappa: number, out: THREE.Vector3) {
  if (Math.abs(kappa) < 1e-6) return out.set(0, s, 0);
  const a = kappa * s;
  return out.set((1 - Math.cos(a)) / kappa, Math.sin(a) / kappa, 0);
}

/** Separación de las muestras del eje: menor que el diámetro de cualquier chizito. */
const AXIS_STEP = 0.008;

export interface PalitoAxis {
  /** Puntos del eje, de la punta inicial a la final. */
  points: THREE.Vector3[];
  /** Posición de cada punto a lo largo del palito entero (fracción del largo). */
  params: number[];
  /** Índice del punto de la bisagra (quebrado), o null. */
  hinge: number | null;
}

/**
 * Eje del palito en el espacio del muñeco, con una muestra cada 8 mm. En un
 * palito partido, solo el pedazo que queda (las muestras no se corren: los
 * cortes caen siempre sobre una muestra, ver `nearestAxisParam`).
 */
export function palitoAxis(part: PalitoPart): PalitoAxis {
  const { length, bend, hinge, radius } = PALITO_TYPES[part.type].shape;
  const perSegment = Math.max(4, Math.ceil((hinge === undefined ? length : length * Math.max(hinge, 1 - hinge)) / AXIS_STEP));
  const q = new THREE.Quaternion(...part.quaternion);
  const origin = new THREE.Vector3(...part.position);
  const local: THREE.Vector3[] = [];
  const params: number[] = [];

  if (hinge === undefined) {
    const kappa = bend / length;
    for (let i = 0; i <= perSegment; i++) {
      local.push(arcPoint((length * i) / perSegment, kappa, new THREE.Vector3()));
      params.push(i / perSegment);
    }
  } else {
    // Igual que <Palito>: el segundo tramo gira alrededor de Z sobre el borde de la bisagra
    const la = length * hinge;
    const lb = length - la;
    const ka = (bend * hinge) / la;
    const kb = (bend * (1 - hinge)) / lb;
    for (let i = 0; i <= perSegment; i++) {
      local.push(arcPoint((la * i) / perSegment, ka, new THREE.Vector3()));
      params.push((hinge * i) / perSegment);
    }
    const a = ka * la;
    const end = local[local.length - 1].clone();
    const tangent = new THREE.Vector3(Math.sin(a), Math.cos(a), 0);
    const side = new THREE.Vector3(-Math.cos(a), Math.sin(a), 0);
    const pivot = end.clone().addScaledVector(side, radius);
    const offset = end.clone().sub(pivot);
    const align = new THREE.Quaternion().setFromUnitVectors(UP, tangent);
    const bendQ = new THREE.Quaternion().setFromAxisAngle(Z, part.hinge ?? 0);
    for (let i = 1; i <= perSegment; i++) {
      const p = arcPoint((lb * i) / perSegment, kb, new THREE.Vector3()).applyQuaternion(align).add(offset);
      local.push(p.applyQuaternion(bendQ).add(pivot));
      params.push(hinge + ((1 - hinge) * i) / perSegment);
    }
  }

  // pedazo de un palito partido
  const [s0, s1] = palitoSpan(part);
  let first = 0;
  let last = local.length - 1;
  if (s0 > 0 || s1 < 1) {
    const eps = 1e-6;
    first = params.findIndex((s) => s >= s0 - eps);
    last = params.length - 1 - [...params].reverse().findIndex((s) => s <= s1 + eps);
  }
  const hingeIndex = hinge === undefined ? null : perSegment;

  return {
    points: local.slice(first, last + 1).map((p) => p.applyQuaternion(q).add(origin)),
    params: params.slice(first, last + 1),
    hinge: hingeIndex !== null && hingeIndex > first && hingeIndex < last ? hingeIndex - first : null,
  };
}

/** Fracción del largo de la muestra del eje más cercana a `point` (espacio del muñeco). */
export function nearestAxisParam(part: PalitoPart, point: THREE.Vector3) {
  const { points, params } = palitoAxis(part);
  let best = 0;
  let bestDist = Infinity;
  points.forEach((p, i) => {
    const d = p.distanceToSquared(point);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return { index: best, param: params[best], params, points };
}

/** Distancia de un punto al segmento ab. */
export function distanceToSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const ab = new THREE.Vector3().subVectors(b, a);
  const t = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(ab.lengthSq(), 1e-12), 0, 1);
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}

export function insideCapsule(p: THREE.Vector3, c: Capsule, margin = 0) {
  return distanceToSegment(p, c.a, c.b) <= c.radius + margin;
}
