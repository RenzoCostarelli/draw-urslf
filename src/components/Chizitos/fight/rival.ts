import * as THREE from "three";
import { LIMITS, palitoQuaternion, placeChizitoOnTip, type Orientation } from "../builder/placement";
import { analyze, type Anatomy } from "../model/anatomy";
import { CHIZITO_TYPES, PALITO_TYPES, type ChizitoTypeId, type PalitoTypeId } from "../model/catalog";
import { reseed, type ChizitoPart, type DollDesign, type PalitoPart, type Part, type Vec3 } from "../model/design";
import { PRESETS } from "../model/presets";
import { hashSeed, lerp, mulberry32, type Rng } from "../model/rng";
import { chizitoCapsule, insideCapsule, palitoAxis } from "../model/shapes";
import { closestSegments, partChain } from "./colliders";

/**
 * Rival generado con seed: se arman muñecos al azar sobre plantillas (bípedo,
 * cuadrúpedo, trípode, pogo, gusano), se descartan los que no se paran, tienen
 * piezas encimadas o no pueden pegar, y se elige el que tiene un presupuesto de
 * stats parecido al del muñeco del jugador.
 */

const NAMES = [
  "El Crocante",
  "Don Palito",
  "La Maza",
  "Chizitor",
  "Grisín Furioso",
  "Pancho Puff",
  "El Inflado",
  "Doña Miga",
  "Capitán Queso",
  "El Quebradizo",
  "Tía Espuma",
  "Ñoqui de Maíz",
];

const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
const deg = THREE.MathUtils.degToRad;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const pick = <T>(rng: Rng, list: T[]): T => list[Math.floor(rng() * list.length) % list.length];

/** Piezas de un muñeco en armado. */
class Kit {
  readonly parts: Part[] = [];
  private n = 0;
  private readonly seed: number;
  constructor(seed: number) {
    this.seed = seed;
  }

  private id(prefix: string) {
    return `${prefix}${++this.n}`;
  }

  chizito(type: ChizitoTypeId, center: THREE.Vector3, axis: THREE.Vector3): ChizitoPart {
    const q = new THREE.Quaternion().setFromUnitVectors(UP, axis.clone().normalize());
    const id = this.id("c");
    const part: ChizitoPart = {
      kind: "chizito",
      id,
      type,
      seed: hashSeed(this.seed, id),
      position: center.toArray() as Vec3,
      quaternion: [q.x, q.y, q.z, q.w],
    };
    this.parts.push(part);
    return part;
  }

  /** Palito clavado en `from` que sale hacia `dir` (la curva hacia arriba, como en el constructor). */
  palito(type: PalitoTypeId, from: THREE.Vector3, dir: THREE.Vector3, hinge?: number): PalitoPart {
    const q = palitoQuaternion(dir.clone().normalize());
    const id = this.id("p");
    const part: PalitoPart = {
      kind: "palito",
      id,
      type,
      seed: hashSeed(this.seed, id),
      position: from.toArray() as Vec3,
      quaternion: [q.x, q.y, q.z, q.w],
      hinge,
    };
    this.parts.push(part);
    return part;
  }

  /** Chizito ensartado en la punta final del palito. */
  skewer(type: ChizitoTypeId, palito: PalitoPart, orientation: Orientation): ChizitoPart {
    const { points } = palitoAxis(palito);
    const tip = points[points.length - 1];
    const tangent = tip.clone().sub(points[points.length - 2]).normalize();
    const draft = placeChizitoOnTip(type, tip, tangent, orientation);
    const id = this.id("c");
    const part = { ...draft, id, seed: hashSeed(this.seed, id) } as ChizitoPart;
    this.parts.push(part);
    return part;
  }
}

type Template = (k: Kit, rng: Rng) => void;

function shape(type: ChizitoTypeId) {
  return CHIZITO_TYPES[type].shape;
}

/** Brazos a los costados de un cuerpo parado (de a par o uno solo), a veces con maza. */
function arms(k: Kit, rng: Rng, yc: number, h: number, pair: boolean, maceChance: number) {
  const type = pick<PalitoTypeId>(rng, ["largo", "largo", "largo", "curvo", "quebrado", "grueso"]);
  const elev = deg(lerp(-12, 28, rng()));
  const fwd = lerp(-0.05, 0.35, rng());
  const y = yc + h * lerp(0.05, 0.6, rng());
  const mace = rng() < maceChance ? pick<ChizitoTypeId>(rng, ["corto", "corto", "fino"]) : null;
  const orientation: Orientation = rng() < 0.6 ? 0 : 1;
  const sides = pair ? [-1, 1] : [rng() < 0.5 ? -1 : 1];
  for (const s of sides) {
    const arm = k.palito(type, v(s * 0.02, y, 0), v(s * Math.cos(elev), Math.sin(elev), fwd), type === "quebrado" ? 0.5 : undefined);
    if (mace) k.skewer(mace, arm, orientation);
  }
}

/** Cuello corto y cabeza sobre la tapa de arriba de un cuerpo parado. */
function head(k: Kit, rng: Rng, topY: number) {
  const neck = k.palito("largo", v(0, topY, 0), v(0, 1, lerp(0, 0.15, rng())));
  k.skewer(pick<ChizitoTypeId>(rng, ["fino", "corto", "corto"]), neck, rng() < 0.5 ? 0 : 1);
}

const biped: Template = (k, rng) => {
  const torso = pick<ChizitoTypeId>(rng, ["gordo", "gordo", "fino"]);
  const { radius: r, halfLength: h } = shape(torso);
  const leg = pick<PalitoTypeId>(rng, ["largo", "largo", "quebrado", "grueso"]);
  const L = PALITO_TYPES[leg].shape.length;
  const splay = deg(lerp(6, 13, rng()));
  const startY = L * Math.cos(splay);
  const yc = startY + h + 0.35 * r;
  k.chizito(torso, v(0, yc, 0), UP);
  for (const s of [-1, 1]) k.palito(leg, v(s * 0.025, startY, 0), v(s * Math.sin(splay), -Math.cos(splay), 0));
  arms(k, rng, yc, h, true, 0.45);
  if (rng() < 0.75) head(k, rng, yc + h + 0.35 * r);
};

const tripod: Template = (k, rng) => {
  const torso = pick<ChizitoTypeId>(rng, ["gordo", "fino"]);
  const { radius: r, halfLength: h } = shape(torso);
  const leg = pick<PalitoTypeId>(rng, ["largo", "largo", "grueso"]);
  const L = PALITO_TYPES[leg].shape.length;
  const splay = deg(lerp(14, 22, rng()));
  const startY = L * Math.cos(splay);
  const yc = startY + h + 0.35 * r;
  k.chizito(torso, v(0, yc, 0), UP);
  for (const a of [90, 210, 330]) {
    const t = deg(a);
    const out = Math.sin(splay);
    k.palito(leg, v(0.02 * Math.cos(t), startY, 0.02 * Math.sin(t)), v(out * Math.cos(t), -Math.cos(splay), out * Math.sin(t)));
  }
  arms(k, rng, yc, h, rng() < 0.5, 0.65);
  if (rng() < 0.4) head(k, rng, yc + h + 0.35 * r);
};

const quadruped: Template = (k, rng) => {
  const torso = pick<ChizitoTypeId>(rng, ["gordo", "gordo", "fino"]);
  const { radius: r, halfLength: h } = shape(torso);
  const leg = pick<PalitoTypeId>(rng, ["largo", "largo", "grueso", "quebrado"]);
  const L = PALITO_TYPES[leg].shape.length;
  const out = lerp(0.12, 0.25, rng());
  const fb = lerp(0.05, 0.18, rng());
  const dirY = 1 / Math.hypot(out, 1, fb);
  const startY = L * dirY;
  const yc = startY + 0.45 * r;
  k.chizito(torso, v(0, yc, 0), FRONT);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.palito(leg, v(sx * 0.035, startY, sz * h * 0.85), v(sx * out, -1, sz * fb));
  }
  const hasHead = rng() < 0.75;
  if (hasHead) {
    const neck = k.palito("largo", v(0, yc + 0.02, h + 0.4 * r), v(0, 0.73, 0.68));
    k.skewer(pick<ChizitoTypeId>(rng, ["corto", "fino"]), neck, rng() < 0.5 ? 1 : 0);
  } else {
    // cuerno con maza adelante
    const horn = k.palito("largo", v(0, yc + 0.02, h + 0.4 * r), v(0, 0.35, 1));
    k.skewer("corto", horn, 0);
  }
  if (rng() < 0.6) k.palito(pick<PalitoTypeId>(rng, ["curvo", "largo", "grueso"]), v(0, yc + 0.02, -(h + 0.4 * r)), v(0, 0.5, -1));
};

const pogo: Template = (k, rng) => {
  const torso = pick<ChizitoTypeId>(rng, ["gordo", "fino"]);
  const { radius: r, halfLength: h } = shape(torso);
  const leg = pick<PalitoTypeId>(rng, ["grueso", "grueso", "largo"]);
  const L = PALITO_TYPES[leg].shape.length;
  const yc = L + h + 0.35 * r;
  k.palito(leg, v(0, L, 0), v(0, -1, 0));
  k.chizito(torso, v(0, yc, 0), UP);
  arms(k, rng, yc, h, true, 0.35);
  if (rng() < 0.8) head(k, rng, yc + h + 0.35 * r);
};

const worm: Template = (k, rng) => {
  const count = pick(rng, [2, 3, 3]);
  const types: ChizitoTypeId[] = [
    pick<ChizitoTypeId>(rng, ["fino", "corto"]),
    ...(count === 3 ? ["fino" as ChizitoTypeId] : []),
    pick<ChizitoTypeId>(rng, ["gordo", "fino"]),
  ];
  const lengths = types.map((t) => 2 * (shape(t).halfLength + shape(t).radius));
  const gap = 0.03;
  let z = -(lengths.reduce((s, l) => s + l, 0) + gap * (count - 1)) / 2;
  const fronts: number[] = [];
  types.forEach((t, i) => {
    const center = z + lengths[i] / 2;
    k.chizito(t, v(0, shape(t).radius, center), FRONT);
    fronts.push(z + lengths[i]);
    z += lengths[i] + gap;
  });
  for (let i = 0; i < count - 1; i++) {
    const y = Math.min(shape(types[i]).radius, shape(types[i + 1]).radius);
    k.palito("largo", v(0, y, fronts[i] - 0.06), v(0, 0, 1));
  }
  const front = types[count - 1];
  const fr = shape(front).radius;
  const tip = fronts[count - 1];
  if (rng() < 0.55) {
    // trompa con maza: mazazo
    const snout = k.palito(pick<PalitoTypeId>(rng, ["largo", "grueso"]), v(0, fr, tip - 0.08), v(0, 0.15, 1));
    k.skewer("corto", snout, rng() < 0.5 ? 0 : 1);
  } else {
    for (const s of [-1, 1]) k.palito("largo", v(s * 0.03, fr + 0.05, tip - fr), v(s * 0.3, 1, 0.2));
  }
};

const TEMPLATES: Template[] = [biped, biped, biped, quadruped, quadruped, tripod, tripod, pogo, worm];

/** Presupuesto de un muñeco: suma de stats (la estabilidad pesa la mitad). */
function budget(a: Anatomy) {
  const s = a.stats;
  return s.vida + s.golpe + s.alcance + s.velocidad + 0.5 * s.estabilidad;
}

/** Baja el muñeco para que lo más bajo toque el piso. */
function grounded(design: DollDesign): DollDesign {
  const { groundY } = analyze(design);
  if (Math.abs(groundY) < 1e-6) return design;
  return {
    ...design,
    parts: design.parts.map((p) => ({ ...p, position: [p.position[0], p.position[1] - groundY, p.position[2]] as Vec3 })),
  };
}

/**
 * Piezas encimadas, con las mismas reglas que el constructor (chizitos que se
 * pisan, palitos que se cruzan afuera de los chizitos) pero sobre cadenas más
 * gruesas: hay que revisar decenas de candidatos.
 */
function overlaps(design: DollDesign): boolean {
  if (design.parts.filter((p) => p.kind === "chizito").length > LIMITS.chizito) return true;
  if (design.parts.filter((p) => p.kind === "palito").length > LIMITS.palito) return true;
  const chizitos = design.parts.filter((p): p is ChizitoPart => p.kind === "chizito").map(chizitoCapsule);
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  for (let i = 0; i < chizitos.length; i++) {
    for (let j = i + 1; j < chizitos.length; j++) {
      const a = chizitos[i];
      const b = chizitos[j];
      const reach = a.radius + b.radius - 0.012;
      if (closestSegments(a.a, a.b, b.a, b.b, c1, c2) < reach * reach) return true;
    }
  }
  const outside = (p: THREE.Vector3) => !chizitos.some((c) => insideCapsule(p, c));
  const sticks = design.parts
    .filter((p): p is PalitoPart => p.kind === "palito")
    .map((p) => {
      const chain = partChain(p, 10);
      const segs: [THREE.Vector3, THREE.Vector3][] = [];
      for (let i = 0; i < chain.points.length - 1; i++) {
        const [a, b] = [chain.points[i], chain.points[i + 1]];
        if (outside(a.clone().add(b).multiplyScalar(0.5))) segs.push([a, b]);
      }
      return { segs, radius: chain.radius };
    });
  for (let i = 0; i < sticks.length; i++) {
    for (let j = i + 1; j < sticks.length; j++) {
      const reach = sticks[i].radius + sticks[j].radius;
      for (const [a0, a1] of sticks[i].segs) {
        for (const [b0, b1] of sticks[j].segs) if (closestSegments(a0, a1, b0, b1, c1, c2) < reach * reach) return true;
      }
    }
  }
  return false;
}

/** Sirve para pelear: se para, todo clavado, sin piezas encimadas, con algún golpe. */
function check(design: DollDesign): Anatomy | null {
  const a = analyze(design);
  if (!a.torso || a.balance === "se cae" || a.loose.length > 0 || a.attacks.length === 0) return null;
  return overlaps(design) ? null : a;
}

export interface Rival {
  design: DollDesign;
  anatomy: Anatomy;
}

/** Rival para la seed dada, con un presupuesto parecido al de `target` (o al azar). */
export function generateRival(seed: number, target: Anatomy | null): Rival {
  const rng = mulberry32(hashSeed("rival", seed));
  const name = pick(rng, NAMES);
  const want = target ? budget(target) : null;
  const candidates: (Rival & { score: number })[] = [];
  for (let i = 0; i < 60 && candidates.length < 16; i++) {
    const kit = new Kit(hashSeed(seed, i));
    pick(rng, TEMPLATES)(kit, rng);
    const design = grounded({ version: 1, name, parts: kit.parts });
    const anatomy = check(design);
    if (!anatomy) continue;
    const score = want === null ? rng() : Math.abs(budget(anatomy) - want) + 15 * rng();
    candidates.push({ design, anatomy, score });
  }
  candidates.sort((a, b) => a.score - b.score);
  if (candidates[0]) return { design: candidates[0].design, anatomy: candidates[0].anatomy };
  // no debería pasar: una muestra con otras seeds
  const design = { ...reseed(PRESETS[seed % PRESETS.length], seed), name };
  return { design, anatomy: analyze(design) };
}

/** Para depurar en la consola: cuántas plantillas salen válidas. */
export function rivalYield(tries = 200) {
  const rng = mulberry32(7);
  let ok = 0;
  for (let i = 0; i < tries; i++) {
    const kit = new Kit(i);
    pick(rng, TEMPLATES)(kit, rng);
    if (check(grounded({ version: 1, name: "x", parts: kit.parts }))) ok++;
  }
  return ok / tries;
}
