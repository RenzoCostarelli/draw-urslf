import * as THREE from "three";
import type { AttackKind } from "../model/anatomy";
import { CHIZITO_TYPES, PALITO_TYPES } from "../model/catalog";
import type { Bite, ChizitoPart, DollDesign, PalitoPart, Part, Vec3 } from "../model/design";
import { hashSeed, mulberry32, type Rng } from "../model/rng";
import { chizitoCapsule, insideCapsule, nearestAxisParam, palitoSpan } from "../model/shapes";
import { UtilityAI } from "./ai";
import { chainContact, closestSegments, transformChain } from "./colliders";
import { Fighter, type FighterController, type LooseGroup } from "./fighter";
import type { MotorStart } from "../rig/motor";
import { CrumbField, markInitialOverlaps, RigidBody, stepBodies } from "./physics";

/**
 * La pelea entera, sin React: dos muñecos, los golpes, los pedazos que se caen
 * y las migas. `FightScene` la avanza en cada frame y dibuja lo que hay.
 *
 * - Golpes: las cápsulas de las piezas que pegan se barren entre el frame
 *   anterior y este (en subpasos) contra las del rival.
 * - Daño por pieza: un chizito pierde espuma (mordida y migas) y al quedarse
 *   sin espuma se desmigaja; un palito junta esfuerzo (impulso × brazo de
 *   palanca) y al pasar su resistencia (∝ radio³) se parte: lo que queda suelto
 *   se cae y el muñeco se rearma.
 * - Reacción: empujón y ladeo según masa y estabilidad; el que pega rebota un poco.
 * - Fin: KO (se fue el cuerpo, no se para o casi sin vida: se desarma en
 *   cámara lenta), fuera del plato, o por puntos si se acaba el tiempo.
 */

export interface FightSetup {
  designs: [DollDesign, DollDesign];
  names: [string, string];
  seed: number;
  /** Presentación completa (cada muñeco y el VS) o corta (solo el VS, para la revancha). */
  intro?: "completa" | "corta";
  /**
   * Sparring (modo libre): el primero lo maneja `player` y el segundo es un
   * muñeco de práctica que no se mueve ni pega, solo recibe. Sin presentación,
   * sin tiempo ni fin, y la cámara la maneja el usuario. El jugador no se
   * lastima con sus golpes; el muñeco, cuando lo desarman, vuelve a aparecer.
   * `drop`: altura desde la que cae el jugador al entrar (la prueba).
   */
  sparring?: { player: FighterController; drop: number };
}

/** El muñeco de práctica: no camina ni pega. */
const STILL: FighterController = { decide: () => ({ forward: 0, turn: 0, attack: null }) };
/** Dónde arrancan en el sparring: el jugador a la izquierda mirando al muñeco. */
const SPARRING_PLAYER: MotorStart = { x: -0.45, z: 0, yaw: Math.PI / 2 };
const SPARRING_DUMMY: MotorStart = { x: 0.5, z: 0, yaw: -Math.PI / 2 };
/** Cuánto tarda en volver el muñeco de práctica después de desarmarse (s). */
const RESPAWN = 2.5;
/** El jugador apunta al muñeco si lo tiene adelante (ángulo, rad) y cerca (u); si no, al frente. */
const SPARRING_AIM_ANGLE = THREE.MathUtils.degToRad(70);
const SPARRING_AIM_RANGE = 1.3;

/** Pasos de la presentación: el primero, el segundo, el VS. */
export type IntroStep = "a" | "b" | "vs";

/** Cuándo pasa cada paso (segundos); `go` es el arranque de la pelea. Negativo: no pasa. */
export const INTRO_TIMES = {
  completa: { a: 0.15, b: 1.35, vs: 2.55, go: 3.6 },
  corta: { a: -1, b: -1, vs: 0.1, go: 1.15 },
} as const;

export type EndReason = "ko" | "afuera" | "puntos";
export type FightPhase = "intro" | "pelea" | "fin";

export type FightEvent =
  | { type: "pieces" }
  | { type: "phase"; phase: FightPhase }
  | { type: "intro"; step: IntroStep }
  /** Sale un golpe (para el zumbido). */
  | { type: "strike"; attacker: 0 | 1; kind: AttackKind; mass: number; at: Vec3 }
  /** Un pedazo suelto pega contra el piso. */
  | { type: "impact"; speed: number; mass: number; at: Vec3 }
  | {
      type: "hit";
      attacker: 0 | 1;
      kind: AttackKind;
      damage: number;
      broke: boolean;
      crumbled: boolean;
      /** La pieza golpeada: espuma (chizito) o palito. */
      material: "espuma" | "palito";
      /** Dónde fue (mundo). */
      at: Vec3;
      health: [number, number];
    }
  | { type: "end"; winner: 0 | 1 | null; reason: EndReason; health: [number, number] };

/** Una pieza para dibujar: su matriz del diseño al mundo y el ángulo de su bisagra. */
export interface Slot {
  key: string;
  part: Part;
  matrix: THREE.Matrix4;
  hinge: number | undefined;
}

interface SlotSource extends Slot {
  fighter: Fighter | null;
  body: RigidBody | null;
  local: THREE.Matrix4 | null;
}

interface Contact {
  striker: string;
  victim: string;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  depth: number;
}

const TIME_LIMIT = 90;
const START_X = 0.62;
/** Más afuera que esto (sobre la pared del plato), se cae del plato. */
const RING_OUT = 1.42;
/** Hasta acá llegan caminando (igual que el motor). */
const PLATE_LIMIT = 1.2;
/** Espuma que saca un golpe (cm³) por unidad de impulso (g·u/s). */
const DAMAGE = 0.6;
/** Lo máximo que se lleva un golpe de un chizito: hacen falta al menos cuatro. */
const MAX_SHARE = 0.28;
const KNOCKBACK = 0.9;
/** Resistencia de un palito: esfuerzo que aguanta por radio³. */
const PALITO_STRENGTH = 1.4e5;
const KO_HEALTH = 0.15;
const MAX_BITES = 12;

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

export class FightSim {
  readonly fighters: [Fighter, Fighter];
  readonly bodies: RigidBody[] = [];
  readonly crumbs = { foam: new CrumbField(700), miga: new CrumbField(260) };
  phase: FightPhase = "intro";
  result: { winner: 0 | 1 | null; reason: EndReason } | null = null;
  time = 0;
  /** Temblor de cámara, de 0 a 1 (se apaga solo). */
  shake = 0;
  timeScale = 1;
  /** A dónde mirar y a qué distancia, para encuadrar a los dos. */
  readonly focus = new THREE.Vector3(0, 0.35, 0);
  frameDistance = 3.4;
  /** La cámara sigue la pelea (se apaga para depurar de cerca). */
  followCamera = true;
  /** Tiempos de la presentación de esta pelea. */
  readonly intro: { a: number; b: number; vs: number; go: number };
  private readonly introShown = new Set<IntroStep>();

  private hitstop = 0;
  private slowmo = 0;
  private pendingEnd = false;
  private readonly slots = new Map<string, SlotSource>();
  private slotsDirty = true;
  private readonly listeners = new Set<(e: FightEvent) => void>();
  private readonly rng: Rng;
  private pieceCounter = 0;
  private readonly anchors = [new THREE.Vector3(-START_X, 0.35, 0), new THREE.Vector3(START_X, 0.35, 0)];
  private readonly setup: FightSetup;
  /** Sparring: el muñeco de práctica vuelve a aparecer a este tiempo (0: no hace falta). */
  private respawnAt = 0;

  constructor(setup: FightSetup) {
    this.setup = setup;
    const sparring = setup.sparring;
    this.intro = sparring ? { a: -1, b: -1, vs: -1, go: 0 } : INTRO_TIMES[setup.intro ?? "completa"];
    this.rng = mulberry32(hashSeed("pelea", setup.seed));
    this.fighters = sparring
      ? [
          new Fighter(0, setup.names[0], setup.designs[0], SPARRING_PLAYER, sparring.player, this.rng),
          new Fighter(1, setup.names[1], setup.designs[1], SPARRING_DUMMY, STILL, this.rng),
        ]
      : [
          new Fighter(0, setup.names[0], setup.designs[0], { x: -START_X, z: 0, yaw: Math.PI / 2 }, new UtilityAI(hashSeed(setup.seed, "a")), this.rng),
          new Fighter(1, setup.names[1], setup.designs[1], { x: START_X, z: 0, yaw: -Math.PI / 2 }, new UtilityAI(hashSeed(setup.seed, "b")), this.rng),
        ];
    for (const f of this.fighters) this.hookStrike(f);
    if (sparring) {
      // el muñeco de práctica no se mueve solo: solo cuando le pegan
      this.fighters[1].motor.idleMotion = false;
      this.followCamera = false;
      // el primer golpe sale enseguida
      this.fighters[0].cooldown = 0;
      this.fighters[0].dropFrom(sparring.drop);
    }
    this.rebuildSlots();
    this.updateSlots();
  }

  private hookStrike(f: Fighter) {
    f.onStrike = (move) =>
      this.emit({ type: "strike", attacker: f.index, kind: move.kind, mass: move.mass, at: f.torsoCenter().toArray() as Vec3 });
  }

  /** Sparring: el muñeco de práctica nuevo, en su lugar; lo que quedó del anterior se levanta. */
  private respawnDummy() {
    this.respawnAt = 0;
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      if (this.bodies[i].pieces.some((p) => p.key.startsWith("1:"))) this.bodies.splice(i, 1);
    }
    const dummy = new Fighter(1, this.setup.names[1], this.setup.designs[1], SPARRING_DUMMY, STILL, this.rng);
    this.hookStrike(dummy);
    dummy.motor.idleMotion = false;
    dummy.dropFrom(0.2);
    this.fighters[1] = dummy;
    this.slotsDirty = true;
  }

  /** Sparring: el jugador apunta al muñeco solo si lo tiene adelante y cerca. */
  private aimTarget(player: Fighter, dummy: Fighter) {
    if (dummy.state !== "pelea") return null;
    const to = new THREE.Vector3(dummy.position.x - player.position.x, 0, dummy.position.z - player.position.z);
    const dist = to.length();
    if (dist > SPARRING_AIM_RANGE || dist < 1e-6) return null;
    const heading = player.motor.heading(new THREE.Vector3()).setY(0).normalize();
    return heading.angleTo(to) < SPARRING_AIM_ANGLE ? dummy : null;
  }

  subscribe(fn: (e: FightEvent) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit(e: FightEvent) {
    for (const fn of this.listeners) fn(e);
  }

  health(): [number, number] {
    return [this.fighters[0].health(), this.fighters[1].health()];
  }

  /** Las piezas a dibujar (cambia cuando algo se rompe o se suelta). */
  slotList(): Slot[] {
    if (this.slotsDirty) this.rebuildSlots();
    return [...this.slots.values()];
  }

  slotsIter(): Iterable<Slot> {
    return this.slots.values();
  }

  // ---------- Frame ----------

  step(dtReal: number) {
    const real = Math.min(dtReal, 1 / 20);
    this.shake *= Math.exp(-7 * real);
    // pausa del impacto: todo quieto un instante
    if (this.hitstop > 0) {
      this.hitstop -= real;
      return;
    }
    if (this.slowmo > 0) {
      this.slowmo = Math.max(0, this.slowmo - real);
      this.timeScale = this.slowmo > 0.6 ? 0.25 : 0.25 + 0.75 * (1 - this.slowmo / 0.6);
    } else this.timeScale = 1;
    const dt = real * this.timeScale;
    this.time += dt;

    if (this.phase === "intro") this.advanceIntro();
    if (this.phase === "intro" && this.time > this.intro.go) {
      this.phase = "pelea";
      this.emit({ type: "phase", phase: "pelea" });
    }
    const sparring = !!this.setup.sparring;
    if (sparring && this.respawnAt > 0 && this.time >= this.respawnAt) this.respawnDummy();
    const [a, b] = this.fighters;
    const fighting = this.phase === "pelea";
    const wasDropping = a.dropping;
    a.update(dt, sparring ? this.aimTarget(a, b) : b, fighting);
    b.update(dt, a, fighting);
    if (sparring) {
      // el muñeco de práctica no se mueve de su lugar
      b.position.x = SPARRING_DUMMY.x;
      b.position.z = SPARRING_DUMMY.z;
      // la prueba al entrar: el golpe contra el plato al llegar
      if (wasDropping && !a.dropping) {
        this.emit({ type: "impact", speed: 2 + 4 * this.setup.sparring!.drop, mass: a.anatomy.mass, at: a.torsoCenter().toArray() as Vec3 });
      }
    }
    if (fighting) {
      this.separate();
      this.separateParts();
      this.checkHit(a, b);
      if (!sparring) this.checkHit(b, a);
      for (const f of this.fighters) {
        if (!sparring && f.state === "pelea" && Math.hypot(f.position.x, f.position.z) > RING_OUT) this.ringOut(f);
      }
      if (!sparring && this.phase === "pelea" && this.time > this.intro.go + TIME_LIMIT) {
        const [ha, hb] = this.health();
        this.end(Math.abs(ha - hb) < 0.02 ? null : ha > hb ? 0 : 1, "puntos");
      }
    }
    stepBodies(this.bodies, dt);
    for (const body of this.bodies) {
      if (body.landing > 0.5) {
        this.emit({ type: "impact", speed: body.landing, mass: body.mass, at: body.position.toArray() as Vec3 });
      }
      body.landing = 0;
    }
    this.crumbs.foam.step(dt);
    this.crumbs.miga.step(dt);
    this.updateCamera();
    if (this.slotsDirty) {
      this.rebuildSlots();
      this.emit({ type: "pieces" });
    }
    this.updateSlots();
    if (this.pendingEnd && this.result) {
      this.pendingEnd = false;
      this.emit({ type: "end", winner: this.result.winner, reason: this.result.reason, health: this.health() });
    }
  }

  /** Presentación: avisa cada paso y el muñeco presentado pega un saltito. */
  private advanceIntro() {
    for (const step of ["a", "b", "vs"] as const) {
      const at = this.intro[step];
      if (at < 0 || this.time < at || this.introShown.has(step)) continue;
      this.introShown.add(step);
      if (step === "a") this.fighters[0].presentHop();
      if (step === "b") this.fighters[1].presentHop();
      this.emit({ type: "intro", step });
    }
  }

  /**
   * Los cuerpos no se encastran: las huellas (cápsulas sobre el piso) se
   * separan según la masa. Caminar contra el otro no lo saca del plato: si el
   * empujón lo llevaría afuera del límite, retrocede el que empuja.
   */
  private separate() {
    const [a, b] = this.fighters;
    if (a.state !== "pelea" || b.state !== "pelea") return;
    const fa = a.footprint();
    const fb = b.footprint();
    const ca = new THREE.Vector3();
    const cb = new THREE.Vector3();
    const d = Math.sqrt(closestSegments(fa.a, fa.b, fb.a, fb.b, ca, cb));
    const min = fa.radius + fb.radius;
    if (d >= min) return;
    const n = d > 1e-6 ? cb.sub(ca).divideScalar(d) : this.towards(a, b);
    this.pushApart(n.setY(0).normalize(), min - d);
  }

  /**
   * Separa a los dos `amount` a lo largo de `n` (de a hacia b), repartido por
   * masa. Si eso dejaría a uno más allá del límite del plato, retrocede el otro:
   * caminar contra alguien no lo saca del plato, solo los golpes.
   */
  private pushApart(n: THREE.Vector3, amount: number) {
    const [a, b] = this.fighters;
    const ma = a.anatomy.mass;
    const mb = b.anatomy.mass;
    let ka = (amount * mb) / (ma + mb);
    let kb = amount - ka;
    const outward = (f: Fighter, sign: number, k: number) => {
      const x = f.position.x + n.x * sign * k;
      const z = f.position.z + n.z * sign * k;
      return Math.hypot(x, z) > Math.max(PLATE_LIMIT, Math.hypot(f.position.x, f.position.z));
    };
    // sparring: el muñeco de práctica no se corre, retrocede el jugador
    if (this.setup.sparring || outward(b, 1, kb)) [ka, kb] = [amount, 0];
    else if (outward(a, -1, ka)) [ka, kb] = [0, amount];
    a.position.x -= n.x * ka;
    a.position.z -= n.z * ka;
    b.position.x += n.x * kb;
    b.position.z += n.z * kb;
  }

  /**
   * Piezas que se meten en el otro (un brazo en reposo dentro del cuerpo del
   * rival, dos cabezas): se empujan de a poco. Las que están pegando no cuentan.
   */
  private separateParts() {
    const [a, b] = this.fighters;
    if (a.state !== "pelea" || b.state !== "pelea") return;
    if (Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) > 1.8) return;
    const skipA = new Set(a.active ? a.strikerParts() : []);
    const skipB = new Set(b.active ? b.strikerParts() : []);
    let depth = 0;
    const n = new THREE.Vector3();
    for (const pa of a.design.parts) {
      if (skipA.has(pa.id)) continue;
      const ca = a.worldChain(pa.id);
      const ra = a.chains.get(pa.id)!.radius;
      for (const pb of b.design.parts) {
        if (skipB.has(pb.id)) continue;
        const rb = b.chains.get(pb.id)!.radius;
        const c = chainContact(ca, ra, b.worldChain(pb.id), rb);
        if (!c || ra + rb - c.distance <= depth) continue;
        depth = ra + rb - c.distance;
        n.subVectors(c.pointB, c.pointA).setY(0);
      }
    }
    if (depth < 0.002) return;
    if (n.lengthSq() < 1e-8) n.copy(this.towards(a, b));
    this.pushApart(n.normalize(), depth * 0.5);
  }

  // ---------- Golpes ----------

  /** Barre las piezas que pegan (del frame anterior a este) contra las del rival. */
  private checkHit(att: Fighter, vic: Fighter) {
    if (att.state !== "pelea" || vic.state !== "pelea" || !att.striking()) return;
    const c1 = new THREE.Vector3();
    const c2 = new THREE.Vector3();
    let best: (Contact & { t: number }) | null = null;
    for (const sid of att.strikerParts()) {
      const chain = att.chains.get(sid);
      if (!chain) continue;
      const now = att.worldChain(sid);
      const seg = att.segmentOf.get(sid) ?? "root";
      const prev = transformChain(chain, att.prevWorld.get(seg) ?? att.world.get(seg)!);
      const disp = now.reduce((m, p, i) => Math.max(m, p.distanceTo(prev[i])), 0);
      const steps = THREE.MathUtils.clamp(Math.ceil(disp / (chain.radius * 1.5)), 1, 8);
      const pts = now.map((p) => p.clone());
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        if (best && t > best.t) break;
        pts.forEach((p, i) => p.lerpVectors(prev[i], now[i], t));
        for (const victim of vic.design.parts) {
          const vc = vic.chains.get(victim.id);
          if (!vc) continue;
          const vp = vic.worldChain(victim.id);
          const reach = chain.radius + vc.radius;
          for (let i = 0; i < pts.length - 1; i++) {
            for (let j = 0; j < vp.length - 1; j++) {
              const d2 = closestSegments(pts[i], pts[i + 1], vp[j], vp[j + 1], c1, c2);
              if (d2 >= reach * reach) continue;
              const d = Math.sqrt(d2);
              const depth = reach - d;
              if (best && (t > best.t || (t === best.t && depth <= best.depth))) continue;
              const normal = d > 1e-5 ? c2.clone().sub(c1).divideScalar(d) : this.towards(att, vic);
              best = {
                striker: sid,
                victim: victim.id,
                point: c1.clone().addScaledVector(normal, chain.radius),
                normal,
                depth,
                t,
              };
            }
          }
        }
      }
    }
    if (best) this.resolveHit(att, vic, best);
  }

  private towards(from: Fighter, to: Fighter) {
    const d = new THREE.Vector3(to.position.x - from.position.x, 0, to.position.z - from.position.z);
    return d.lengthSq() > 1e-9 ? d.normalize() : new THREE.Vector3(1, 0, 0);
  }

  private resolveHit(att: Fighter, vic: Fighter, hit: Contact) {
    const move = att.active!.move;
    att.impact();
    const vel = att.velocityAt(hit.striker, hit.point, new THREE.Vector3());
    const speed = vel.length();
    // los golpes de refilón valen menos; un mínimo para que todo golpe empuje algo
    const closing = Math.max(vel.dot(hit.normal), speed * 0.35, 0.4);
    const J = move.mass * closing;
    const damage = J * DAMAGE * (0.85 + 0.3 * this.rng());
    const dir = new THREE.Vector3(hit.normal.x, 0, hit.normal.z);
    if (dir.lengthSq() < 0.04) dir.copy(this.towards(att, vic));
    dir.normalize();

    // la pieza golpeada
    let broke = false;
    let crumbled = false;
    const vPart = vic.part(hit.victim);
    if (vPart?.kind === "chizito") crumbled = this.bite(vic, vPart, hit.point, damage, dir);
    else if (vPart?.kind === "palito") broke = this.strain(vic, vPart, hit.point, J, dir);
    // la que pega también sufre un poco (en el sparring no: es tu muñeco del constructor)
    const sparring = !!this.setup.sparring;
    const sPart = att.state === "pelea" && !sparring ? att.part(hit.striker) : undefined;
    const back = dir.clone().negate();
    if (sPart?.kind === "chizito") this.bite(att, sPart, hit.point, damage * 0.25, back);
    else if (sPart?.kind === "palito") this.strain(att, sPart, hit.point, J * 0.3, back);

    // reacción: empujón y ladeo según masa y estabilidad (el muñeco de práctica no se mueve)
    if (vic.state === "pelea" && sparring) vic.hitsTaken++;
    else if (vic.state === "pelea") {
      const stab = vic.anatomy.raw.stability;
      const mass = Math.max(vic.anatomy.mass, 0.5);
      const dv = dir.clone().multiplyScalar(Math.min(((J / mass) * KNOCKBACK) / (0.7 + 2 * stab), 2.2));
      const tilt = Math.min(((J / mass) * 1.6) / (0.6 + 3 * stab), 3.5);
      vic.motor.impulse(dv, new THREE.Vector3().crossVectors(UP, dir).multiplyScalar(tilt));
      vic.stun = 0.25 + 0.15 * Math.min(damage, 2);
      vic.hitsTaken++;
      if (damage > 1.2 && vic.active?.phase === "carga") vic.interrupt();
    }
    if (att.state === "pelea") att.motor.push.addScaledVector(dir, -0.15);

    const strength = Math.min(damage / 2, 1);
    this.hitstop = 0.05 + 0.05 * strength;
    this.shake = Math.min(1, this.shake + 0.3 + 0.35 * strength);
    this.emit({
      type: "hit",
      attacker: att.index,
      kind: move.kind,
      damage,
      broke,
      crumbled,
      material: vPart?.kind === "chizito" ? "espuma" : "palito",
      at: hit.point.toArray() as Vec3,
      health: this.health(),
    });
    this.checkKO(vic, dir);
    if (!sparring) this.checkKO(att, back);
  }

  /** Le saca espuma a un chizito: mordida, migas y, si se queda sin nada, se desmigaja. */
  private bite(f: Fighter, part: ChizitoPart, pointWorld: THREE.Vector3, rawDamage: number, dir: THREE.Vector3) {
    if (f.state !== "pelea") return false;
    const damage = Math.min(rawDamage, MAX_SHARE * (f.maxHp.get(part.id) ?? rawDamage));
    const hp = (f.hp.get(part.id) ?? 0) - damage;
    f.hp.set(part.id, hp);
    const toWorld = f.matrixOf(part.id).clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(...part.position), new THREE.Quaternion(...part.quaternion), ONE));
    const local = pointWorld.clone().applyMatrix4(toWorld.clone().invert());
    const { radius: r, halfLength: h } = CHIZITO_TYPES[part.type].shape;
    // el punto sobre la superficie de la cápsula
    const axisY = THREE.MathUtils.clamp(local.y, -h, h);
    const out = new THREE.Vector3(local.x, local.y - axisY, local.z);
    if (out.lengthSq() < 1e-10) out.set(1, 0, 0);
    const surface = new THREE.Vector3(0, axisY, 0).addScaledVector(out.normalize(), r);
    const at = surface.clone().applyMatrix4(toWorld);
    this.spawnCrumbs(this.crumbs.foam, at, dir, Math.min(Math.round(5 + 9 * damage), 36), 0.8 + 0.4 * damage);

    if (hp <= 0) {
      this.crumble(f, part, dir);
      return true;
    }
    const bites: Bite[] = [...(part.bites ?? [])];
    // la malla tiene una arista cada ~1.2 mm: las mordidas más chicas no se leerían
    const radius = THREE.MathUtils.clamp(0.02 + 0.012 * damage, 0.02, 0.7 * r);
    const depth = THREE.MathUtils.clamp(0.3 * radius + 0.003 * damage, 0.004, 0.45 * r);
    const center = surface.toArray() as Vec3;
    if (bites.length >= MAX_BITES) {
      // agranda la mordida más cercana
      let k = 0;
      bites.forEach((b, i) => {
        if (surface.distanceTo(new THREE.Vector3(...b.center)) < surface.distanceTo(new THREE.Vector3(...bites[k].center))) k = i;
      });
      bites[k] = { ...bites[k], radius: Math.min(bites[k].radius * 1.15, 0.8 * r), depth: Math.min(bites[k].depth * 1.1, 0.5 * r) };
    } else bites.push({ center, radius, depth });
    f.replacePart({ ...part, bites });
    this.slotsDirty = true;
    return false;
  }

  /** El chizito se deshace en migas; lo que colgaba de él se cae. */
  private crumble(f: Fighter, part: ChizitoPart, dir: THREE.Vector3) {
    const cap = chizitoCapsule(part);
    const m = f.matrixOf(part.id);
    const a = cap.a.clone().applyMatrix4(m);
    const b = cap.b.clone().applyMatrix4(m);
    for (let i = 0; i < 50; i++) {
      const p = a.clone().lerp(b, this.rng()).add(this.randomInBall(cap.radius * 0.9));
      const v = p.clone().sub(a.clone().lerp(b, 0.5)).normalize().multiplyScalar(0.6 + 0.9 * this.rng()).addScaledVector(dir, 0.6);
      v.y += 0.6 + 0.8 * this.rng();
      this.crumbs.foam.spawn(p, v, 0.6 + 0.9 * this.rng(), this.rng);
    }
    const { groups, torsoAlive } = f.setDesign({ ...f.design, parts: f.design.parts.filter((p) => p.id !== part.id) });
    this.slotsDirty = true;
    if (!torsoAlive) this.ko(f, dir);
    else this.spawnGroups(f, groups, dir, 1);
  }

  /**
   * Junta esfuerzo en un palito: impulso × distancia a donde está clavado. Si
   * pasa su resistencia, se parte entre la salida del chizito y el golpe (el
   * quebrado, por la bisagra).
   */
  private strain(f: Fighter, part: PalitoPart, pointWorld: THREE.Vector3, J: number, dir: THREE.Vector3) {
    if (f.state !== "pelea") return false;
    const shape = PALITO_TYPES[part.type].shape;
    const designPoint = pointWorld.clone().applyMatrix4(f.matrixOf(part.id).clone().invert());
    const { index, params, points } = nearestAxisParam(part, designPoint);
    const capsules = f.design.parts.filter((p): p is ChizitoPart => p.kind === "chizito").map(chizitoCapsule);
    const inside = points.map((p) => capsules.some((c) => insideCapsule(p, c)));
    let anchor = -1;
    for (let i = 0; i < points.length; i++) if (inside[i] && (anchor < 0 || Math.abs(i - index) < Math.abs(anchor - index))) anchor = i;
    if (anchor < 0) return false;
    const arm = Math.abs(params[index] - params[anchor]) * shape.length;
    const stress = (f.stress.get(part.id) ?? 0) + J * Math.max(arm, 0.03);
    f.stress.set(part.id, stress);
    if (J > 0.8) this.spawnCrumbs(this.crumbs.miga, pointWorld, dir, 2 + Math.floor(3 * this.rng()), 0.6);
    if (stress < PALITO_STRENGTH * shape.radius ** 3) return false;

    // dónde se parte
    const [s0, s1] = palitoSpan(part);
    const minLen = Math.max(0.12, 0.06 / shape.length);
    let cut: number;
    if (shape.hinge !== undefined && shape.hinge > s0 + minLen && shape.hinge < s1 - minLen) cut = shape.hinge;
    else {
      const step = index > anchor ? 1 : -1;
      let exit = anchor;
      while (exit !== index && inside[exit]) exit += step;
      const k = Math.round(exit + (index - exit) * (0.3 + 0.4 * this.rng()));
      cut = params[THREE.MathUtils.clamp(k, 0, params.length - 1)];
    }
    if (s1 - s0 < 2 * minLen) return false;
    if (cut - s0 < minLen || s1 - cut < minLen) {
      const want = THREE.MathUtils.clamp(cut, s0 + minLen, s1 - minLen);
      cut = params.reduce((best, s) => (Math.abs(s - want) < Math.abs(best - want) ? s : best), params[0]);
      if (cut - s0 < minLen * 0.8 || s1 - cut < minLen * 0.8) return false;
    }
    const anchoredLow = anchor < index;
    const kept: PalitoPart = { ...part, span: anchoredLow ? [s0, cut] : [cut, s1] };
    const fallen: PalitoPart = { ...part, id: `${part.id}~${++this.pieceCounter}`, span: anchoredLow ? [cut, s1] : [s0, cut] };
    f.stress.set(part.id, 0);

    // astillas donde se partió
    const cutPoint = points[params.indexOf(cut)] ?? designPoint;
    const cutWorld = cutPoint.clone().applyMatrix4(f.matrixOf(part.id));
    this.spawnCrumbs(this.crumbs.miga, cutWorld, dir, 10, 0.9);

    const next = { ...f.design, parts: [...f.design.parts.map((p) => (p.id === part.id ? kept : p)), fallen] };
    const { groups, torsoAlive } = f.setDesign(next, new Map([[fallen.id, part.id]]));
    this.slotsDirty = true;
    if (!torsoAlive) this.ko(f, dir);
    else this.spawnGroups(f, groups, dir, J);
    return true;
  }

  // ---------- Pedazos sueltos ----------

  private spawnGroups(f: Fighter, groups: LooseGroup[], dir: THREE.Vector3, J: number, spread = 0.3) {
    const fresh: RigidBody[] = [];
    for (const group of groups) {
      if (!group.length) continue;
      const body = new RigidBody(group.map(({ part, world }) => ({ key: `${f.index}:${part.id}`, part, world })));
      const v = group.reduce((s, g) => s.add(g.velocity), new THREE.Vector3()).divideScalar(group.length);
      // la velocidad que traía, más el golpe
      body.velocity
        .copy(v)
        .addScaledVector(dir, Math.min((J / body.mass) * 0.35, 1.8))
        .add(this.randomInBall(spread));
      body.velocity.y += 0.3 + 0.5 * this.rng();
      body.angular.set(this.rng() - 0.5, this.rng() - 0.5, this.rng() - 0.5).multiplyScalar(10);
      this.bodies.push(body);
      fresh.push(body);
    }
    markInitialOverlaps(fresh, this.bodies);
    this.slotsDirty = true;
  }

  private spawnCrumbs(field: CrumbField, at: THREE.Vector3, dir: THREE.Vector3, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      const v = dir
        .clone()
        .multiplyScalar(speed * (0.4 + 0.8 * this.rng()))
        .add(this.randomInBall(0.6 * speed));
      v.y += 0.4 + 0.9 * this.rng();
      field.spawn(at.clone().add(this.randomInBall(0.01)), v, 0.5 + 0.9 * this.rng(), this.rng);
    }
  }

  private randomInBall(r: number) {
    const v = new THREE.Vector3();
    do v.set(this.rng() * 2 - 1, this.rng() * 2 - 1, this.rng() * 2 - 1);
    while (v.lengthSq() > 1);
    return v.multiplyScalar(r);
  }

  // ---------- Fin ----------

  private checkKO(f: Fighter, dir: THREE.Vector3) {
    if (f.state !== "pelea") return;
    if (!f.standing() || f.health() <= KO_HEALTH) this.ko(f, dir);
  }

  /** KO: se desarma sobre el plato, en cámara lenta. */
  private ko(f: Fighter, dir: THREE.Vector3) {
    if (f.state !== "pelea") return;
    if (this.setup.sparring) {
      // el muñeco de práctica se desarma y al rato vuelve; la sesión sigue
      if (f.index !== 1) return;
      this.spawnGroups(f, f.disassemble(), dir, 3, 0.7);
      this.slowmo = 0.8;
      this.shake = 1;
      this.respawnAt = this.time + RESPAWN;
      return;
    }
    this.spawnGroups(f, f.disassemble(), dir, 3, 0.7);
    this.slowmo = 1.6;
    this.shake = 1;
    this.end(f.index === 0 ? 1 : 0, "ko");
  }

  /** Fuera del plato: sale entero, dando vueltas. */
  private ringOut(f: Fighter) {
    const out = new THREE.Vector3(f.position.x, 0, f.position.z).normalize();
    const push = f.motor.push.clone();
    const body = new RigidBody(f.wholeBody().map(({ part, world }) => ({ key: `${f.index}:${part.id}`, part, world })));
    body.velocity.copy(push).addScaledVector(out, 1.3);
    body.velocity.y = 1;
    body.angular.crossVectors(UP, out).multiplyScalar(5);
    this.bodies.push(body);
    markInitialOverlaps([body], this.bodies);
    this.slotsDirty = true;
    this.slowmo = 1.4;
    this.end(f.index === 0 ? 1 : 0, "afuera");
  }

  private end(winner: 0 | 1 | null, reason: EndReason) {
    if (this.phase === "fin") return;
    this.phase = "fin";
    this.result = { winner, reason };
    if (winner !== null) this.fighters[winner].celebrating = true;
    // se avisa al final del frame: después del golpe que lo causó
    this.pendingEnd = true;
  }

  // ---------- Cámara y dibujo ----------

  private updateCamera() {
    this.fighters.forEach((f, i) => {
      if (f.state === "pelea") f.torsoCenter(this.anchors[i]);
      else {
        // lo que quedó de él
        const prefix = `${i}:`;
        const mine = this.bodies.filter((b) => b.pieces.some((p) => p.key.startsWith(prefix)));
        if (mine.length) {
          this.anchors[i].set(0, 0, 0);
          for (const b of mine) this.anchors[i].add(b.position);
          this.anchors[i].divideScalar(mine.length);
        }
      }
    });
    const [a, b] = this.anchors;
    this.focus.copy(a).add(b).multiplyScalar(0.5);
    // un poco por encima de la mitad del más alto: los muñecos quedan entre la vida (arriba) y los botones (abajo)
    const tallest = Math.max(...this.fighters.map((f) => (f.state === "pelea" ? f.anatomy.height : 0)), 0.3);
    this.focus.y = THREE.MathUtils.clamp(0.6 * tallest, 0.2, 0.8);
    const separation = Math.hypot(a.x - b.x, a.z - b.z);
    this.frameDistance =
      THREE.MathUtils.clamp(3 + 1.5 * separation + 1.2 * tallest, 3.6, 6.5) * (this.slowmo > 0 ? 0.85 : 1);
  }

  private rebuildSlots() {
    const next = new Map<string, SlotSource>();
    const take = (key: string, part: Part) => {
      const slot = this.slots.get(key) ?? { key, part, matrix: new THREE.Matrix4(), hinge: undefined, fighter: null, body: null, local: null };
      slot.part = part;
      next.set(key, slot);
      return slot;
    };
    for (const f of this.fighters) {
      if (f.state !== "pelea") continue;
      for (const part of f.design.parts) {
        const slot = take(`${f.index}:${part.id}`, part);
        slot.fighter = f;
        slot.body = null;
        slot.local = null;
      }
    }
    for (const body of this.bodies) {
      for (const piece of body.pieces) {
        const slot = take(piece.key, piece.part);
        slot.fighter = null;
        slot.body = body;
        slot.local = piece.local;
      }
    }
    this.slots.clear();
    for (const [key, slot] of next) this.slots.set(key, slot);
    this.slotsDirty = false;
  }

  private updateSlots() {
    for (const slot of this.slots.values()) {
      const { part } = slot;
      const hinged = part.kind === "palito" && part.hinge !== undefined;
      if (slot.fighter) {
        slot.matrix.copy(slot.fighter.matrixOf(part.id));
        slot.hinge = hinged ? (slot.fighter.hingeAngle(part.id) ?? (part as PalitoPart).hinge) : undefined;
      } else if (slot.body && slot.local) {
        slot.matrix.multiplyMatrices(slot.body.matrix, slot.local);
        slot.hinge = hinged ? (part as PalitoPart).hinge : undefined;
      }
    }
  }
}
