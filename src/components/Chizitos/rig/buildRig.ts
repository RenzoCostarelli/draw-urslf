import * as THREE from "three";
import type { Anatomy, Bone, Limb } from "../model/anatomy";
import type { ChizitoPart, DollDesign, PalitoPart, Part } from "../model/design";
import { chizitoCapsule, insideCapsule, palitoAxis } from "../model/shapes";

/**
 * Rig de un muñeco: lo separa en segmentos rígidos según la anatomía.
 *
 * - root: el torso y todo lo que se mueve con él.
 * - limb: un miembro (el palito y lo que lleve en la punta), que gira sobre el
 *   punto donde sale del chizito.
 * - bone: un hueso (cuello, columna) con lo que cuelga de él; gira sobre el
 *   punto donde el palito sale del chizito anterior.
 *
 * Todo en el espacio del diseño. El movimiento se aplica como rotaciones de
 * cada segmento respecto de su padre (ver `DollMotor`).
 */

export type SegmentKind = "root" | "limb" | "bone";

export interface SpringParams {
  /** Frecuencia propia (Hz). */
  freq: number;
  /** Fracción de amortiguación crítica. */
  damping: number;
  /** Cuánto lo empuja la aceleración del cuerpo. */
  gain: number;
}

export interface RigSegment {
  id: string;
  kind: SegmentKind;
  parent: string | null;
  /** Pivote, en el espacio del diseño. */
  pivot: THREE.Vector3;
  /** Dirección de reposo del pivote a la punta (resortes y piernas). */
  restDir: THREE.Vector3;
  /** Distancia del pivote a la punta. */
  reach: number;
  parts: Part[];
  children: string[];
  limb: Limb | null;
  bone: Bone | null;
  spring: SpringParams;
}

export interface RigLeg {
  segment: string;
  /** Cadera: donde la pata sale del cuerpo (diseño). */
  hip: THREE.Vector3;
  /** Punta de la pata en reposo (diseño). */
  restTip: THREE.Vector3;
  /** Distancia cadera–punta: no cambia (los palitos son rígidos). */
  length: number;
  /** Altura de la punta sobre el piso (0 en un palito, el radio si termina en un chizito). */
  footHeight: number;
  /** Ángulo alrededor del centro de masa, para ordenar las patas. */
  angle: number;
  /** Palito con rodilla: se dobla al levantar el pie. */
  knee: { palito: string; rest: number } | null;
}

export interface Rig {
  segments: Map<string, RigSegment>;
  /** Padres antes que hijos. */
  order: string[];
  /** Origen del cuerpo: el centro de masa sobre el piso (diseño). */
  center: THREE.Vector3;
  /** Patas apoyadas, ordenadas por ángulo alrededor del cuerpo. */
  legs: RigLeg[];
  anatomy: Anatomy;
}

const UP = new THREE.Vector3(0, 1, 0);

function springFor(kind: SegmentKind, reach: number, heavyTip: boolean, bone: Bone | null): SpringParams {
  if (kind === "bone") {
    return bone?.role === "cuello"
      ? { freq: 2.6 * Math.sqrt(0.3 / Math.max(reach, 0.08)), damping: 0.3, gain: 1.2 }
      : { freq: 3.2, damping: 0.35, gain: 1 };
  }
  // palitos largos oscilan más lento; con un chizito en la punta, más todavía
  return {
    freq: 2.4 * Math.sqrt(0.42 / Math.max(reach, 0.1)) * (heavyTip ? 0.65 : 1),
    damping: 0.22,
    gain: heavyTip ? 1.4 : 1,
  };
}

/** Donde el palito sale del chizito `from` (yendo hacia la otra punta). */
function exitPoint(palito: PalitoPart, from: ChizitoPart) {
  const { points } = palitoAxis(palito);
  const capsule = chizitoCapsule(from);
  const startInside = insideCapsule(points[0], capsule, 0.005);
  const ordered = startInside ? points : [...points].reverse();
  for (const p of ordered) if (!insideCapsule(p, capsule, 0.005)) return p.clone();
  return ordered[ordered.length - 1].clone();
}

/** Cuánto se hunde el pivote desde la salida, camino a la punta clavada (fracción de lo clavado). */
const PIVOT_DEPTH = 0.5;

/**
 * Pivote de un palito clavado en `host`: un poco adentro de donde sale (`exit`),
 * camino a la punta clavada. Si girara justo en la salida, la parte clavada
 * asomaría del otro lado del agujero (un subibaja); si girara en la punta, el
 * agujero se correría mucho sobre la superficie. Un palito que atraviesa el
 * chizito (ninguna punta adentro) gira en la salida.
 */
function pivotIn(palito: PalitoPart, host: ChizitoPart, exit: THREE.Vector3) {
  const { points } = palitoAxis(palito);
  const capsule = chizitoCapsule(host);
  const ends = [points[0], points[points.length - 1]].filter((p) => insideCapsule(p, capsule, 0.005));
  if (!ends.length) return exit.clone();
  const inner = ends.reduce((best, p) => (p.distanceTo(exit) < best.distanceTo(exit) ? p : best));
  return exit.clone().lerp(inner, PIVOT_DEPTH);
}

export function buildRig(design: DollDesign, anatomy: Anatomy): Rig {
  const com = new THREE.Vector3(...anatomy.centerOfMass);
  const center = new THREE.Vector3(com.x, anatomy.groundY, com.z);
  const parts = new Map(design.parts.map((p) => [p.id, p]));
  const segments = new Map<string, RigSegment>();
  const order: string[] = [];
  const owner = new Map<string, string>();

  const addSegment = (seg: Omit<RigSegment, "children" | "parts">) => {
    const full: RigSegment = { ...seg, parts: [], children: [] };
    segments.set(full.id, full);
    order.push(full.id);
    if (full.parent) segments.get(full.parent)!.children.push(full.id);
    return full;
  };
  const assign = (part: Part, seg: RigSegment) => {
    owner.set(part.id, seg.id);
    seg.parts.push(part);
  };

  const root = addSegment({
    id: "root",
    kind: "root",
    parent: null,
    pivot: center.clone(),
    restDir: UP.clone(),
    reach: 0.3,
    limb: null,
    bone: null,
    spring: { freq: 2, damping: 0.5, gain: 1 },
  });

  // palitos de cada chizito, miembros y huesos por palito
  const palitosOf = new Map<string, string[]>();
  for (const [pid, touched] of Object.entries(anatomy.attachments)) {
    for (const c of touched) palitosOf.set(c, [...(palitosOf.get(c) ?? []), pid]);
  }
  const limbsOf = new Map<string, Limb[]>();
  for (const l of anatomy.limbs) limbsOf.set(l.palito, [...(limbsOf.get(l.palito) ?? []), l]);
  const boneOf = new Map(anatomy.bones.map((b) => [b.palito, b]));

  // Recorrido desde el torso: cada palito decide si abre un segmento nuevo
  const queue: [string, string][] = [];
  if (anatomy.torso) {
    assign(parts.get(anatomy.torso)!, root);
    queue.push([anatomy.torso, root.id]);
  }
  while (queue.length) {
    const [cid, segId] = queue.shift()!;
    const seg = segments.get(segId)!;
    for (const pid of palitosOf.get(cid) ?? []) {
      if (owner.has(pid)) continue;
      const palito = parts.get(pid) as PalitoPart;
      const bone = boneOf.get(pid);
      const limbs = limbsOf.get(pid) ?? [];

      if (bone && bone.from === cid) {
        const to = parts.get(bone.to) as ChizitoPart;
        const from = parts.get(cid) as ChizitoPart;
        const pivot = pivotIn(palito, from, exitPoint(palito, from));
        const toward = new THREE.Vector3(...to.position).sub(pivot);
        const child = addSegment({
          id: `bone:${pid}`,
          kind: "bone",
          parent: seg.id,
          pivot,
          restDir: toward.clone().normalize(),
          reach: toward.length(),
          limb: null,
          bone,
          spring: springFor("bone", toward.length(), false, bone),
        });
        assign(palito, child);
        if (!owner.has(to.id)) {
          assign(to, child);
          queue.push([to.id, child.id]);
        }
      } else if (limbs.length === 1 && limbs[0].root === cid) {
        const limb = limbs[0];
        const pivot = pivotIn(palito, parts.get(cid) as ChizitoPart, new THREE.Vector3(...limb.anchor));
        const toward = new THREE.Vector3(...limb.tip).sub(pivot);
        const child = addSegment({
          id: `limb:${limb.id}`,
          kind: "limb",
          parent: seg.id,
          pivot,
          restDir: toward.clone().normalize(),
          reach: toward.length(),
          limb,
          bone: null,
          spring: springFor("limb", toward.length(), limb.tipChizito !== null, null),
        });
        assign(palito, child);
        if (limb.tipChizito && !owner.has(limb.tipChizito)) {
          assign(parts.get(limb.tipChizito)!, child);
          queue.push([limb.tipChizito, child.id]);
        }
      } else {
        // palito rígido con el segmento (atraviesa el cuerpo, o une cosas sin ser hueso)
        assign(palito, seg);
        for (const other of anatomy.attachments[pid] ?? []) {
          if (owner.has(other)) continue;
          assign(parts.get(other)!, seg);
          queue.push([other, seg.id]);
        }
      }
    }
  }
  // lo suelto va con el cuerpo (no debería haber en un muñeco válido)
  for (const part of design.parts) if (!owner.has(part.id)) assign(part, root);

  // ---------- Patas ----------
  const legs: RigLeg[] = [];
  for (const limb of anatomy.limbs) {
    if (limb.role !== "pierna" || !limb.grounded) continue;
    const seg = segments.get(`limb:${limb.id}`);
    // solo las patas colgadas del torso se manejan con la marcha
    if (!seg || seg.parent !== "root") continue;
    // la cadera es el pivote del segmento: la pata gira donde gira el palito
    const hip = seg.pivot.clone();
    const restTip = new THREE.Vector3(...limb.tip);
    const palito = parts.get(limb.palito) as PalitoPart;
    legs.push({
      segment: seg.id,
      hip,
      restTip,
      length: hip.distanceTo(restTip),
      // todos los pies van al piso: con una pata apenas más corta, el cuerpo se inclina hasta que apoya
      footHeight: 0,
      angle: Math.atan2(restTip.z - com.z, restTip.x - com.x),
      knee: limb.knee ? { palito: limb.palito, rest: palito.hinge ?? 0 } : null,
    });
  }
  legs.sort((a, b) => a.angle - b.angle);

  return { segments, order, center, legs, anatomy };
}
