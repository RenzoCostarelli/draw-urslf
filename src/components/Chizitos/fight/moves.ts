import * as THREE from "three";
import { partMass, type Attack, type AttackKind } from "../model/anatomy";
import { CHIZITO_TYPES } from "../model/catalog";
import type { DollDesign, PalitoPart } from "../model/design";
import type { Rig } from "../rig/buildRig";
import { partChain } from "./colliders";

/**
 * Golpes del muñeco, deducidos de sus ataques (ver `analyze`): qué segmento del
 * rig se mueve, qué piezas pegan, cuánto tarda cada fase y hasta dónde llega.
 *
 * Fases: anticipación (carga) → golpe → seguimiento → recuperación. Las
 * duraciones salen del momento de inercia del miembro (`attack.windup`): una
 * maza o un palito largo tardan más en cargar y en volver.
 */

export type MovePhase = "carga" | "golpe" | "seguimiento" | "vuelta";

export interface MoveTimes {
  carga: number;
  golpe: number;
  seguimiento: number;
  vuelta: number;
}

export interface Move {
  attack: Attack;
  kind: AttackKind;
  /** Segmento que gira sobre su pivote (null: se mueve el cuerpo entero). */
  segment: string | null;
  /** Segmentos cuyas piezas pegan. */
  strikers: string[];
  /** Pivote y dirección de reposo del segmento (diseño). */
  pivot: THREE.Vector3;
  restDir: THREE.Vector3;
  /** Lado del cuerpo (signo de X del miembro; 1 si está al centro). */
  side: number;
  /** Pata retenida (índice en `rig.legs`), para la patada. */
  leg: number | null;
  /** Bisagra que se dobla al cargar y se estira al pegar (codo o rodilla). */
  knee: { palito: string; rest: number } | null;
  times: MoveTimes;
  /** Masa que pega (g). */
  mass: number;
  /** Distancia horizontal desde el centro del cuerpo a la que llega el golpe. */
  reach: number;
  /** Impulso hacia adelante al pegar (u/s). */
  lunge: number;
  /** El cuerpo despega (coletazo, embestida). */
  airborne: boolean;
  /** Giro completo del cuerpo (coletazo). */
  spin: boolean;
  /**
   * Brazo en cadena: los segmentos que cuelgan del que gira, con su
   * profundidad. Sus resortes sienten el giro del hombro (latigazo).
   */
  chain: { id: string; depth: number }[];
  /** Del pivote a la punta (al centro de la maza, si tiene). */
  length: number;
  /** Lo que la punta tiene que quedar por encima del piso (el radio de la maza y un margen). */
  tipClear: number;
}

const clamp = THREE.MathUtils.clamp;

/** Duraciones a partir del tiempo de preparación relativo del análisis (∝ √inercia). */
function timesFor(kind: AttackKind, w: number): MoveTimes {
  if (kind === "embestida") return { carga: 0.45, golpe: 0.3, seguimiento: 0.18, vuelta: 0.4 };
  // con tope: un brazo en cadena pesado tiene mucha inercia y no puede tardar segundos
  const t: MoveTimes = {
    carga: clamp(0.18 + 0.75 * w, 0.25, 0.85),
    golpe: clamp(0.08 + 0.22 * w, 0.1, 0.26),
    seguimiento: Math.min(0.12 + 0.15 * w, 0.3),
    vuelta: Math.min(0.22 + 0.35 * w, 0.7),
  };
  if (kind === "coletazo") t.golpe = 0.3 + 0.2 * w; // una vuelta entera
  return t;
}

/** El segmento y todos los que cuelgan de él. */
function subtree(rig: Rig, id: string): string[] {
  const out = [id];
  for (const child of rig.segments.get(id)?.children ?? []) out.push(...subtree(rig, child));
  return out;
}

/** Los segmentos que cuelgan de `id` (sin él), con su profundidad. */
function descendants(rig: Rig, id: string, depth = 1, out: Move["chain"] = []): Move["chain"] {
  for (const child of rig.segments.get(id)?.children ?? []) {
    out.push({ id: child, depth });
    descendants(rig, child, depth + 1, out);
  }
  return out;
}

export function planMoves(rig: Rig, design: DollDesign): Move[] {
  const { anatomy, segments, center } = rig;
  const parts = new Map(design.parts.map((p) => [p.id, p]));
  const massOf = (ids: string[]) =>
    ids.reduce((s, id) => s + segments.get(id)!.parts.reduce((m, p) => m + partMass(p), 0), 0);
  const horizontal = (p: THREE.Vector3) => Math.hypot(p.x - center.x, p.z - center.z);
  const moves: Move[] = [];

  for (const attack of anatomy.attacks) {
    const times = timesFor(attack.kind, attack.windup);
    const base = {
      attack,
      kind: attack.kind,
      times,
      leg: null as number | null,
      knee: null as Move["knee"],
      lunge: 0.35,
      airborne: false,
      spin: false,
      chain: [] as Move["chain"],
      length: 0.3,
      tipClear: 0.03,
    };

    if (attack.kind === "embestida") {
      // hasta dónde llega el frente del cuerpo, más lo que avanza al tirarse
      let front = 0;
      for (const p of design.parts) {
        const chain = partChain(p);
        for (const q of chain.points) front = Math.max(front, q.z - center.z + chain.radius);
      }
      moves.push({
        ...base,
        segment: null,
        strikers: [...rig.order],
        pivot: center.clone(),
        restDir: new THREE.Vector3(0, 0, 1),
        side: 1,
        mass: anatomy.mass * 0.6,
        reach: front + 0.22,
        lunge: 1.5,
        airborne: anatomy.stance !== "rueda",
      });
      continue;
    }

    if (attack.kind === "cabezazo") {
      const bone = [...segments.values()].find((s) => s.bone?.to === anatomy.head);
      if (!bone) continue;
      const strikers = subtree(rig, bone.id);
      moves.push({
        ...base,
        segment: bone.id,
        strikers,
        pivot: bone.pivot.clone(),
        restDir: bone.restDir.clone(),
        side: 1,
        mass: massOf(strikers),
        reach: attack.reach + 0.12,
        lunge: 0.6,
      });
      continue;
    }

    const segId = attack.limb ? `limb:${attack.limb}` : null;
    const seg = segId ? segments.get(segId) : undefined;
    if (!seg || !seg.limb) continue;
    const strikers = subtree(rig, seg.id);
    const tip = new THREE.Vector3(...seg.limb.tip);
    const side = Math.abs(tip.x - center.x) > 0.02 ? Math.sign(tip.x - center.x) : 1;
    const palito = parts.get(seg.limb.palito) as PalitoPart | undefined;
    const knee = seg.limb.knee && palito ? { palito: palito.id, rest: palito.hinge ?? 0 } : null;
    const forward = Math.max(seg.pivot.z - center.z, 0);
    const tipPart = seg.limb.tipChizito ? parts.get(seg.limb.tipChizito) : undefined;
    const tipClear = (tipPart?.kind === "chizito" ? CHIZITO_TYPES[tipPart.type].shape.radius : 0) + 0.03;

    if (attack.kind === "coletazo") {
      moves.push({
        ...base,
        segment: seg.id,
        strikers,
        pivot: seg.pivot.clone(),
        restDir: seg.restDir.clone(),
        // sentido del giro
        side: seg.pivot.x - center.x < 0 ? -1 : 1,
        knee,
        mass: massOf(strikers),
        reach: horizontal(tip) + 0.04,
        lunge: 0.1,
        airborne: true,
        spin: true,
      });
      continue;
    }

    if (attack.kind === "patada") {
      const leg = rig.legs.findIndex((l) => l.segment === seg.id);
      if (leg < 0) continue;
      moves.push({
        ...base,
        segment: seg.id,
        strikers,
        pivot: seg.pivot.clone(),
        restDir: seg.restDir.clone(),
        side,
        leg,
        knee,
        mass: massOf(strikers),
        reach: forward + seg.reach * 0.8,
        lunge: 0.2,
      });
      continue;
    }

    // piña y mazazo: brazos, antenas con maza. Un brazo en cadena gira desde el
    // hombro con todo lo que cuelga, y lo que apunta al blanco es la punta (la maza)
    const shoulder = attack.shoulder ? segments.get(`bone:${attack.shoulder}`) : undefined;
    if (shoulder) {
      const toTip = tip.clone().sub(shoulder.pivot);
      const chainStrikers = subtree(rig, shoulder.id);
      moves.push({
        ...base,
        segment: shoulder.id,
        strikers: chainStrikers,
        pivot: shoulder.pivot.clone(),
        restDir: toTip.clone().normalize(),
        side,
        knee,
        mass: massOf(chainStrikers),
        reach: Math.max(shoulder.pivot.z - center.z, 0) + toTip.length() * 0.9,
        chain: descendants(rig, shoulder.id),
        length: toTip.length(),
        tipClear,
      });
      continue;
    }
    moves.push({
      ...base,
      segment: seg.id,
      strikers,
      pivot: seg.pivot.clone(),
      restDir: seg.restDir.clone(),
      side,
      knee,
      length: seg.reach,
      tipClear,
      mass: massOf(strikers),
      reach: forward + seg.reach * 0.9,
    });
  }
  return moves;
}

/** Fase y avance (0..1) dentro de la fase, para un tiempo desde el arranque. */
export function movePhase(times: MoveTimes, t: number): { phase: MovePhase; u: number } | null {
  let acc = 0;
  for (const phase of ["carga", "golpe", "seguimiento", "vuelta"] as const) {
    const d = times[phase];
    if (t < acc + d) return { phase, u: (t - acc) / d };
    acc += d;
  }
  return null;
}

/** Dirección de carga de un golpe, en el marco del cuerpo (+Z adelante). */
export function cockedDirection(move: Move): THREE.Vector3 {
  const s = move.side;
  switch (move.kind) {
    case "piña":
      return new THREE.Vector3(s * 0.8, 0.35, -0.55).normalize();
    case "mazazo":
      return new THREE.Vector3(s * 0.25, 1, -0.4).normalize();
    case "cabezazo":
      return new THREE.Vector3(0, 1, -0.5).normalize();
    case "patada":
      return new THREE.Vector3(move.restDir.x * 0.3, -0.7, -0.7).normalize();
    default:
      return move.restDir.clone();
  }
}

/** Hasta dónde sigue el golpe después de pasar por el blanco. */
export function followDirection(move: Move, aim: THREE.Vector3): THREE.Vector3 {
  const d = aim.clone();
  switch (move.kind) {
    case "piña":
      d.x -= move.side * 0.6;
      break;
    case "mazazo":
      d.y -= 0.7;
      break;
    case "cabezazo":
      // poco: el cuerpo ya se tira adelante y la cabeza no tiene que meterse en el torso
      d.y -= 0.15;
      break;
    case "patada":
      d.y += 0.5;
      break;
  }
  return d.normalize();
}
