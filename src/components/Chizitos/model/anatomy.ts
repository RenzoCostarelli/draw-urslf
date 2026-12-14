import * as THREE from "three";
import { CHIZITO_TYPES, PALITO_TYPES } from "./catalog";
import { FRONT, type ChizitoPart, type DollDesign, type PalitoPart, type Vec3 } from "./design";
import { REFERENCE_DESIGN } from "./presets";
import { chizitoCapsule, chizitoVolume, insideCapsule, palitoAxis, palitoLength, palitoVolume, type Capsule } from "./shapes";

/**
 * Anatomía de un muñeco, deducida solo de su forma. Es TypeScript puro (sin
 * React) y barato: se puede volver a correr en plena pelea cuando una pieza se
 * rompe, y la locomoción y los ataques cambian solos.
 *
 * 1. Grafo: una punta (o un tramo) de palito dentro de un chizito está clavada.
 * 2. Torso: el chizito más grande, premiando el que tiene más palitos.
 * 3. Cabeza: el chizito unido al torso por un palito que sube, por encima del torso.
 * 4. Cada punta libre de palito es un miembro (pierna, brazo, antena, cola); un
 *    palito que termina en un chizito que no sostiene nada más es un miembro con
 *    algo en la punta (maza, mano, pie); si el chizito sostiene más cosas, es un
 *    hueso (cuello, columna).
 * 5. Física: masa, centro de masa, apoyos y equilibrio.
 * 6. Locomoción, ataques y stats.
 */

/** Densidades (g/cm³): la espuma de maíz es mucho más liviana que el palito. */
const DENSITY_CHIZITO = 0.08;
const DENSITY_PALITO = 0.45;
const CM3_PER_UNIT3 = 1000;
/** Margen para considerar que una punta está dentro de un chizito (2 mm). */
const ATTACH_MARGIN = 0.02;
/** Algo toca el piso si está a menos de 3 mm. */
const GROUND_TOLERANCE = 0.03;
/**
 * Una pata que apunta para abajo apoya aunque le falten hasta 6 mm: el muñeco se
 * inclina un poco y se apoya en ella (como un trípode con una pata apenas más
 * corta). Pasa con las patas abiertas que salen de la tapa de abajo: cuanto más
 * abiertas, más arriba queda la punta.
 */
const LEG_GROUND_TOLERANCE = 0.06;
/**
 * Un palito que baja y termina bien por debajo de la panza (el chizito más
 * bajo) es una pierna aunque no llegue al piso: con tres o más patas abiertas,
 * puestas a mano, casi nunca quedan todas a la misma altura, y el motor lleva
 * cada pie al piso inclinando el cuerpo. Un brazo que cuelga del costado
 * termina a la altura de la panza o más arriba. Fracción de la altura de la panza.
 */
const LEG_REACH_CLEARANCE = 0.75;
/** Cuánto tiene que bajar (componente vertical de la dirección) para eso. */
const LEG_REACH_DOWN = -0.3;
/** Lado de un miembro: más allá de esto del centro de masa (en X). */
const SIDE_MARGIN = 0.02;

export type LimbRole = "pierna" | "brazo" | "antena" | "cola";
export type BoneRole = "cuello" | "columna";
export type AttackKind = "piña" | "mazazo" | "cabezazo" | "coletazo" | "patada" | "embestida";
export type Stance = "camina" | "salta" | "rueda";
export type Balance = "estable" | "dinámico" | "se cae";

export interface Limb {
  /** Id único del miembro (un palito que atraviesa el cuerpo da dos). */
  id: string;
  palito: string;
  role: LimbRole;
  /** Chizito donde está clavado. */
  root: string;
  /** Donde el palito sale del chizito. */
  anchor: Vec3;
  /** Punta libre, o centro del chizito de la punta. */
  tip: Vec3;
  tipChizito: string | null;
  /** Largo visible, de la salida a la punta. */
  length: number;
  /** Masa del tramo visible más lo que lleve en la punta (g). */
  mass: number;
  /** Momento de inercia respecto del anclaje (g·u²): cuánto cuesta moverlo. */
  inertia: number;
  /** El quebrado tiene rodilla (o codo). */
  knee: boolean;
  /** Posición de la rodilla o el codo, si queda en el tramo visible. */
  joint: Vec3 | null;
  grounded: boolean;
}

export interface Bone {
  palito: string;
  role: BoneRole;
  from: string;
  to: string;
}

export interface Attack {
  kind: AttackKind;
  /** Miembro que pega (null: todo el cuerpo). */
  limb: string | null;
  /** Fuerza relativa. */
  power: number;
  /** Alcance horizontal desde el centro de masa. */
  reach: number;
  /** Tiempo de preparación relativo (miembros pesados y largos tardan más). */
  windup: number;
  /**
   * Brazo en cadena (torso → palito → chizito → … → la punta): el palito del
   * hombro. El golpe gira toda la cadena desde ahí, no solo el último tramo.
   */
  shoulder?: string;
}

export interface RawStats {
  /** Volumen de chizitos (cm³). */
  volume: number;
  /** Masa total (g). */
  mass: number;
  stability: number;
  speed: number;
  reach: number;
  power: number;
}

export interface Stats {
  vida: number;
  estabilidad: number;
  velocidad: number;
  alcance: number;
  golpe: number;
}

export interface Anatomy {
  torso: string | null;
  head: string | null;
  limbs: Limb[];
  bones: Bone[];
  /** Chizitos que toca cada palito, en orden a lo largo del palito. */
  attachments: Record<string, string[]>;
  /** Piezas que no están unidas al torso. */
  loose: string[];
  mass: number;
  centerOfMass: Vec3;
  groundY: number;
  height: number;
  /** Puntos que tocan el piso. */
  contacts: Vec3[];
  /** Casco convexo de los apoyos (sobre el piso). */
  support: Vec3[];
  stance: Stance;
  balance: Balance;
  attacks: Attack[];
  raw: RawStats;
  stats: Stats;
  warnings: string[];
}

const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

/** Masa de una pieza (g), con las mismas densidades que el análisis. */
export function partMass(part: ChizitoPart | PalitoPart) {
  return part.kind === "chizito"
    ? chizitoVolume(part) * CM3_PER_UNIT3 * DENSITY_CHIZITO
    : palitoVolume(part) * CM3_PER_UNIT3 * DENSITY_PALITO;
}

interface ChizitoInfo {
  part: ChizitoPart;
  capsule: Capsule;
  center: THREE.Vector3;
  volume: number;
  mass: number;
  lowest: number;
  top: number;
}

interface PalitoInfo {
  part: PalitoPart;
  axis: THREE.Vector3[];
  /** Índice de la bisagra en `axis` (quebrado), o null. */
  hinge: number | null;
  radius: number;
  length: number;
  mass: number;
  center: THREE.Vector3;
  /** Para cada muestra del eje, el chizito que la contiene (o null). */
  inside: (string | null)[];
  /** Tramos dentro de cada chizito, en orden. */
  runs: { chizito: string; first: number; last: number }[];
}

/** Análisis sin normalizar los stats (lo usa también la referencia). */
function analyzeStructure(design: DollDesign): Omit<Anatomy, "stats"> {
  const warnings: string[] = [];

  // ---------- Piezas ----------
  const chizitos = new Map<string, ChizitoInfo>();
  for (const part of design.parts) {
    if (part.kind !== "chizito") continue;
    const capsule = chizitoCapsule(part);
    const volume = chizitoVolume(part) * CM3_PER_UNIT3;
    chizitos.set(part.id, {
      part,
      capsule,
      center: capsule.a.clone().add(capsule.b).multiplyScalar(0.5),
      volume,
      mass: volume * DENSITY_CHIZITO,
      lowest: Math.min(capsule.a.y, capsule.b.y) - capsule.radius,
      top: Math.max(capsule.a.y, capsule.b.y) + capsule.radius,
    });
  }

  const palitos = new Map<string, PalitoInfo>();
  for (const part of design.parts) {
    if (part.kind !== "palito") continue;
    const shape = PALITO_TYPES[part.type].shape;
    const { points: axis, hinge } = palitoAxis(part);
    const inside = axis.map((p) => {
      let best: string | null = null;
      let bestDist = Infinity;
      for (const [id, c] of chizitos) {
        if (!insideCapsule(p, c.capsule, ATTACH_MARGIN)) continue;
        const d = p.distanceTo(c.center);
        if (d < bestDist) {
          bestDist = d;
          best = id;
        }
      }
      return best;
    });
    const runs: PalitoInfo["runs"] = [];
    inside.forEach((c, i) => {
      if (!c) return;
      const last = runs[runs.length - 1];
      if (last && last.chizito === c && last.last === i - 1) last.last = i;
      else runs.push({ chizito: c, first: i, last: i });
    });
    palitos.set(part.id, {
      part,
      axis,
      hinge,
      radius: shape.radius,
      length: palitoLength(part),
      mass: palitoVolume(part) * CM3_PER_UNIT3 * DENSITY_PALITO,
      center: axis.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(axis.length),
      inside,
      runs,
    });
  }

  const attachments: Record<string, string[]> = {};
  const degree = new Map<string, number>();
  const neighbors = new Map<string, Set<string>>();
  for (const id of chizitos.keys()) {
    degree.set(id, 0);
    neighbors.set(id, new Set());
  }
  for (const [id, p] of palitos) {
    const touched = [...new Set(p.runs.map((r) => r.chizito))];
    attachments[id] = touched;
    for (const c of touched) {
      degree.set(c, (degree.get(c) ?? 0) + 1);
      for (const o of touched) if (o !== c) neighbors.get(c)!.add(o);
    }
  }

  // ---------- Torso y conexión ----------
  let torso: string | null = null;
  let bestScore = -Infinity;
  for (const [id, c] of chizitos) {
    const score = c.volume * (1 + 0.25 * (degree.get(id) ?? 0));
    if (score > bestScore) {
      bestScore = score;
      torso = id;
    }
  }
  if (!torso) warnings.push("Falta un chizito para el cuerpo.");

  const depth = new Map<string, number>();
  if (torso) {
    depth.set(torso, 0);
    const queue = [torso];
    while (queue.length) {
      const c = queue.shift()!;
      for (const n of neighbors.get(c) ?? []) {
        if (depth.has(n)) continue;
        depth.set(n, depth.get(c)! + 1);
        queue.push(n);
      }
    }
  }
  const inBody = (id: string) => depth.has(id);
  const bodyPalitos = [...palitos.values()].filter((p) => attachments[p.part.id].some(inBody));
  const loose = [
    ...[...chizitos.keys()].filter((id) => !inBody(id)),
    ...[...palitos.keys()].filter((id) => !attachments[id].some(inBody)),
  ];
  if (loose.length) {
    warnings.push(
      loose.length === 1
        ? "Hay una pieza suelta: no está clavada al muñeco."
        : `Hay ${loose.length} piezas sueltas: no están clavadas al muñeco.`,
    );
  }

  // ---------- Piso ----------
  let groundY = Infinity;
  let topY = -Infinity;
  for (const [id, c] of chizitos) {
    if (!inBody(id)) continue;
    groundY = Math.min(groundY, c.lowest);
    topY = Math.max(topY, c.top);
  }
  for (const p of bodyPalitos) {
    for (const q of p.axis) {
      groundY = Math.min(groundY, q.y);
      topY = Math.max(topY, q.y);
    }
  }
  if (!Number.isFinite(groundY)) groundY = 0;
  if (!Number.isFinite(topY)) topY = groundY;

  // ---------- Masa ----------
  let mass = 0;
  const com = new THREE.Vector3();
  for (const [id, c] of chizitos) {
    if (!inBody(id)) continue;
    mass += c.mass;
    com.addScaledVector(c.center, c.mass);
  }
  for (const p of bodyPalitos) {
    mass += p.mass;
    com.addScaledVector(p.center, p.mass);
  }
  if (mass > 0) com.divideScalar(mass);

  // ---------- Reposo ----------
  const rest = settle(
    [...chizitos.entries()].filter(([id]) => inBody(id)).map(([, c]) => c.capsule),
    bodyPalitos.flatMap((p) => p.axis),
    com,
  );
  /** Altura sobre el piso con el muñeco asentado. */
  const restY = (p: THREE.Vector3) => rest.up.dot(p.clone().sub(com)) - rest.ground;
  const restLowest = (c: ChizitoInfo) => Math.min(restY(c.capsule.a), restY(c.capsule.b)) - c.capsule.radius;
  /** Altura de la panza (el chizito más bajo) sobre el piso, asentado. */
  let belly = Infinity;
  for (const [id, c] of chizitos) if (inBody(id)) belly = Math.min(belly, restLowest(c));
  const legSlack = Math.max(LEG_GROUND_TOLERANCE, Number.isFinite(belly) ? LEG_REACH_CLEARANCE * belly : 0);

  // ---------- Cabeza ----------
  const torsoInfo = torso ? chizitos.get(torso)! : null;
  let head: string | null = null;
  let headPalito: string | null = null;
  if (torsoInfo) {
    let bestY = -Infinity;
    for (const p of bodyPalitos) {
      const touched = attachments[p.part.id];
      if (!touched.includes(torso!) || touched.length < 2) continue;
      for (const other of touched) {
        if (other === torso) continue;
        const o = chizitos.get(other)!;
        const dir = o.center.clone().sub(torsoInfo.center).normalize();
        if (o.center.y > torsoInfo.top && dir.y > 0.5 && o.center.y > bestY) {
          bestY = o.center.y;
          head = other;
          headPalito = p.part.id;
        }
      }
    }
  }

  // ---------- Miembros y huesos ----------
  const limbs: Limb[] = [];
  const bones: Bone[] = [];

  const makeLimb = (
    p: PalitoInfo,
    suffix: string,
    root: string,
    anchorIdx: number,
    tipIdx: number,
    tip: THREE.Vector3,
    tipChizito: string | null,
  ) => {
    const anchor = p.axis[anchorIdx];
    // la bisagra cuenta solo si queda entre la salida del chizito y la punta
    const h = p.hinge;
    const joint = h !== null && (h - anchorIdx) * (h - tipIdx) < 0 ? v3(p.axis[h]) : null;
    const dir = tip.clone().sub(anchor);
    const reach = dir.length();
    dir.normalize();
    const tipInfo = tipChizito ? chizitos.get(tipChizito)! : null;
    const visible = tipInfo ? Math.max(reach - tipInfo.capsule.radius, 0) : reach;
    const stickMass = p.mass * Math.min(visible / p.length, 1);
    // apoyo: con el muñeco asentado (ver `settle`)
    const lift = tipInfo ? restLowest(tipInfo) : restY(tip);
    const down = dir.dot(rest.up);
    const grounded = lift < GROUND_TOLERANCE || (!tipInfo && down < LEG_REACH_DOWN && lift < legSlack);
    let role: LimbRole;
    if (grounded && down < -0.2) role = "pierna";
    else if (dir.y > 0.6) role = "antena";
    else if (dir.dot(FRONT) < -0.6) role = "cola";
    else role = "brazo";
    limbs.push({
      id: `${p.part.id}${suffix}`,
      palito: p.part.id,
      role,
      root,
      anchor: v3(anchor),
      tip: v3(tip),
      tipChizito,
      length: visible,
      mass: stickMass + (tipInfo?.mass ?? 0),
      inertia: (stickMass * visible * visible) / 3 + (tipInfo ? tipInfo.mass * reach * reach : 0),
      knee: joint !== null,
      joint,
      grounded,
    });
  };

  for (const p of bodyPalitos) {
    const id = p.part.id;
    const touched = attachments[id];
    const last = p.axis.length - 1;
    const freeStart = !p.inside[0];
    const freeEnd = !p.inside[last];

    // Conectores entre chizitos: hueso, cabeza o miembro con algo en la punta
    if (touched.length >= 2) {
      const sorted = [...touched].sort((a, b) => (depth.get(a) ?? 99) - (depth.get(b) ?? 99));
      const root = sorted[0];
      for (const other of sorted.slice(1)) {
        const o = chizitos.get(other)!;
        const run = p.runs.find((r) => r.chizito === root)!;
        const otherRun = p.runs.find((r) => r.chizito === other)!;
        // salida del chizito raíz hacia el otro
        const anchorIdx = otherRun.first > run.last ? run.last : run.first;
        const rootDir = o.center.clone().sub(p.axis[anchorIdx]).normalize();
        const isLeaf = (degree.get(other) ?? 0) === 1;
        const dragging = o.lowest - groundY < GROUND_TOLERANCE && Math.abs(rootDir.y) < 0.5;
        if (id === headPalito) {
          bones.push({ palito: id, role: "cuello", from: root, to: other });
        } else if (isLeaf && !dragging) {
          const tipIdx = otherRun.first > run.last ? otherRun.first : otherRun.last;
          makeLimb(p, `:${other}`, root, anchorIdx, tipIdx, o.center.clone(), other);
        } else {
          bones.push({ palito: id, role: rootDir.y > 0.5 ? "cuello" : "columna", from: root, to: other });
        }
      }
    }

    // Puntas libres: miembros
    if (freeStart && p.runs.length) {
      const run = p.runs[0];
      makeLimb(p, ":0", run.chizito, run.first, 0, p.axis[0].clone(), null);
    }
    if (freeEnd && p.runs.length) {
      const run = p.runs[p.runs.length - 1];
      makeLimb(p, ":1", run.chizito, run.last, last, p.axis[last].clone(), null);
    }
  }

  // ---------- Apoyos ----------
  const contacts: THREE.Vector3[] = [];
  const addContact = (x: number, z: number) => {
    if (contacts.some((c) => Math.hypot(c.x - x, c.z - z) < 0.01)) return;
    contacts.push(new THREE.Vector3(x, groundY, z));
  };
  const feet = limbs.filter((l) => l.role === "pierna" && l.grounded);
  for (const l of feet) addContact(l.tip[0], l.tip[2]);
  for (const [id, c] of chizitos) {
    if (!inBody(id) || c.lowest - groundY >= GROUND_TOLERANCE) continue;
    // panza apoyada: la parte de abajo de la cápsula, con un poco de ancho
    const { a, b, radius } = c.capsule;
    const ends = Math.abs(a.y - b.y) < radius ? [a, b] : [a.y < b.y ? a : b];
    const along = b.clone().sub(a).setY(0);
    const side = along.lengthSq() > 1e-8 ? new THREE.Vector3(-along.z, 0, along.x).normalize() : new THREE.Vector3(1, 0, 0);
    for (const e of ends) {
      addContact(e.x + side.x * radius * 0.5, e.z + side.z * radius * 0.5);
      addContact(e.x - side.x * radius * 0.5, e.z - side.z * radius * 0.5);
    }
  }
  const support = convexHull(contacts);
  const comHeight = Math.max(com.y - groundY, 0.02);

  let balance: Balance;
  let stability: number;
  if (support.length === 0) {
    balance = "se cae";
    stability = 0;
  } else if (support.length === 1) {
    balance = "dinámico";
    stability = 0.05;
  } else if (support.length === 2) {
    const [p, q] = support;
    const seg = q.clone().sub(p);
    const t = com.clone().sub(p).dot(seg) / Math.max(seg.lengthSq(), 1e-8);
    const spread = Math.sqrt(seg.x * seg.x + seg.z * seg.z);
    balance = t > -0.1 && t < 1.1 ? "dinámico" : "se cae";
    stability = balance === "dinámico" ? 0.08 + 0.1 * Math.min(spread / comHeight, 1) : 0;
  } else {
    const margin = signedDistanceInside(com, support);
    balance = margin > -0.005 ? "estable" : "se cae";
    stability = balance === "estable" ? 0.15 + Math.max(margin, 0) / comHeight : 0;
  }
  if (balance === "se cae") warnings.push("Inestable: el centro de masa queda fuera de los apoyos.");

  const stance: Stance = feet.length >= 2 ? "camina" : feet.length === 1 ? "salta" : "rueda";

  // ---------- Ataques ----------
  const attacks: Attack[] = [];
  const horizontalReach = (p: Vec3, extra = 0) => Math.hypot(p[0] - com.x, p[2] - com.z) + extra;
  const windupOf = (inertia: number) => Math.sqrt(inertia) * 2;

  /**
   * Brazo en cadena: el miembro sale de un chizito que cuelga del torso por
   * huesos "columna" en el aire (torso → palito → chizito → palito → maza). El
   * golpe sale del hombro: gira todo lo que cuelga de él, con su masa, su
   * inercia y su largo. Un cuello no cuenta (la cabeza tiene su cabezazo) ni una
   * columna apoyada (el cuerpo de un gusano).
   */
  const boneTo = new Map(bones.map((b) => [b.to, b]));
  const armChain = (l: Limb) => {
    if (!torso) return null;
    let c = l.root;
    let shoulder: Bone | null = null;
    for (let guard = 0; c !== torso && guard < 8; guard++) {
      const b = boneTo.get(c);
      if (!b || b.role !== "columna" || chizitos.get(c)!.lowest - groundY < GROUND_TOLERANCE) return null;
      shoulder = b;
      c = b.from;
    }
    if (!shoulder || c !== torso) return null;
    const sp = palitos.get(shoulder.palito)!;
    const run = sp.runs.find((r) => r.chizito === torso);
    const otherRun = sp.runs.find((r) => r.chizito === shoulder.to);
    if (!run || !otherRun) return null;
    // pivote: donde el palito del hombro sale del torso
    const pivot = sp.axis[otherRun.first > run.last ? run.last : run.first];
    // todo lo que cuelga del hombro; si algo vuelve al torso, la cadena no está libre
    const chainChizitos = new Set([shoulder.to]);
    const chainPalitos = new Set([shoulder.palito]);
    const queue = [shoulder.to];
    while (queue.length) {
      const id = queue.pop()!;
      for (const [pid, touched] of Object.entries(attachments)) {
        if (chainPalitos.has(pid) || !touched.includes(id)) continue;
        if (touched.includes(torso)) return null;
        chainPalitos.add(pid);
        for (const o of touched) {
          if (chainChizitos.has(o)) continue;
          chainChizitos.add(o);
          queue.push(o);
        }
      }
    }
    let chainMass = 0;
    let inertia = 0;
    for (const id of chainChizitos) {
      const ci = chizitos.get(id)!;
      chainMass += ci.mass;
      inertia += ci.mass * ci.center.distanceToSquared(pivot);
    }
    for (const id of chainPalitos) {
      const pi = palitos.get(id)!;
      chainMass += pi.mass;
      inertia += pi.mass * pi.center.distanceToSquared(pivot);
    }
    const tipRadius = l.tipChizito ? chizitos.get(l.tipChizito)!.capsule.radius : 0;
    const length = pivot.distanceTo(new THREE.Vector3(...l.tip)) + tipRadius;
    return { shoulder: shoulder.palito, mass: chainMass, inertia, length };
  };

  for (const l of limbs) {
    const tipRadius = l.tipChizito ? chizitos.get(l.tipChizito)!.capsule.radius : 0;
    const chain = l.role === "brazo" || (l.role === "antena" && l.tipChizito) ? armChain(l) : null;
    const base = chain ? chain.mass * chain.length : l.mass * l.length;
    const windup = windupOf(chain ? chain.inertia : l.inertia);
    const shoulder = chain?.shoulder;
    if (l.role === "brazo") {
      attacks.push({
        kind: l.tipChizito ? "mazazo" : "piña",
        limb: l.id,
        power: base * (l.tipChizito ? 1.4 : 1) * (l.knee ? 1.15 : 1),
        reach: horizontalReach(l.tip, tipRadius),
        windup,
        shoulder,
      });
    } else if (l.role === "cola") {
      attacks.push({ kind: "coletazo", limb: l.id, power: base * 1.1, reach: horizontalReach(l.tip, tipRadius), windup });
    } else if (l.role === "antena" && l.tipChizito) {
      attacks.push({ kind: "mazazo", limb: l.id, power: base * 1.2, reach: horizontalReach(l.tip, tipRadius), windup, shoulder });
    }
  }
  if (head && torsoInfo) {
    const h = chizitos.get(head)!;
    const neck = h.center.distanceTo(torsoInfo.center);
    attacks.push({
      kind: "cabezazo",
      limb: null,
      power: h.mass * neck * 1.5,
      reach: horizontalReach(v3(h.center), h.capsule.radius) + neck * 0.5,
      windup: windupOf(h.mass * neck * neck),
    });
  }
  // con dos patas también: patea apoyado un instante en la otra (como una persona).
  // Una patada por lado (izquierda, derecha, medio), con la pata de más adelante
  // de ese lado: con muchas patas no se llena la lista de patadas iguales
  if (feet.length >= 2) {
    const sideOf = (l: Limb) => {
      const x = l.anchor[0] - com.x;
      return x > SIDE_MARGIN ? 1 : x < -SIDE_MARGIN ? -1 : 0;
    };
    const kickers = new Map<number, Limb>();
    // solo las del torso: las otras no las maneja la marcha (ver buildRig)
    for (const leg of feet.filter((l) => l.root === torso)) {
      const side = sideOf(leg);
      const best = kickers.get(side);
      const ahead = best ? leg.tip[2] - best.tip[2] : Infinity;
      if (!best || ahead > 0.01 || (ahead > -0.01 && leg.length > best.length)) kickers.set(side, leg);
    }
    for (const leg of kickers.values()) {
      attacks.push({ kind: "patada", limb: leg.id, power: leg.mass * leg.length * 0.9, reach: horizontalReach(leg.tip), windup: windupOf(leg.inertia) });
    }
  }
  if (attacks.length === 0 && torsoInfo) {
    attacks.push({ kind: "embestida", limb: null, power: mass * torsoInfo.capsule.radius * 0.5, reach: torsoInfo.capsule.radius * 1.5, windup: 0.5 });
  }
  attacks.sort((a, b) => b.power - a.power);

  // ---------- Stats crudos ----------
  const volume = [...chizitos.entries()].filter(([id]) => inBody(id)).reduce((s, [, c]) => s + c.volume, 0);
  const legLength = feet.length ? feet.reduce((s, l) => s + l.length, 0) / feet.length : 0;
  const massFactor = Math.pow(Math.max(mass, 0.1), 0.35);
  let speed: number;
  if (stance === "camina") speed = (Math.sqrt(legLength) * (1 + 0.08 * (feet.length - 2))) / massFactor;
  else if (stance === "salta") speed = (0.7 * Math.sqrt(legLength)) / massFactor;
  else speed = (0.45 * Math.sqrt(0.2)) / massFactor;
  const reach = attacks.reduce((m, a) => Math.max(m, a.reach), 0);
  const power = attacks.reduce((m, a) => Math.max(m, a.power), 0);

  return {
    torso,
    head,
    limbs,
    bones,
    attachments,
    loose,
    mass,
    centerOfMass: v3(com),
    groundY,
    height: topY - groundY,
    contacts: contacts.map(v3),
    support: support.map(v3),
    stance,
    balance,
    attacks,
    raw: { volume, mass, stability, speed, reach, power },
    warnings,
  };
}

let reference: RawStats | null = null;

/** Análisis completo, con los stats en 0–100 (el muñeco de referencia da 50). */
export function analyze(design: DollDesign): Anatomy {
  const structure = analyzeStructure(design);
  reference ??= analyzeStructure(REFERENCE_DESIGN).raw;
  const rel = (value: number, ref: number) => THREE.MathUtils.clamp((50 * value) / Math.max(ref, 1e-6), 0, 100);
  const { raw } = structure;
  return {
    ...structure,
    stats: {
      vida: rel(raw.volume, reference.volume),
      // escala absoluta: el bípedo de referencia es precario a propósito
      estabilidad: THREE.MathUtils.clamp((raw.stability / 0.4) * 100, 0, 100),
      velocidad: rel(raw.speed, reference.speed),
      alcance: rel(raw.reach, reference.reach),
      golpe: rel(raw.power, reference.power),
    },
  };
}

// ---------- Reposo ----------

/** Lo más que se inclina un muñeco al asentarse sobre sus patas. */
const MAX_SETTLE_TILT = Math.tan(THREE.MathUtils.degToRad(25));
const SETTLE_STEPS = [0.035, 0.009, 0.002];
const SETTLE_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * Cómo queda apoyado el muñeco. Armado a mano, las patas casi nunca terminan a
 * la misma altura (sobre todo con tres o más, abiertas): apoyado en la mesa no
 * se queda como se lo armó, se inclina hasta descansar en ellas. Se lo gira
 * alrededor del centro de masa bajando el centro de masa respecto de lo más
 * bajo (lo que hace la gravedad), y la pose se usa solo si queda estable (el
 * centro de masa sobre los apoyos) sin inclinarse demasiado; si no, se cae
 * igual o se mantiene activamente (un bípedo) y vale la pose armada.
 *
 * `up`: la dirección del diseño que queda vertical. `ground`: la altura del
 * piso sobre el centro de masa, medida sobre `up` (negativa).
 */
function settle(capsules: Capsule[], points: THREE.Vector3[], com: THREE.Vector3) {
  const offsets = points.map((p) => p.clone().sub(com));
  const ends = capsules.map((c) => ({ a: c.a.clone().sub(com), b: c.b.clone().sub(com), radius: c.radius }));
  const up = new THREE.Vector3();
  const lowest = (x: number, z: number) => {
    up.set(x, 1, z).normalize();
    let min = Infinity;
    for (const o of offsets) min = Math.min(min, up.dot(o));
    for (const e of ends) min = Math.min(min, Math.min(up.dot(e.a), up.dot(e.b)) - e.radius);
    return min;
  };
  const identity = { up: new THREE.Vector3(0, 1, 0), ground: lowest(0, 0) };
  if (!Number.isFinite(identity.ground)) return { up: identity.up, ground: 0 };

  // bajar el centro de masa = subir lo más bajo (medido desde el centro de masa)
  let x = 0;
  let z = 0;
  let best = identity.ground;
  for (const step of SETTLE_STEPS) {
    for (let guard = 0; guard < 64; guard++) {
      let next: [number, number] | null = null;
      for (const [dx, dz] of SETTLE_DIRS) {
        const nx = x + dx * step;
        const nz = z + dz * step;
        if (Math.hypot(nx, nz) > MAX_SETTLE_TILT) continue;
        const g = lowest(nx, nz);
        if (g > best + 1e-7) {
          best = g;
          next = [nx, nz];
        }
      }
      if (!next) break;
      [x, z] = next;
    }
  }
  if (x === 0 && z === 0) return identity;

  // ¿queda estable? Apoyos proyectados en el plano del piso (el centro de masa es el origen)
  up.set(x, 1, z).normalize();
  const e1 = new THREE.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
  const e2 = new THREE.Vector3().crossVectors(up, e1);
  const contacts: THREE.Vector3[] = [];
  const touch = (o: THREE.Vector3) => {
    const p = new THREE.Vector3(e1.dot(o), 0, e2.dot(o));
    if (!contacts.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 0.01)) contacts.push(p);
  };
  for (const o of offsets) if (up.dot(o) - best < GROUND_TOLERANCE) touch(o);
  for (const e of ends) {
    for (const o of [e.a, e.b]) if (up.dot(o) - e.radius - best < GROUND_TOLERANCE) touch(o);
  }
  const hull = convexHull(contacts);
  if (hull.length < 3 || signedDistanceInside(new THREE.Vector3(), hull) < 0.005) return identity;
  return { up: up.clone(), ground: best };
}

// ---------- Geometría 2D sobre el piso (XZ) ----------

function convexHull(points: THREE.Vector3[]): THREE.Vector3[] {
  if (points.length < 3) return [...points];
  const pts = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) =>
    (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: THREE.Vector3[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: THREE.Vector3[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  // todos alineados: queda un segmento entre los extremos
  return hull.length >= 3 ? hull : [pts[0], pts[pts.length - 1]];
}

/** Distancia (en XZ) del punto al borde del polígono convexo: positiva adentro. */
function signedDistanceInside(p: THREE.Vector3, poly: THREE.Vector3[]) {
  let inside = true;
  let minDist = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    // casco en sentido antihorario: el interior queda a la izquierda
    if (ex * (p.z - a.z) - ez * (p.x - a.x) < 0) inside = false;
    const t = THREE.MathUtils.clamp(((p.x - a.x) * ex + (p.z - a.z) * ez) / (ex * ex + ez * ez), 0, 1);
    minDist = Math.min(minDist, Math.hypot(p.x - (a.x + ex * t), p.z - (a.z + ez * t)));
  }
  return inside ? minDist : -minDist;
}

/** Nombre corto del tipo de pieza, para la interfaz. */
export function partName(design: DollDesign, id: string) {
  const part = design.parts.find((p) => p.id === id);
  if (!part) return id;
  return part.kind === "chizito" ? `chizito ${CHIZITO_TYPES[part.type].name.toLowerCase()}` : `palito ${PALITO_TYPES[part.type].name.toLowerCase()}`;
}
