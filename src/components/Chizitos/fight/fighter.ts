import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import { analyze, type Anatomy } from "../model/anatomy";
import type { DollDesign, Part } from "../model/design";
import type { Rng } from "../model/rng";
import { chizitoCapsule, chizitoVolume, palitoLength, type Capsule } from "../model/shapes";
import { buildRig, type Rig } from "../rig/buildRig";
import { DollMotor, type MotorInput, type MotorStart } from "../rig/motor";
import { partChain, transformChain, type Chain } from "./colliders";
import { cockedDirection, followDirection, movePhase, planMoves, type Move, type MovePhase } from "./moves";

/**
 * Un muñeco en la pelea (sin React): su diseño (que se rompe), la anatomía y
 * el rig que salen de él, el motor de la marcha, los golpes que está tirando y
 * la vida de cada pieza.
 *
 * Quién decide qué hacer es un `FighterController`: la IA en la pelea, el
 * jugador en el modo libre (`PlayerController`). En el modo libre no hay rival:
 * los golpes apuntan al frente.
 *
 * Cuando algo se parte o se desmigaja, el diseño cambia y se vuelve a correr
 * `analyze()`: el muñeco renguea, salta en una pata o pierde el ataque solo.
 */

export interface FighterIntent extends MotorInput {
  /** Golpe a tirar (índice en `fighter.moves`), o null. */
  attack: number | null;
}

export interface FighterController {
  /** `foe` es null en el modo libre (no hay rival). */
  decide(self: Fighter, foe: Fighter | null, dt: number): FighterIntent;
}

export type FighterState = "pelea" | "ko" | "afuera";

export interface ActiveMove {
  move: Move;
  t: number;
  phase: MovePhase;
  u: number;
  hit: boolean;
  lunged: boolean;
  /** Direcciones del golpe en el marco del cuerpo. */
  cocked: THREE.Vector3;
  aim: THREE.Vector3;
  follow: THREE.Vector3;
  /** Hacia dónde apunta el miembro ahora (para frenarlo donde pegó). */
  current: THREE.Vector3;
  /** Inclinación al pegar: más si el blanco está bajo. */
  lean: number;
  /** Inclinación que tenía cuando conectó (null: no conectó). */
  leanAtHit: number | null;
  /** Brazo en cadena: giro del hombro en el cuadro anterior y su velocidad angular (para el latigazo). */
  prevJoint: THREE.Quaternion | null;
  prevOmega: THREE.Vector3;
}

/** Piezas que se sueltan juntas (un brazo con su maza), con su pose y su velocidad en el mundo. */
export type LooseGroup = { part: Part; world: THREE.Matrix4; velocity: THREE.Vector3 }[];

const IDLE: FighterIntent = { forward: 0, turn: 0, attack: null };
const ONE = new THREE.Vector3(1, 1, 1);
const tmpM = new THREE.Matrix4();
const tmpM2 = new THREE.Matrix4();
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const IDENTITY = new THREE.Quaternion();
/** Gravedad de lo que queda colgando cuando el cuerpo pierde altura (u/s²). */
const DROP_GRAVITY = 40;
/**
 * Cuánto sienten los tramos de un brazo en cadena que el hombro acelera o
 * frena (1: nada los sostiene). Cada tramo más afuera, un poco menos: el
 * resorte de su padre ya lo atrasa.
 */
const WHIP = 0.6;
const tmpQ3 = new THREE.Quaternion();
const tmpV3 = new THREE.Vector3();

/** Que `d` (unitario) no apunte más de `maxDown` rad por debajo del horizonte. */
function limitDown(d: THREE.Vector3, maxDownRaw: number) {
  // con el pivote muy bajo pide apuntar para arriba, pero nunca casi vertical
  const maxDown = Math.max(maxDownRaw, -1.2);
  if (-d.y <= Math.sin(maxDown)) return d;
  const y = -Math.sin(maxDown);
  const horizontal = Math.hypot(d.x, d.z);
  if (horizontal < 1e-4) return d.set(0, y, Math.cos(maxDown));
  const k = Math.cos(maxDown) / horizontal;
  return d.set(d.x * k, y, d.z * k);
}

/** Vector de rotación (eje × ángulo) de un cuaternión, por el camino corto. */
function rotationVector(q: THREE.Quaternion, out: THREE.Vector3) {
  const w = Math.min(Math.abs(q.w), 1);
  const s = Math.sqrt(1 - w * w);
  if (s < 1e-6) return out.set(0, 0, 0);
  const angle = 2 * Math.acos(w) * (q.w < 0 ? -1 : 1);
  return out.set(q.x, q.y, q.z).multiplyScalar(angle / s);
}

const smooth = (u: number) => u * u * (3 - 2 * u);
const easeOut = (u: number) => 1 - (1 - u) * (1 - u);

export class Fighter {
  readonly index: 0 | 1;
  readonly name: string;
  controller: FighterController;
  state: FighterState = "pelea";
  design!: DollDesign;
  anatomy!: Anatomy;
  rig!: Rig;
  motor!: DollMotor;
  moves: Move[] = [];
  /** El chizito del cuerpo: si se desmigaja, KO. */
  readonly torsoId: string;
  /** Espuma que le queda a cada chizito (cm³). */
  readonly hp = new Map<string, number>();
  readonly maxHp = new Map<string, number>();
  /** Esfuerzo acumulado de cada palito (se parte al pasar su resistencia). */
  readonly stress = new Map<string, number>();
  /** Segmento del rig de cada pieza. */
  segmentOf = new Map<string, string>();
  /** Del espacio del diseño al mundo, por segmento (este frame y el anterior). */
  readonly world = new Map<string, THREE.Matrix4>();
  readonly prevWorld = new Map<string, THREE.Matrix4>();
  /** Colisionador de cada pieza (diseño). */
  chains = new Map<string, Chain>();
  active: ActiveMove | null = null;
  cooldown = 0.8;
  /** Tiempo aturdido después de recibir un golpe (no ataca). */
  stun = 0;
  /** Radio del cuerpo sobre el piso (para no encimarse con el otro). */
  bodyRadius = 0.1;
  celebrating = false;
  lastDt = 1 / 60;
  /** Golpes recibidos (para la IA). */
  hitsTaken = 0;
  /** Avisa cuando un golpe sale (termina la carga): el sonido del zumbido. */
  onStrike: ((move: Move) => void) | null = null;

  private readonly rng: Rng;
  private readonly initialFoam: number;
  private readonly initialStick: number;
  private torsoCapsule: Capsule | null = null;
  private extraY = 0;
  private extraYVel = 0;
  private settling = false;
  private readonly hingeOverride = new Map<string, number>();
  private readonly chainCache = new Map<string, THREE.Vector3[]>();
  private cacheFrame = -1;
  private frame = 0;
  private celebrateT = 0;
  /** Saltito de la presentación (tiempo desde que empezó; 0: no está saltando). */
  private presentT = 0;

  /** Arranca `height` más arriba y cae con gravedad (la prueba al entrar al modo libre). */
  dropFrom(height: number) {
    this.extraY = Math.max(0, height);
    this.extraYVel = 0;
  }

  /** Está cayendo (después de `dropFrom` o de perder una pata). */
  get dropping() {
    return this.extraY > 0;
  }

  constructor(index: 0 | 1, name: string, design: DollDesign, start: MotorStart, controller: FighterController, rng: Rng) {
    this.index = index;
    this.name = name;
    this.controller = controller;
    this.rng = rng;
    // lo que no está clavado al muñeco no pelea
    const first = analyze(design);
    const loose = new Set(first.loose);
    this.design = { ...design, parts: design.parts.filter((p) => !loose.has(p.id)) };
    this.torsoId = first.torso ?? "";
    let foam = 0;
    let stick = 0;
    for (const p of this.design.parts) {
      if (p.kind === "chizito") {
        const v = chizitoVolume(p) * 1000;
        this.hp.set(p.id, v);
        this.maxHp.set(p.id, v);
        foam += v;
      } else {
        this.stress.set(p.id, 0);
        stick += palitoLength(p);
      }
    }
    this.initialFoam = Math.max(foam, 1e-6);
    this.initialStick = stick;
    this.rebuild(start);
  }

  // ---------- Estado ----------

  part(id: string): Part | undefined {
    return this.design.parts.find((p) => p.id === id);
  }

  /** Vida de 0 a 1: la espuma que queda pesa más que los palitos que quedan. */
  health() {
    if (this.state !== "pelea") return 0;
    let foam = 0;
    let stick = 0;
    for (const p of this.design.parts) {
      if (p.kind === "chizito") foam += Math.max(this.hp.get(p.id) ?? 0, 0);
      else stick += palitoLength(p);
    }
    const f = foam / this.initialFoam;
    if (this.initialStick <= 0) return THREE.MathUtils.clamp(f, 0, 1);
    return THREE.MathUtils.clamp(0.8 * f + 0.2 * (stick / this.initialStick), 0, 1);
  }

  /** Sigue en pie y con el cuerpo entero. */
  standing() {
    return this.state === "pelea" && this.anatomy.torso === this.torsoId && this.anatomy.balance !== "se cae";
  }

  /** Centro del cuerpo sobre el piso (mundo). */
  get position() {
    return this.motor.position;
  }

  /** Ángulo hacia donde mira. */
  get yaw() {
    return this.motor.yaw;
  }

  striking() {
    const a = this.active;
    return a !== null && !a.hit && (a.phase === "golpe" || (a.phase === "seguimiento" && a.u < 0.5));
  }

  /** Piezas que pegan en el golpe actual. */
  strikerParts(): string[] {
    if (!this.active) return [];
    return this.active.move.strikers.flatMap((id) => this.rig.segments.get(id)?.parts.map((p) => p.id) ?? []);
  }

  /** Ángulo de la bisagra de un palito quebrado (o undefined: el del diseño). */
  hingeAngle(partId: string) {
    return this.hingeOverride.get(partId) ?? this.motor.hinges.get(partId);
  }

  matrixOf(partId: string) {
    return this.world.get(this.segmentOf.get(partId) ?? "root")!;
  }

  /** Colisionador de una pieza en el mundo (este frame). */
  worldChain(partId: string): THREE.Vector3[] {
    if (this.cacheFrame !== this.frame) {
      this.chainCache.clear();
      this.cacheFrame = this.frame;
    }
    let out = this.chainCache.get(partId);
    if (!out) {
      out = transformChain(this.chains.get(partId)!, this.matrixOf(partId));
      this.chainCache.set(partId, out);
    }
    return out;
  }

  /** Velocidad (mundo) del punto `p` que se mueve con la pieza `partId`. */
  velocityAt(partId: string, p: THREE.Vector3, out: THREE.Vector3) {
    const seg = this.segmentOf.get(partId) ?? "root";
    const now = this.world.get(seg)!;
    const prev = this.prevWorld.get(seg) ?? now;
    const local = tmpV.copy(p).applyMatrix4(tmpM.copy(now).invert());
    const before = local.applyMatrix4(prev);
    return out.copy(p).sub(before).divideScalar(Math.max(this.lastDt, 1e-4));
  }

  /** Punto del cuerpo del rival al que apuntar desde `from`: el lado más cercano del chizito del cuerpo. */
  targetPoint(from: THREE.Vector3): THREE.Vector3 {
    const cap = this.torsoCapsule;
    const m = this.world.get(this.segmentOf.get(this.torsoId) ?? "root");
    if (!cap || !m) return new THREE.Vector3(this.position.x, 0.4, this.position.z);
    const a = cap.a.clone().applyMatrix4(m);
    const b = cap.b.clone().applyMatrix4(m);
    const ab = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(from.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
    const c = a.addScaledVector(ab, t);
    const toward = from.clone().sub(c);
    if (toward.lengthSq() > 1e-9) c.addScaledVector(toward.normalize(), cap.radius * 0.6);
    return c;
  }

  /**
   * Huella del cuerpo sobre el piso: el eje del chizito del cuerpo proyectado
   * (dos puntos con y = 0) y su radio. Un gusano largo no es un círculo.
   */
  footprint(): { a: THREE.Vector3; b: THREE.Vector3; radius: number } {
    const cap = this.torsoCapsule;
    const m = this.world.get(this.segmentOf.get(this.torsoId) ?? "root");
    if (!cap || !m) {
      const p = new THREE.Vector3(this.position.x, 0, this.position.z);
      return { a: p, b: p.clone(), radius: this.bodyRadius };
    }
    const a = cap.a.clone().applyMatrix4(m).setY(0);
    const b = cap.b.clone().applyMatrix4(m).setY(0);
    return { a, b, radius: cap.radius };
  }

  /**
   * Distancia horizontal de `p` a la pieza más cercana del muñeco (0 si está
   * adentro): un brazo estirado también se puede golpear.
   */
  gapFrom(p: THREE.Vector3) {
    let best = Infinity;
    const q = new THREE.Vector3(p.x, 0, p.z);
    const a = new THREE.Vector3();
    const ab = new THREE.Vector3();
    for (const part of this.design.parts) {
      const chain = this.worldChain(part.id);
      const radius = this.chains.get(part.id)!.radius;
      for (let i = 0; i < chain.length - 1; i++) {
        a.copy(chain[i]).setY(0);
        ab.copy(chain[i + 1]).setY(0).sub(a);
        const t = THREE.MathUtils.clamp(tmpV.copy(q).sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
        best = Math.min(best, q.distanceTo(a.addScaledVector(ab, t)) - radius);
      }
    }
    return Math.max(0, best);
  }

  /** Centro del chizito del cuerpo en el mundo. */
  torsoCenter(out = new THREE.Vector3()) {
    const cap = this.torsoCapsule;
    const m = this.world.get(this.segmentOf.get(this.torsoId) ?? "root");
    if (!cap || !m) return out.set(this.position.x, 0.4, this.position.z);
    return out.copy(cap.a).add(cap.b).multiplyScalar(0.5).applyMatrix4(m);
  }

  // ---------- Rig ----------

  /**
   * Arma (o rearma) anatomía, rig, motor y golpes desde el diseño actual. Al
   * rearmar, el cuerpo queda exactamente donde estaba: el centro de masa nuevo
   * se compensa en la posición del motor.
   */
  private rebuild(start?: MotorStart) {
    const old = this.motor as DollMotor | undefined;
    this.anatomy = analyze(this.design);
    this.rig = buildRig(this.design, this.anatomy);
    let s = start;
    if (old && !start) {
      const delta = this.rig.center.clone().sub(old.rig.center).applyQuaternion(old.quaternion);
      s = { x: old.position.x + delta.x, z: old.position.z + delta.z, yaw: old.yaw, bodyY: old.bodyY + delta.y };
    }
    this.motor = new DollMotor(this.rig, null, s);
    if (old) {
      this.motor.inheritMotion(old);
      this.settling = true;
    }
    this.moves = planMoves(this.rig, this.design);

    this.segmentOf = new Map();
    for (const [id, seg] of this.rig.segments) for (const p of seg.parts) this.segmentOf.set(p.id, id);
    this.chains = new Map(this.design.parts.map((p) => [p.id, partChain(p)]));
    const torso = this.part(this.torsoId);
    this.torsoCapsule = torso?.kind === "chizito" ? chizitoCapsule(torso) : null;
    if (this.torsoCapsule) {
      const c = this.rig.center;
      const ext = (p: THREE.Vector3) => Math.hypot(p.x - c.x, p.z - c.z);
      this.bodyRadius = Math.max(ext(this.torsoCapsule.a), ext(this.torsoCapsule.b)) + this.torsoCapsule.radius;
    }

    // el golpe que estaba tirando sigue si el miembro sigue ahí
    if (this.active) {
      const same = this.moves.find((m) => m.kind === this.active!.move.kind && m.segment === this.active!.move.segment);
      if (same) {
        this.active.move = same;
        if (same.leg !== null && this.motor.heldLeg === null) this.motor.heldLeg = same.leg;
      } else {
        this.active = null;
        this.motor.heldLeg = null;
        this.hingeOverride.clear();
        Object.assign(this.motor.action, { spin: 0, airborne: false, lift: 0 });
      }
    }

    for (const id of [...this.world.keys()]) {
      if (!this.rig.segments.has(id)) {
        this.world.delete(id);
        this.prevWorld.delete(id);
      }
    }
    this.computeWorld();
    for (const [id, m] of this.world) if (!this.prevWorld.has(id)) this.prevWorld.set(id, m.clone());
    this.frame++;
  }

  private computeWorld() {
    const m = this.motor;
    const c = this.rig.center;
    const get = (id: string) => {
      let w = this.world.get(id);
      if (!w) this.world.set(id, (w = new THREE.Matrix4()));
      return w;
    };
    get("root")
      .compose(tmpV.set(m.position.x, m.bodyY + this.extraY + PLATE_FLOOR_Y, m.position.z), m.quaternion, ONE)
      .multiply(tmpM.makeTranslation(-c.x, -c.y, -c.z));
    for (const id of this.rig.order) {
      if (id === "root") continue;
      const seg = this.rig.segments.get(id)!;
      const p = seg.pivot;
      get(id)
        .copy(this.world.get(seg.parent!)!)
        .multiply(tmpM.makeTranslation(p.x, p.y, p.z))
        .multiply(tmpM2.makeRotationFromQuaternion(m.joints.get(id)!))
        .multiply(tmpM.makeTranslation(-p.x, -p.y, -p.z));
    }
  }

  /**
   * Cambia el diseño (algo se partió o se desmigajó) y devuelve lo que quedó
   * suelto, agrupado en piezas que siguen unidas, con su pose de antes.
   * `inherit` dice de qué pieza vieja sale cada pieza nueva (el pedazo de un palito).
   * Si se fue el cuerpo, no rearma: queda para el KO.
   */
  setDesign(next: DollDesign, inherit = new Map<string, string>()): { groups: LooseGroup[]; torsoAlive: boolean } {
    for (const p of next.parts) {
      if (!this.segmentOf.has(p.id)) this.segmentOf.set(p.id, this.segmentOf.get(inherit.get(p.id) ?? "") ?? "root");
      if (p.kind === "palito" && !this.stress.has(p.id)) this.stress.set(p.id, 0);
    }
    const piece = (part: Part) => ({
      part,
      world: this.matrixOf(part.id).clone(),
      velocity: this.velocityAt(part.id, this.pieceCenter(part), new THREE.Vector3()),
    });
    const torsoAlive = next.parts.some((p) => p.id === this.torsoId);
    if (!torsoAlive) {
      this.design = next;
      return { groups: [], torsoAlive };
    }
    const a = analyze(next);
    const loose = new Set(a.loose);
    // piezas sueltas que siguen unidas entre sí
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) return x;
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    for (const id of loose) parent.set(id, id);
    for (const [palito, touched] of Object.entries(a.attachments)) {
      if (!loose.has(palito)) continue;
      for (const c of touched) if (loose.has(c)) parent.set(find(c), find(palito));
    }
    const byRoot = new Map<string, LooseGroup>();
    for (const p of next.parts) {
      if (!loose.has(p.id)) continue;
      const r = find(p.id);
      if (!byRoot.has(r)) byRoot.set(r, []);
      byRoot.get(r)!.push(piece(p));
    }
    this.design = { ...next, parts: next.parts.filter((p) => !loose.has(p.id)) };
    for (const id of loose) {
      this.hp.delete(id);
      this.stress.delete(id);
    }
    this.rebuild();
    return { groups: [...byRoot.values()], torsoAlive };
  }

  /** KO: cada pieza por su lado. */
  disassemble(): LooseGroup[] {
    const groups = this.design.parts.map((part) => [this.loosePiece(part)]);
    this.state = "ko";
    this.active = null;
    return groups;
  }

  /** Sale del plato: todo el muñeco junto. */
  wholeBody(): LooseGroup {
    const group = this.design.parts.map((part) => this.loosePiece(part));
    this.state = "afuera";
    this.active = null;
    return group;
  }

  private loosePiece(part: Part) {
    return {
      part,
      world: this.matrixOf(part.id).clone(),
      velocity: this.velocityAt(part.id, this.pieceCenter(part), new THREE.Vector3()),
    };
  }

  /** Centro de una pieza en el mundo. */
  pieceCenter(part: Part, out = new THREE.Vector3()) {
    const chain = this.chains.get(part.id) ?? partChain(part);
    out.set(0, 0, 0);
    for (const p of chain.points) out.add(p);
    return out.divideScalar(chain.points.length).applyMatrix4(this.matrixOf(part.id));
  }

  /** Cambia una pieza sin rearmar el rig (una mordida no cambia la anatomía). */
  replacePart(part: Part) {
    this.design = { ...this.design, parts: this.design.parts.map((p) => (p.id === part.id ? part : p)) };
    const seg = this.rig.segments.get(this.segmentOf.get(part.id) ?? "");
    if (seg) seg.parts = seg.parts.map((p) => (p.id === part.id ? part : p));
  }

  /** Corta el golpe que estaba cargando (le pegaron fuerte). */
  interrupt() {
    if (this.active) this.endMove();
  }

  /**
   * El golpe conectó: el miembro se queda un instante donde pegó y vuelve (no
   * sigue de largo atravesando al otro). El coletazo y la embestida siguen: el
   * que se mueve es el cuerpo.
   */
  impact() {
    const a = this.active;
    if (!a) return;
    a.hit = true;
    const m = a.move;
    if (!m.segment || m.spin || m.kind === "embestida") return;
    a.follow.copy(a.current);
    // el cuerpo tampoco se sigue inclinando
    a.leanAtHit = this.motor.action.lean;
    a.t = m.times.carga + m.times.golpe + m.times.seguimiento * 0.6;
  }

  // ---------- Frame ----------

  update(dt: number, foe: Fighter | null, fighting: boolean) {
    this.frame++;
    for (const [id, m] of this.world) {
      const prev = this.prevWorld.get(id);
      if (prev) prev.copy(m);
      else this.prevWorld.set(id, m.clone());
    }
    if (dt <= 0 || this.state !== "pelea") return;
    this.lastDt = dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.stun = Math.max(0, this.stun - dt);

    // cayendo desde arriba (la entrada del modo libre) todavía no se maneja
    const intent = fighting && !this.celebrating && !this.dropping ? this.controller.decide(this, foe, dt) : IDLE;
    if (fighting && intent.attack !== null && !this.active && this.cooldown <= 0 && this.stun <= 0) this.startMove(intent.attack);
    this.advanceMove(dt, foe);
    if (this.celebrating && !this.active) this.celebrate(dt);
    else if (this.presentT > 0 && !this.active) this.presenting(dt);

    const input: MotorInput = this.active
      ? { forward: 0, turn: this.active.phase === "carga" ? intent.turn * 0.6 : 0 }
      : intent;
    const before = this.motor.bodyY;
    this.motor.update(dt, input);
    // después de rearmar, si el motor bajó el cuerpo de golpe (perdió una pata), cae de a poco
    if (this.settling) {
      const jump = this.motor.bodyY - before;
      if (jump < -0.003) this.extraY -= jump;
      this.settling = false;
    }
    if (this.extraY > 0) {
      this.extraYVel += DROP_GRAVITY * dt;
      this.extraY = Math.max(0, this.extraY - this.extraYVel * dt);
      if (this.extraY === 0) this.extraYVel = 0;
    }
    this.poseMove();
    this.computeWorld();
  }

  private startMove(index: number) {
    const move = this.moves[index];
    if (!move) return;
    this.active = {
      move,
      t: 0,
      phase: "carga",
      u: 0,
      hit: false,
      lunged: false,
      cocked: cockedDirection(move),
      aim: move.restDir.clone(),
      follow: move.restDir.clone(),
      current: move.restDir.clone(),
      lean: 0.12,
      leanAtHit: null,
      prevJoint: null,
      prevOmega: new THREE.Vector3(),
    };
    if (move.leg !== null) this.motor.heldLeg = move.leg;
  }

  private endMove() {
    const a = this.active!;
    if (a.move.leg !== null && this.motor.heldLeg !== null) {
      const leg = this.rig.legs[this.motor.heldLeg];
      const tip = leg ? leg.restTip.clone().applyMatrix4(this.world.get(leg.segment)!) : null;
      if (tip) {
        tip.y -= PLATE_FLOOR_Y;
        this.motor.releaseLeg(tip);
      } else this.motor.heldLeg = null;
    }
    this.hingeOverride.clear();
    this.active = null;
    this.cooldown = 0.2 + 0.4 * this.rng();
    Object.assign(this.motor.action, { spin: 0, airborne: false, lift: 0 });
  }

  /**
   * Apunta el golpe al cuerpo del rival (en el marco del cuerpo). Sin rival
   * (modo libre), derecho al frente desde donde sale el golpe.
   */
  private aimAt(foe: Fighter | null) {
    const a = this.active!;
    const m = a.move;
    if (m.kind === "embestida" || m.kind === "coletazo") return;
    const pivot = m.pivot.clone().applyMatrix4(this.world.get(m.segment ?? "root") ?? this.world.get("root")!);
    // sin rival, a la altura del pivote: apuntar al centro del cuerpo hacía que la cabeza bajara en picada
    const target = foe
      ? foe.targetPoint(pivot)
      : pivot.clone().addScaledVector(this.motor.heading(new THREE.Vector3()), this.bodyRadius + 0.25);
    const inv = tmpQ.copy(this.motor.quaternion).invert();
    const d = target.clone().sub(pivot).applyQuaternion(inv).normalize();
    if (d.z < 0.15) d.setZ(0.15).normalize(); // nunca para atrás
    if (m.kind === "patada") d.y = Math.min(d.y, -0.1);
    // el cabezazo no baja en picada: con el cuerpo inclinado, la cabeza se metería en el torso
    if (m.kind === "cabezazo") d.y = Math.max(d.y, -0.3);
    a.aim.copy(d.normalize());
    a.follow.copy(followDirection(m, a.aim));
    // blanco bajo (un gusano): se agacha para llegar
    const reach = this.rig.segments.get(m.segment ?? "root")?.reach ?? 0.3;
    const drop = pivot.y - target.y;
    // el cabezazo se agacha poco: con la cabeza ya girada, más inclinación la mete abajo del cuerpo
    const maxLean = m.kind === "cabezazo" ? 0.3 : 0.6;
    a.lean = m.kind === "patada" ? -0.06 : THREE.MathUtils.clamp(0.12 + Math.max(0, drop - 0.75 * reach) * 1.4, 0.12, maxLean);

    // la punta no se mete en el plato: cuánto puede bajar sale de la altura del pivote, del
    // largo del brazo y de cuánto se va a inclinar el cuerpo (en una cadena, más: el latigazo)
    if (m.kind === "piña" || m.kind === "mazazo") {
      const height = pivot.y - PLATE_FLOOR_Y - m.tipClear;
      const tilt = a.lean + 0.05 + (m.chain.length ? 0.3 : 0);
      const maxDown = Math.asin(THREE.MathUtils.clamp(height / Math.max(m.length, 1e-3), -1, 1)) - tilt;
      limitDown(a.aim, maxDown);
      limitDown(a.follow, maxDown);
    }
  }

  private advanceMove(dt: number, foe: Fighter | null) {
    const a = this.active;
    const act = this.motor.action;
    if (!a) {
      act.lean *= Math.exp(-6 * dt);
      return;
    }
    const m = a.move;
    a.t += dt;
    const ph = movePhase(m.times, a.t);
    if (!ph) return this.endMove();
    a.phase = ph.phase;
    a.u = ph.u;
    if (a.phase === "carga") this.aimAt(foe);
    if (a.phase === "golpe" && !a.lunged) {
      a.lunged = true;
      this.onStrike?.(m);
      this.motor.push.addScaledVector(this.motor.heading(tmpV), m.lunge);
    }

    // cuerpo: se echa atrás al cargar y se tira hacia adelante al pegar
    const back = m.kind === "cabezazo" ? -0.18 : m.kind === "embestida" ? -0.12 : m.kind === "patada" ? -0.04 : -0.06;
    const fwd = a.leanAtHit ?? a.lean + (m.kind === "cabezazo" ? 0.18 : m.kind === "embestida" ? 0.15 : 0);
    const e = smooth(a.u);
    if (a.phase === "carga") act.lean = back * e;
    else if (a.phase === "golpe") act.lean = back + (fwd - back) * easeOut(a.u);
    else if (a.phase === "seguimiento") act.lean = fwd;
    else act.lean = fwd * (1 - e);

    if (m.spin) {
      const s = m.side;
      if (a.phase === "carga") act.spin = -0.5 * s * e;
      else if (a.phase === "golpe") act.spin = s * (-0.5 + (2 * Math.PI + 0.5) * smooth(a.u));
      else act.spin = 2 * Math.PI * s;
    }
    if (m.airborne) {
      const flying = a.phase === "golpe" || a.phase === "seguimiento";
      act.airborne = flying;
      const span = m.times.golpe + m.times.seguimiento;
      const tau = THREE.MathUtils.clamp((a.t - m.times.carga) / span, 0, 1);
      act.lift = flying ? (m.spin ? 0.05 : 0.035) * Math.sin(Math.PI * tau) : 0;
    }
    if (m.knee) {
      const bend = 0.6;
      const k =
        a.phase === "carga" ? bend * e : a.phase === "golpe" ? bend * (1 - easeOut(a.u)) - 0.1 : a.phase === "seguimiento" ? -0.1 : -0.1 * (1 - e);
      this.hingeOverride.set(m.knee.palito, m.knee.rest + k);
    }
  }

  /** Gira el miembro que pega: carga → blanco → sigue de largo → vuelve. */
  private poseMove() {
    const a = this.active;
    if (!a) return;
    const m = a.move;
    if (!m.segment || m.spin || m.kind === "embestida") return;
    const joint = this.motor.joints.get(m.segment);
    if (!joint) return;
    const q = (d: THREE.Vector3) => new THREE.Quaternion().setFromUnitVectors(m.restDir, d);
    let target: THREE.Quaternion;
    let w = 1;
    if (a.phase === "carga") {
      target = IDENTITY.clone().slerp(q(a.cocked), smooth(a.u));
      w = Math.min(1, a.t / 0.1);
    } else if (a.phase === "golpe") {
      target =
        a.u < 0.7
          ? q(a.cocked).slerp(q(a.aim), (a.u / 0.7) ** 2)
          : q(a.aim).slerp(q(a.follow), (a.u - 0.7) / 0.3);
    } else if (a.phase === "seguimiento") {
      target = q(a.follow);
    } else {
      target = q(a.follow).slerp(IDENTITY, smooth(a.u));
      w = 1 - smooth(a.u);
    }
    a.current.copy(m.restDir).applyQuaternion(target);
    joint.slerp(target, w);

    // brazo en cadena: los tramos de adentro sienten que el hombro acelera o frena y
    // se atrasan (al cargar y al arrancar el golpe) o siguen de largo (al frenar): latigazo
    if (m.chain.length) {
      if (a.prevJoint) {
        const omega = rotationVector(tmpQ3.copy(a.prevJoint).invert().multiply(joint), tmpV3).divideScalar(Math.max(this.lastDt, 1e-3));
        const dOmega = omega.clone().sub(a.prevOmega);
        for (const c of m.chain) this.motor.kickSpring(c.id, dOmega.clone().multiplyScalar(-WHIP * 0.8 ** (c.depth - 1)));
        a.prevOmega.copy(omega);
      } else a.prevJoint = new THREE.Quaternion();
      a.prevJoint.copy(joint);
    }
  }

  /** Se presenta: un saltito (lo pide la intro de la pelea). */
  presentHop() {
    this.presentT = 1e-4;
  }

  private presenting(dt: number) {
    const duration = 0.42;
    this.presentT += dt;
    const act = this.motor.action;
    const t = this.presentT / duration;
    act.airborne = t < 1;
    act.lift = act.airborne ? 0.06 * Math.sin(Math.PI * t) : 0;
    if (!act.airborne) this.presentT = 0;
  }

  /** Festejo del ganador: saltitos. */
  private celebrate(dt: number) {
    this.celebrateT += dt;
    const t = this.celebrateT % 0.9;
    const act = this.motor.action;
    act.airborne = t < 0.32 && this.celebrateT < 4;
    act.lift = act.airborne ? 0.045 * Math.sin((Math.PI * t) / 0.32) : 0;
  }
}
