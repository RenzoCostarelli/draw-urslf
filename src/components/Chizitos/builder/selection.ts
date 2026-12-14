import * as THREE from "three";
import { analyze, type Anatomy } from "../model/anatomy";
import { CHIZITO_TYPES, PALITO_TYPES } from "../model/catalog";
import type { ChizitoPart, DollDesign, PalitoPart, Part } from "../model/design";
import { palitoAxis } from "../model/shapes";
import { findMirror, mirrorDraft, placeChizitoOnTip, placementProblem, placeTorso, type Draft, type Orientation } from "./placement";

/**
 * Herramienta Seleccionar: elegir una pieza ya puesta para sacarla (Supr) o
 * girarla (R).
 *
 * Qué se puede girar (las uniones las deduce `analyze()`; girar nunca puede
 * cambiarlas):
 * - El cuerpo solo (único chizito): parado / acostado, como al ponerlo.
 * - Un chizito ensartado en un solo palito: alineado / cruzado / cruzado al
 *   revés sobre la punta de ese palito, como al ponerlo.
 * - Un palito curvo o quebrado con una punta libre: 90° sobre su eje (cambia
 *   hacia dónde dobla).
 * No se puede: el cuerpo con piezas (movería todo el muñeco), un chizito unido
 * a varios palitos, un palito que une dos chizitos ni un palito recto (girado
 * queda igual).
 */

export type RotateRule = { ok: true } | { ok: false; reason: string };

const UP = new THREE.Vector3(0, 1, 0);
const ORIENTATIONS: Orientation[] = [0, 1, 2];

export function partName(part: Part) {
  return part.kind === "chizito"
    ? `Chizito ${CHIZITO_TYPES[part.type].name.toLowerCase()}`
    : `Palito ${PALITO_TYPES[part.type].name.toLowerCase()}`;
}

/** Palitos que tocan al chizito. */
function palitosOf(anatomy: Anatomy, chizitoId: string) {
  return Object.keys(anatomy.attachments).filter((p) => anatomy.attachments[p].includes(chizitoId));
}

const isBent = (part: PalitoPart) => {
  const shape = PALITO_TYPES[part.type].shape;
  return shape.hinge !== undefined || shape.bend >= 0.2;
};

export function rotateRule(design: DollDesign, anatomy: Anatomy, part: Part): RotateRule {
  if (part.kind === "chizito") {
    if (design.parts.length === 1) return { ok: true };
    if (part.id === anatomy.torso) return { ok: false, reason: "es el cuerpo: girarlo movería todo el muñeco" };
    const n = palitosOf(anatomy, part.id).length;
    if (n !== 1) return { ok: false, reason: `está unido a ${n} palitos (se gira con uno solo)` };
    return { ok: true };
  }
  const chizitos = anatomy.attachments[part.id] ?? [];
  if (chizitos.length >= 2) return { ok: false, reason: "une dos chizitos: girarlo los separaría" };
  if (!isBent(part)) return { ok: false, reason: "es recto: girado queda igual" };
  return { ok: true };
}

const axisOf = (p: Draft | Part) => UP.clone().applyQuaternion(new THREE.Quaternion(...p.quaternion));

/** De las posiciones posibles, la siguiente a la que más se parece la actual. */
function nextOf<T extends Draft>(part: Part, options: T[]): T {
  const pos = new THREE.Vector3(...part.position);
  const axis = axisOf(part);
  let best = 0;
  let bestScore = Infinity;
  options.forEach((o, i) => {
    const score = pos.distanceTo(new THREE.Vector3(...o.position)) + (1 - Math.abs(axis.dot(axisOf(o))));
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return options[(best + 1) % options.length];
}

/** La pieza girada un paso (sin validar). */
function rotated(design: DollDesign, anatomy: Anatomy, part: Part): Part {
  if (part.kind === "palito") {
    const q = new THREE.Quaternion(...part.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2));
    return { ...part, quaternion: [q.x, q.y, q.z, q.w] };
  }
  if (design.parts.length === 1) {
    const next = nextOf(part, ORIENTATIONS.map((o) => placeTorso(part.type, o)));
    return { ...part, position: next.position, quaternion: next.quaternion };
  }
  // ensartado: sobre la punta del palito que está adentro del chizito
  const palito = design.parts.find((p): p is PalitoPart => p.id === palitosOf(anatomy, part.id)[0]);
  if (!palito) return part;
  const { points } = palitoAxis(palito);
  const center = new THREE.Vector3(...part.position);
  const last = points.length - 1;
  const [end, inner] =
    points[0].distanceTo(center) < points[last].distanceTo(center) ? [points[0], points[1]] : [points[last], points[last - 1]];
  const tangent = end.clone().sub(inner).normalize();
  const next = nextOf(part, ORIENTATIONS.map((o) => placeChizitoOnTip(part.type, end, tangent, o)));
  return { ...part, position: next.position, quaternion: next.quaternion } as ChizitoPart;
}

function sameAttachments(a: Record<string, string[]>, b: Record<string, string[]>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const x = [...(a[k] ?? [])].sort().join();
    const y = [...(b[k] ?? [])].sort().join();
    if (x !== y) return false;
  }
  return true;
}

/** Gira la pieza (y su espejo, con simetría) un paso; o dice por qué no se puede. */
export function rotatePart(
  design: DollDesign,
  anatomy: Anatomy,
  partId: string,
  symmetry: boolean,
): { design: DollDesign } | { problem: string } {
  const part = design.parts.find((p) => p.id === partId);
  if (!part) return { problem: "Elegí una pieza para girarla." };
  const rule = rotateRule(design, anatomy, part);
  if (!rule.ok) return { problem: `No se puede girar: ${rule.reason}.` };

  const mirror = symmetry ? findMirror(design, part) : null;
  const turned = rotated(design, anatomy, part);
  const turnedMirror = mirror ? ({ ...mirrorDraft(turned), id: mirror.id, seed: mirror.seed } as Part) : null;
  const changed = [turned, turnedMirror].filter((p): p is Part => !!p);
  const gone = new Set([part.id, mirror?.id]);

  const problem = placementProblem({ ...design, parts: design.parts.filter((p) => !gone.has(p.id)) }, changed);
  if (problem) return { problem: `No se puede girar: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}` };

  const next: DollDesign = {
    ...design,
    parts: design.parts.map((p) => (p.id === part.id ? turned : p.id === mirror?.id && turnedMirror ? turnedMirror : p)),
  };
  if (!sameAttachments(anatomy.attachments, analyze(next).attachments))
    return { problem: "No se puede girar: quedaría clavado en otro chizito." };
  return { design: next };
}

/** Saca la pieza (y su espejo, con simetría) y lo que quede suelto. */
export function removePart(design: DollDesign, partId: string, symmetry: boolean): DollDesign {
  const part = design.parts.find((p) => p.id === partId);
  if (!part) return design;
  const mirror = symmetry ? findMirror(design, part) : null;
  const gone = new Set([part.id, mirror?.id].filter(Boolean));
  const next: DollDesign = { ...design, parts: design.parts.filter((p) => !gone.has(p.id)) };
  // lo que queda suelto se cae con la pieza
  const loose = new Set(analyze(next).loose);
  return { ...next, parts: next.parts.filter((p) => !loose.has(p.id)) };
}
