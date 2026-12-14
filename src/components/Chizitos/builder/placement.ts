import * as THREE from "three";
import {
  CHIZITO_ORDER,
  CHIZITO_TYPES,
  EVERYDAY_PALITO,
  PALITO_TYPES,
  type ChizitoTypeId,
  type PalitoTypeId,
} from "../model/catalog";
import type { ChizitoPart, DollDesign, PalitoPart, Part, Quat, Vec3 } from "../model/design";
import { chizitoCapsule, insideCapsule, palitoAxis, type Capsule } from "../model/shapes";

/**
 * Matemática del constructor (sin React): dónde va una pieza nueva, su espejo,
 * qué puntas de palito están libres y si la pieza choca con algo.
 * Todo en el espacio del muñeco (piso y = 0, frente +Z).
 */

/** Presupuesto de piezas por muñeco. */
export const LIMITS = { chizito: 6, palito: 10 };

/** Apertura de una pata respecto de la vertical. */
const LEG_SPLAY = THREE.MathUtils.degToRad(9);

/**
 * Altura del cuerpo cuando se pone la primera pieza: con el chizito de por
 * defecto parado, una pata del palito de todos los días (el largo; tecla R:
 * "pata") llega justo al piso. Con una pata más larga, como la del curvo, el
 * muñeco se apoya en ella (ver BuilderScene).
 */
export const TORSO_HEIGHT = (() => {
  const torso = CHIZITO_TYPES[CHIZITO_ORDER[0]].shape;
  const leg = PALITO_TYPES[EVERYDAY_PALITO].shape;
  // la pata sale de abajo del chizito, un poco corrida del eje (como en placePalito)
  const below = 0.5 * Math.sqrt(1 - 0.55 ** 2) * torso.radius;
  return torso.halfLength + below + leg.length * Math.cos(LEG_SPLAY);
})();

/** Cuánto se clava un palito en el chizito. */
const INSERT = 0.1;
/** Cuánto entra la punta del palito en un chizito ensartado. */
const SKEWER_ALIGNED = 0.08;
const SKEWER_CROSSED = 0.05;
/** La dirección se engancha a un eje si está a menos de este ángulo. */
const SNAP = THREE.MathUtils.degToRad(12);
/** Un palito con dos tramos dobla la bisagra este ángulo al ponerlo. */
export const DEFAULT_HINGE = 0.5;

const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
const AXES = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

/** Pieza todavía sin id ni seed. */
export type Draft = Omit<ChizitoPart, "id" | "seed"> | Omit<PalitoPart, "id" | "seed">;

/** Giro de la pieza (tecla R): 0, 1 o 2. */
export type Orientation = 0 | 1 | 2;

/** Qué hace la tecla R según lo que se está poniendo. */
export const ORIENTATION_NAMES = {
  torso: ["parado", "acostado de costado", "acostado hacia adelante"],
  palito: ["sale derecho", "pata", "horizontal"],
  ensartado: ["alineado", "cruzado", "cruzado al revés"],
} as const;

const quat = (q: THREE.Quaternion): Quat => [q.x, q.y, q.z, q.w];
const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

/** La normal de la superficie, enganchada a un eje si está cerca. */
export function snapDirection(normal: THREE.Vector3) {
  const n = normal.clone().normalize();
  for (const axis of AXES) if (n.angleTo(axis) < SNAP) return axis.clone();
  return n;
}

/**
 * Orientación de un palito que apunta hacia `dir`, con la curva (X local) hacia
 * arriba, o hacia adelante si el palito es vertical. Así un palito curvo como
 * brazo es un gancho y un quebrado como pata dobla la rodilla hacia adelante.
 */
export function palitoQuaternion(dir: THREE.Vector3) {
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const bend = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  let want = UP.clone().addScaledVector(dir, -UP.dot(dir));
  if (want.lengthSq() < 0.05) want = FRONT.clone().addScaledVector(dir, -FRONT.dot(dir));
  want.normalize();
  const angle = Math.atan2(new THREE.Vector3().crossVectors(bend, want).dot(dir), bend.dot(want));
  return new THREE.Quaternion().setFromAxisAngle(dir, angle).multiply(q);
}

/** El primer chizito (el cuerpo), en el centro: vertical, acostado de costado o acostado hacia adelante. */
export function placeTorso(type: ChizitoTypeId, orientation: Orientation): Draft {
  const axis = [UP, new THREE.Vector3(1, 0, 0), FRONT][orientation];
  return {
    kind: "chizito",
    type,
    position: [0, TORSO_HEIGHT, 0],
    quaternion: quat(new THREE.Quaternion().setFromUnitVectors(UP, axis)),
  };
}

/** Punto del eje del chizito más bajo bajo el mouse: la punta de abajo, o la proyección si está acostado. */
function lowestAxisPoint(c: Capsule, near: THREE.Vector3) {
  const ab = c.b.clone().sub(c.a);
  if (ab.lengthSq() < 1e-8) return c.a.clone();
  if (Math.abs(ab.y) > 0.3 * ab.length()) return (c.a.y < c.b.y ? c.a : c.b).clone();
  const t = THREE.MathUtils.clamp(near.clone().sub(c.a).dot(ab) / ab.lengthSq(), 0, 1);
  return c.a.clone().addScaledVector(ab, t);
}

/** Lo más lejos del eje que puede salir una pata (fracción del radio). */
const LEG_REACH = 0.55;
/** Una pata pegada al centro casi no se abre. */
const LEG_SPLAY_MIN = THREE.MathUtils.degToRad(2);

/**
 * Palito clavado en el chizito `capsule`, donde está el mouse (`point`, `normal`).
 * 0: sale derecho por la normal (enganchada a los ejes si está cerca).
 * 1: pata: sale por abajo del chizito, apenas abierta hacia donde apunta el mouse.
 * 2: horizontal: la normal acostada.
 *
 * `lateral` (pata): la derecha de la cámara, horizontal. La cámara mira siempre
 * desde arriba y solo se ve el costado del chizito, que está a un radio entero
 * del eje: medida así, toda pata saldría lo más separada posible. Con `lateral`
 * cuenta solo cuánto se corre el mouse a los costados en pantalla: sobre el
 * centro del chizito, la pata sale del medio; sobre el borde, bien separada.
 */
export function placePalito(
  type: PalitoTypeId,
  point: THREE.Vector3,
  normal: THREE.Vector3,
  orientation: Orientation,
  capsule: Capsule,
  lateral?: THREE.Vector3,
): Draft {
  const n = normal.clone().normalize();
  const insert = Math.min(0.3 * PALITO_TYPES[type].shape.length, INSERT);
  let dir: THREE.Vector3;
  let start: THREE.Vector3;
  if (orientation === 1) {
    const axisPoint = lowestAxisPoint(capsule, point);
    let offset = new THREE.Vector3(point.x - axisPoint.x, 0, point.z - axisPoint.z);
    const maxReach = capsule.radius * LEG_REACH;
    let reach: number;
    if (lateral && lateral.lengthSq() > 1e-8) {
      offset = lateral.clone().multiplyScalar(offset.dot(lateral));
      // en un chizito acostado, el lugar a lo largo ya lo da el eje: solo cuenta lo que cruza
      const along = capsule.b.clone().sub(capsule.a).setY(0);
      if (along.lengthSq() > 1e-8) offset.addScaledVector(along.normalize(), -offset.dot(along));
      // todo el ancho del chizito en pantalla recorre todas las separaciones
      reach = Math.min(offset.length() / capsule.radius, 1) * maxReach;
    } else reach = Math.min(offset.length(), maxReach);
    const out = offset.lengthSq() > 1e-8 ? offset.normalize() : new THREE.Vector3();
    start = axisPoint.addScaledVector(out, reach);
    start.y -= Math.sqrt(capsule.radius ** 2 - reach ** 2) * 0.5;
    // cuanto más juntas, más derechas
    const splay = LEG_SPLAY_MIN + (LEG_SPLAY - LEG_SPLAY_MIN) * (reach / maxReach);
    dir = new THREE.Vector3(0, -Math.cos(splay), 0).addScaledVector(out, Math.sin(splay)).normalize();
  } else {
    const flat = new THREE.Vector3(n.x, 0, n.z);
    dir = orientation === 2 && flat.lengthSq() > 1e-4 ? snapDirection(flat) : snapDirection(n);
    start = point.clone().addScaledVector(n, -0.4 * insert).addScaledVector(dir, -0.6 * insert);
  }
  return {
    kind: "palito",
    type,
    position: vec(start),
    quaternion: quat(palitoQuaternion(dir)),
    hinge: PALITO_TYPES[type].shape.hinge !== undefined ? DEFAULT_HINGE : undefined,
  };
}

/**
 * Chizito ensartado en la punta libre de un palito (`tangent` sale del palito).
 * 0: alineado con el palito; 1 y 2: cruzado (horizontal o en el otro sentido).
 */
export function placeChizitoOnTip(
  type: ChizitoTypeId,
  tip: THREE.Vector3,
  tangent: THREE.Vector3,
  orientation: Orientation,
): Draft {
  const { radius, halfLength } = CHIZITO_TYPES[type].shape;
  const t = tangent.clone().normalize();
  let axis: THREE.Vector3;
  let center: THREE.Vector3;
  if (orientation === 0) {
    axis = t;
    center = tip.clone().addScaledVector(t, halfLength + radius - SKEWER_ALIGNED);
  } else {
    let across = new THREE.Vector3().crossVectors(t, UP);
    if (across.lengthSq() < 1e-4) across = new THREE.Vector3(1, 0, 0);
    across.normalize();
    axis = orientation === 1 ? across : new THREE.Vector3().crossVectors(t, across).normalize();
    center = tip.clone().addScaledVector(t, radius - SKEWER_CROSSED);
  }
  return {
    kind: "chizito",
    type,
    position: vec(center),
    quaternion: quat(new THREE.Quaternion().setFromUnitVectors(UP, axis)),
  };
}

/**
 * Espejo respecto del plano X = 0. El giro extra de 180° en Y local mantiene la
 * curva del palito del mismo lado (si no, un gancho hacia arriba queda hacia abajo).
 */
export function mirrorDraft<T extends Draft | Part>(part: T): T {
  const q = new THREE.Quaternion(...part.quaternion);
  const m = new THREE.Quaternion(q.x, -q.y, -q.z, q.w).multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI));
  return { ...part, position: [-part.position[0], part.position[1], part.position[2]], quaternion: quat(m) };
}

const axisOf = (part: Draft | Part) => UP.clone().applyQuaternion(new THREE.Quaternion(...part.quaternion));

/**
 * Una pieza centrada en el plano de simetría es su propio espejo y no lleva
 * copia: un palito que apunta dentro del plano (un cuello), o un chizito con el
 * eje en el plano o atravesándolo (una cabeza cruzada). Se compara el eje, no
 * el cuaternión: el giro extra de 180° no cambia la forma.
 */
export function needsMirror(part: Draft | Part) {
  const axis = axisOf(part);
  if (part.kind === "chizito") {
    return Math.abs(part.position[0]) > 0.02 || (Math.abs(axis.x) > 0.05 && Math.abs(axis.x) < 0.995);
  }
  const length = PALITO_TYPES[part.type].shape.length;
  const midX = part.position[0] + (axis.x * length) / 2;
  return Math.abs(midX) > 0.02 || Math.abs(axis.x) > 0.05;
}

/**
 * Con simetría, una pieza cerca del plano central se centra: se lleva a x = 0
 * y se le saca la componente X al eje (o se lo alinea con X si casi lo cruza).
 */
export function snapToCenter(draft: Draft): Draft {
  const axis = axisOf(draft);
  if (Math.abs(draft.position[0]) > 0.025) return draft;
  let snapped: THREE.Vector3 | null = null;
  if (Math.abs(axis.x) < 0.15) snapped = new THREE.Vector3(0, axis.y, axis.z);
  else if (draft.kind === "chizito" && Math.abs(axis.x) > 0.9) snapped = new THREE.Vector3(Math.sign(axis.x), 0, 0);
  if (!snapped || snapped.lengthSq() < 1e-6) return draft;
  snapped.normalize();
  const quaternion =
    draft.kind === "palito" ? palitoQuaternion(snapped) : new THREE.Quaternion().setFromUnitVectors(UP, snapped);
  return { ...draft, position: [0, draft.position[1], draft.position[2]], quaternion: quat(quaternion) };
}

/** En la tapa de un chizito, el palito se engancha al polo si está a menos de esto. */
const CAP_SNAP = THREE.MathUtils.degToRad(55);
/**
 * En la tapa de abajo, solo muy cerca del polo: ahí van las patas, y con la
 * cámara baja se ve la tapa y se apunta donde se quiere.
 */
const CAP_SNAP_BELOW = THREE.MathUtils.degToRad(12);

/**
 * Dónde y hacia dónde sale un palito clavado en `point` de la cápsula: la normal
 * suave de la cápsula (ignora los grumos). Sobre una tapa, si la normal está
 * cerca del eje, el palito sale del polo y en la dirección del eje: un click en
 * cualquier parte de la tapa de arriba da un cuello derecho y centrado (desde
 * una cámara alta, el rayo pega en el borde de la tapa que mira a la cámara).
 * En la tapa de abajo el palito sale donde está el mouse (menos justo en el polo).
 */
export function surfaceAnchor(c: Capsule, point: THREE.Vector3) {
  const ab = c.b.clone().sub(c.a);
  const raw = ab.lengthSq() > 1e-10 ? point.clone().sub(c.a).dot(ab) / ab.lengthSq() : 0;
  const t = THREE.MathUtils.clamp(raw, 0, 1);
  const axisPoint = c.a.clone().addScaledVector(ab, t);
  const n = point.clone().sub(axisPoint);
  if (n.lengthSq() < 1e-10) return { point: point.clone(), normal: UP.clone() };
  n.normalize();
  if ((raw <= 0 || raw >= 1) && ab.lengthSq() > 1e-10) {
    const pole = (raw >= 1 ? ab.clone() : ab.clone().negate()).normalize();
    const snap = pole.y < -0.5 ? CAP_SNAP_BELOW : CAP_SNAP;
    if (n.angleTo(pole) < snap) return { point: axisPoint.addScaledVector(pole, c.radius), normal: pole };
  }
  return { point: point.clone(), normal: n };
}

/** La pieza que es espejo de `part` (para borrar de a pares), si existe. */
export function findMirror(design: DollDesign, part: Part): Part | null {
  if (!needsMirror(part)) return null;
  const m = mirrorDraft(part);
  const mq = new THREE.Quaternion(...m.quaternion);
  for (const other of design.parts) {
    if (other.id === part.id || other.kind !== part.kind || other.type !== part.type) continue;
    const dp = Math.hypot(...other.position.map((v, i) => v - m.position[i]));
    const dq = Math.abs(new THREE.Quaternion(...other.quaternion).dot(mq));
    if (dp < 0.01 && dq > 0.995) return other;
  }
  return null;
}

export interface FreeEnd {
  point: THREE.Vector3;
  /** Dirección hacia afuera del palito. */
  tangent: THREE.Vector3;
}

const ATTACH_MARGIN = 0.02;

/** Puntas del palito que no están clavadas en ningún chizito. */
export function freeEnds(design: DollDesign, palito: PalitoPart): FreeEnd[] {
  const { points } = palitoAxis(palito);
  const capsules = design.parts.filter((p): p is ChizitoPart => p.kind === "chizito").map(chizitoCapsule);
  const ends: FreeEnd[] = [];
  const last = points.length - 1;
  for (const [i, j] of [
    [0, 1],
    [last, last - 1],
  ]) {
    const point = points[i];
    if (capsules.some((c) => insideCapsule(point, c, ATTACH_MARGIN))) continue;
    ends.push({ point: point.clone(), tangent: point.clone().sub(points[j]).normalize() });
  }
  return ends;
}

// ---------- Validación ----------

/** Distancia mínima entre los segmentos p1q1 y p2q2. */
function segmentDistance(p1: THREE.Vector3, q1: THREE.Vector3, p2: THREE.Vector3, q2: THREE.Vector3) {
  const d1 = q1.clone().sub(p1);
  const d2 = q2.clone().sub(p2);
  const r = p1.clone().sub(p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= 1e-10 && e <= 1e-10) return p1.distanceTo(p2);
  if (a <= 1e-10) {
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = d1.dot(r);
    if (e <= 1e-10) {
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }
  return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t));
}

/** Tramos de un palito que quedan afuera de todos los chizitos (donde sí puede chocar). */
function outsideSegments(palito: Draft | Part, capsules: Capsule[]) {
  const { points } = palitoAxis(palito as PalitoPart);
  const segments: [THREE.Vector3, THREE.Vector3][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const mid = points[i].clone().add(points[i + 1]).multiplyScalar(0.5);
    if (capsules.some((c) => insideCapsule(mid, c))) continue;
    segments.push([points[i], points[i + 1]]);
  }
  return segments;
}

/**
 * Problema que impide poner estas piezas, o null si se pueden poner.
 * Los palitos pueden entrar en cualquier chizito (eso los une), pero no
 * cruzarse con otro palito afuera; los chizitos no se pueden pisar entre sí.
 */
export function placementProblem(design: DollDesign, drafts: Draft[]): string | null {
  const count = (kind: Part["kind"]) =>
    design.parts.filter((p) => p.kind === kind).length + drafts.filter((d) => d.kind === kind).length;
  if (count("chizito") > LIMITS.chizito) return `Máximo ${LIMITS.chizito} chizitos.`;
  if (count("palito") > LIMITS.palito) return `Máximo ${LIMITS.palito} palitos.`;

  const existingChizitos = design.parts.filter((p): p is ChizitoPart => p.kind === "chizito");
  const draftChizitos = drafts.filter((d) => d.kind === "chizito") as ChizitoPart[];
  const capsules = [...existingChizitos, ...draftChizitos].map(chizitoCapsule);

  // chizitos que se pisan
  for (let i = 0; i < draftChizitos.length; i++) {
    const a = chizitoCapsule(draftChizitos[i]);
    const others = [...existingChizitos, ...draftChizitos.slice(i + 1)];
    for (const other of others) {
      const b = chizitoCapsule(other);
      if (segmentDistance(a.a, a.b, b.a, b.b) < a.radius + b.radius - 0.012) return "Se pisa con otro chizito.";
    }
  }

  // palitos que se cruzan afuera de los chizitos
  const existingPalitos = design.parts.filter((p): p is PalitoPart => p.kind === "palito");
  const draftPalitos = drafts.filter((d) => d.kind === "palito");
  for (let i = 0; i < draftPalitos.length; i++) {
    const draft = draftPalitos[i];
    const ra = PALITO_TYPES[draft.type as PalitoTypeId].shape.radius;
    const segsA = outsideSegments(draft, capsules);
    for (const other of [...existingPalitos, ...draftPalitos.slice(i + 1)]) {
      const rb = PALITO_TYPES[other.type as PalitoTypeId].shape.radius;
      const segsB = outsideSegments(other, capsules);
      for (const [a0, a1] of segsA) {
        for (const [b0, b1] of segsB) {
          if (segmentDistance(a0, a1, b0, b1) < ra + rb) return "Se cruza con otro palito.";
        }
      }
    }
  }
  return null;
}

/** Id libre para una pieza nueva. */
export function nextId(design: DollDesign, kind: Part["kind"], taken: string[] = []) {
  const prefix = kind === "chizito" ? "c" : "p";
  const used = [...design.parts.map((p) => p.id), ...taken];
  let n = 1;
  for (const id of used) {
    const m = /^[cp](\d+)$/.exec(id);
    if (m) n = Math.max(n, Number(m[1]) + 1);
  }
  return `${prefix}${n}`;
}
