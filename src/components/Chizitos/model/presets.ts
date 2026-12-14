import * as THREE from "three";
import { CHIZITO_TYPES, PALITO_TYPES } from "./catalog";
import { designBuilder, type DollDesign, type Vec3 } from "./design";

/**
 * Muñecos de muestra: cubren las formas que el análisis y la animación tienen
 * que resolver (bípedo, cuadrúpedo con cola, trípode con maza y codo,
 * gusano sin patas, una sola pata). El primero es la referencia de los stats.
 *
 * Las alturas salen del largo de las patas: la punta de arriba queda adentro de
 * la tapa de abajo del cuerpo y la de abajo, en el piso.
 */

const deg = THREE.MathUtils.degToRad;
const sin = Math.sin;
const cos = Math.cos;
const GORDO = CHIZITO_TYPES.gordo.shape;
const FINO = CHIZITO_TYPES.fino.shape;
const LARGO = PALITO_TYPES.largo.shape.length;

/** Altura del centro de un cuerpo parado cuyas patas arrancan a `startY`. */
const standingCenter = (startY: number, torso: { halfLength: number; radius: number }) =>
  startY + torso.halfLength + 0.35 * torso.radius;

/**
 * El muñeco del modelo de Blender, con las piezas de todos los días: cuerpo
 * gordo, cabeza fina cruzada, cuello, brazos y patas largos (el palito de todos los días).
 */
function foto(): DollDesign {
  const b = designBuilder("Persona", 101);
  const splay = deg(10);
  const startY = LARGO * cos(splay);
  const yc = standingCenter(startY, GORDO);
  const top = yc + GORDO.halfLength + 0.35 * GORDO.radius;
  b.chizito("gordo", [0, yc, 0]);
  b.palito("largo", [0, top, 0], [0, 1, 0.02]);
  b.chizito("fino", [0, top + LARGO + FINO.radius - 0.05, 0], [1, 0.05, 0.25]);
  b.palito("largo", [-0.02, yc + 0.04, 0], [-cos(deg(8)), -sin(deg(8)), 0.05]);
  b.palito("largo", [0.02, yc + 0.06, 0], [cos(deg(8)), sin(deg(4)), -0.04]);
  b.palito("largo", [-0.025, startY, 0.004], [-sin(splay), -cos(splay), 0.03]);
  b.palito("largo", [0.025, startY, -0.003], [sin(splay), -cos(splay), -0.02]);
  return b.build();
}

/** Cuadrúpedo: cuerpo gordo acostado, cuatro patas cortas, cabeza chica adelante y cola curva. */
function cuadrupedo(): DollDesign {
  const b = designBuilder("Cuadrúpedo", 202);
  const leg = new THREE.Vector3(0.2, -1, 0.15).normalize();
  const startY = LARGO * -leg.y;
  const yc = startY + 0.45 * GORDO.radius;
  const front = GORDO.halfLength + 0.4 * GORDO.radius;
  b.chizito("gordo", [0, yc, 0], [0, 0, 1]);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.palito("largo", [0.035 * sx, startY, 0.85 * GORDO.halfLength * sz], [leg.x * sx, leg.y, leg.z * sz]);
    }
  }
  const neck = new THREE.Vector3(0, 0.728, 0.685);
  const neckStart = new THREE.Vector3(0, yc + 0.02, front);
  b.palito("largo", neckStart.toArray() as Vec3, neck.toArray() as Vec3);
  const head = neckStart.clone().addScaledVector(neck, LARGO + CHIZITO_TYPES.corto.shape.radius - 0.05);
  b.chizito("corto", head.toArray() as Vec3, [1, 0, 0]);
  b.palito("curvo", [0, yc + 0.02, -front], [0, 0.5, -1]);
  return b.build();
}

/** Trípode sin cabeza: un brazo con una maza (chizito corto en la punta) y otro quebrado. */
function tripode(): DollDesign {
  const b = designBuilder("Trípode con maza", 303);
  const splay = deg(24);
  const startY = LARGO * cos(splay);
  const yc = standingCenter(startY, GORDO);
  b.chizito("gordo", [0, yc, 0]);
  for (const a of [90, 210, 330]) {
    const r = deg(a);
    b.palito("largo", [0.02 * cos(r), startY, 0.02 * sin(r)], [sin(splay) * cos(r), -cos(splay), sin(splay) * sin(r)]);
  }
  const armDir = new THREE.Vector3(1, 0.25, 0).normalize();
  const armStart = new THREE.Vector3(0.02, yc + 0.05, 0);
  b.palito("largo", armStart.toArray() as Vec3, armDir.toArray() as Vec3);
  const mace = CHIZITO_TYPES.corto.shape;
  const macePos = armStart.clone().addScaledVector(armDir, LARGO + mace.halfLength + mace.radius - 0.08);
  b.chizito("corto", macePos.toArray() as Vec3, armDir.toArray() as Vec3);
  b.palito("quebrado", [-0.02, yc + 0.05, 0], [-1, 0.1, 0.2], 0.6);
  return b.build();
}

/** Gusano: tres chizitos acostados en fila unidos por palitos largos, con antenas. */
function gusano(): DollDesign {
  const b = designBuilder("Gusano", 404);
  b.chizito("fino", [0, FINO.radius, -0.45], [0, 0, 1]);
  b.chizito("fino", [0, FINO.radius, 0], [0, 0, 1]);
  b.chizito("gordo", [0, GORDO.radius, 0.47], [0, 0, 1]);
  b.palito("largo", [0, FINO.radius, -0.37], [0, 0, 1]);
  b.palito("largo", [0, 0.09, 0.08], [0, 0, 1]);
  b.palito("largo", [-0.03, 0.15, 0.55], [-0.3, 1, 0.2]);
  b.palito("largo", [0.03, 0.15, 0.55], [0.3, 1, 0.2]);
  return b.build();
}

/**
 * Sparring (antes Pogo): cuerpo gordo sobre una sola pata gruesa, brazos curvos y
 * cabeza fina. También es el saco de boxeo del modo libre.
 */
function pogo(): DollDesign {
  const b = designBuilder("Sparring", 505);
  const legLength = PALITO_TYPES.grueso.shape.length;
  const yc = standingCenter(legLength, GORDO);
  const top = yc + GORDO.halfLength + 0.35 * GORDO.radius;
  b.palitoTo("grueso", [0, 0, 0], [0, -1, 0]);
  b.chizito("gordo", [0, yc, 0]);
  b.palito("largo", [0, top, 0], [0, 1, 0]);
  b.chizito("fino", [0, top + LARGO + FINO.halfLength + FINO.radius - 0.08, 0]);
  b.palito("curvo", [0.03, yc + 0.06, 0], [1, 0.3, 0]);
  b.palito("curvo", [-0.03, yc + 0.06, 0], [-1, 0.3, 0]);
  return b.build();
}

export const PRESETS: DollDesign[] = [foto(), cuadrupedo(), tripode(), gusano(), pogo()];

/** Muñeco de referencia de los stats: sus valores normalizados son 50. */
export const REFERENCE_DESIGN = PRESETS[0];
