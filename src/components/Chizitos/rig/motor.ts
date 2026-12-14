import * as THREE from "three";
import type { FallPlan } from "./fall";
import type { Rig, RigLeg } from "./buildRig";

/**
 * Animación procedural de un muñeco (sin React). Cada frame recibe una
 * intención (avanzar, girar) y produce la pose: posición y orientación del
 * cuerpo, rotación de cada segmento respecto de su padre y ángulo de las
 * bisagras. Todo sale de la forma del muñeco:
 *
 * - camina (2+ patas): marcha tipo compás. Los palitos no tienen rodilla, así que
 *   los pies apoyados quedan fijos y la altura y la inclinación del cuerpo se
 *   resuelven (mínimos cuadrados) para que cada cadera quede a la distancia
 *   justa de su pie: el bamboleo sale solo. Un pie da el paso cuando se aleja
 *   demasiado de su lugar ideal, si ninguna pata vecina está en el aire.
 * - salta (1 pata): de a saltitos; quieto, se bambolea sobre el pie.
 * - rueda (sin patas): avanza a impulsos, serpenteando.
 * - Brazos, antenas, colas, cuello y columna son resortes que reaccionan a la
 *   aceleración del cuerpo.
 * - Pelea: los golpes empujan el cuerpo (los pies apoyados se quedan y la
 *   marcha los alcanza: trastabilla) y lo ladean con un resorte; los ataques
 *   inclinan o giran el cuerpo, lo levantan del piso o retienen una pata.
 *
 * Espacio de movimiento: el piso es y = 0 y el centro del plato el origen.
 * Un punto del diseño `x` va a `position + quaternion · (x − rig.center)`.
 */

export interface MotorInput {
  /** Avanzar (1) o retroceder (−1). */
  forward: number;
  /** Girar a su izquierda (1) o derecha (−1). */
  turn: number;
}

/** Dónde arranca el muñeco (por defecto, en el centro mirando a +Z). */
export interface MotorStart {
  x: number;
  z: number;
  yaw: number;
  /** Altura del cuerpo: para seguir la pose de un rig anterior. */
  bodyY?: number;
}

/** Movimiento del cuerpo que impone un ataque (lo maneja la pelea). */
export interface MotorAction {
  /** Inclinación hacia adelante (rad). */
  lean: number;
  /** Giro extra sobre el eje vertical (rad): el coletazo. */
  spin: number;
  /** En el aire: las patas quedan en reposo y el cuerpo sube `lift`. */
  airborne: boolean;
  lift: number;
}

export interface LegState {
  foot: THREE.Vector3;
  swinging: boolean;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  duration: number;
  lift: number;
  /** Lugar ideal del pie (para el debug). */
  home: THREE.Vector3;
}

interface SpringState {
  phi: THREE.Vector3;
  omega: THREE.Vector3;
  k: number;
  c: number;
  gain: number;
  seed: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
/** El muñeco no sale del fondo del plato. */
const PLATE_LIMIT = 1.2;
const MAX_TILT = 0.28;

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();

function fromRotationVector(phi: THREE.Vector3, out: THREE.Quaternion) {
  const angle = phi.length();
  if (angle < 1e-6) return out.identity();
  return out.setFromAxisAngle(tmpV2.copy(phi).divideScalar(angle), angle);
}

/** Resuelve A·x = b para 3×3 (eliminación con pivoteo). */
function solve3(A: number[][], b: number[]): number[] | null {
  const m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let k = col; k < 4; k++) m[r][k] -= f * m[col][k];
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

export class DollMotor {
  readonly rig: Rig;
  readonly stance: "camina" | "salta" | "rueda" | "quieto";
  readonly maxSpeed: number;
  readonly turnSpeed = 1.6;

  /** Origen del cuerpo en el espacio de movimiento (xz) y altura (bodyY). */
  readonly position = new THREE.Vector3();
  bodyY = 0;
  yaw = 0;
  readonly quaternion = new THREE.Quaternion();
  speed = 0;
  turnRate = 0;
  time = 0;

  /** Rotación de cada segmento respecto de su padre. */
  readonly joints = new Map<string, THREE.Quaternion>();
  /** Ángulo de las bisagras (palitos quebrados). */
  readonly hinges = new Map<string, number>();
  readonly legs: LegState[];

  /** Empujón de los golpes (u/s): se frena con el roce del piso. */
  readonly push = new THREE.Vector3();
  readonly action: MotorAction = { lean: 0, spin: 0, airborne: false, lift: 0 };
  /** Pata que maneja otro (la patada): no da pasos ni sostiene el cuerpo. */
  heldLeg: number | null = null;
  /**
   * Movimiento de reposo: el saltito y el balanceo en una pata, el meneo del
   * gusano y la "vida" de los resortes. El muñeco de práctica lo apaga: se
   * queda quieto y solo se mueve cuando le pegan.
   */
  idleMotion = true;

  private tiltX = 0;
  private tiltZ = 0;
  /**
   * Cuánto se atrasó el pie apoyado más lejano de su lugar (en largos de pata).
   * El cuerpo no puede ir más rápido que sus patas: con mucho atraso, frena.
   */
  private strain = 0;
  private throttle = 1;
  private readonly springs = new Map<string, SpringState>();
  private readonly legSegments = new Set<string>();
  private readonly worldQ = new Map<string, THREE.Quaternion>();
  private readonly prevPos = new THREE.Vector3();
  private readonly prevVel = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private readonly hop = { active: false, t: 0, duration: 0.4, height: 0, cooldown: 0.5, idle: 0, vx: 0, vz: 0 };
  /** Ladeo de los golpes: vector de rotación (mundo) con su resorte. */
  private readonly knockPhi = new THREE.Vector3();
  private readonly knockOmega = new THREE.Vector3();
  private readonly knockK: number;
  private readonly knockC: number;
  private readonly friction: number;
  /** Altura del cuerpo al despegar (ataques en el aire). */
  private airborneBase: number | null = null;

  constructor(rig: Rig, fall: FallPlan | null = null, start?: MotorStart) {
    this.rig = rig;
    const { anatomy } = rig;
    this.stance = fall?.tips ? "quieto" : anatomy.stance;
    // velocidad de los stats (el muñeco de referencia anda a 0.3 u/s = 3 cm/s)
    this.maxSpeed = THREE.MathUtils.clamp(0.3 * (anatomy.stats.velocidad / 50), 0.1, 0.55);
    // los estables vuelven rápido de un golpe; los que hacen equilibrio se bambolean más
    const wKnock = 2 * Math.PI * (1.5 + 3 * Math.min(anatomy.raw.stability, 0.5));
    this.knockK = wKnock * wKnock;
    this.knockC = 2 * 0.3 * wKnock;
    // los pies apoyados frenan el empujón; en una pata resbala más
    this.friction = anatomy.stance === "camina" ? 5 : anatomy.stance === "salta" ? 3.5 : 6;
    if (start) {
      this.position.set(start.x, 0, start.z);
      this.yaw = start.yaw;
      this.bodyY = start.bodyY ?? 0;
    }
    this.applyPose(this.yaw);

    for (const id of rig.order) this.joints.set(id, new THREE.Quaternion());
    for (const leg of rig.legs) this.legSegments.add(leg.segment);
    rig.order.forEach((id, i) => {
      const seg = rig.segments.get(id)!;
      if (seg.kind === "root" || this.legSegments.has(id)) return;
      const w = 2 * Math.PI * seg.spring.freq;
      this.springs.set(id, {
        phi: new THREE.Vector3(),
        omega: new THREE.Vector3(),
        k: w * w,
        c: 2 * seg.spring.damping * w,
        gain: seg.spring.gain,
        seed: i * 1.7,
      });
    });
    for (const leg of rig.legs) if (leg.knee) this.hinges.set(leg.knee.palito, leg.knee.rest);

    this.legs = rig.legs.map((leg) => {
      const foot = this.restFoot(leg, new THREE.Vector3());
      return { foot, swinging: false, from: foot.clone(), to: foot.clone(), t: 0, duration: 0.3, lift: 0, home: foot.clone() };
    });

    if (fall?.tips) {
      // tirado: rotado alrededor del borde de apoyo, sin moverse. El pivote queda
      // donde estaba (relativo al centro del cuerpo, como todo el espacio de movimiento)
      const pivot = fall.pivot.clone();
      this.quaternion.setFromAxisAngle(fall.tipAxis, fall.tipAngle);
      const p = pivot.clone().sub(rig.center).add(rig.center.clone().sub(pivot).applyQuaternion(this.quaternion));
      this.position.set(p.x, 0, p.z);
      this.bodyY = p.y;
    }
    this.prevPos.set(this.position.x, this.bodyY, this.position.z);
  }

  /** Lugar del pie en reposo para la pose actual (yaw y posición). */
  private restFoot(leg: RigLeg, out: THREE.Vector3) {
    tmpQ.setFromAxisAngle(UP, this.yaw);
    out.copy(leg.restTip).sub(this.rig.center).applyQuaternion(tmpQ);
    return out.set(this.position.x + out.x, leg.footHeight, this.position.z + out.z);
  }

  /** Punto del diseño llevado al espacio de movimiento con la pose actual. */
  toWorld(designPoint: THREE.Vector3, out: THREE.Vector3) {
    return out
      .copy(designPoint)
      .sub(this.rig.center)
      .applyQuaternion(this.quaternion)
      .add(tmpV.set(this.position.x, this.bodyY, this.position.z));
  }

  /**
   * Sigue el movimiento de otro motor: el rig cambió en plena pelea (se partió
   * o se desmigajó algo) y no tiene que notarse un salto.
   */
  inheritMotion(other: DollMotor) {
    this.idleMotion = other.idleMotion;
    this.push.copy(other.push);
    this.knockPhi.copy(other.knockPhi);
    this.knockOmega.copy(other.knockOmega);
    this.speed = other.speed;
    this.turnRate = other.turnRate;
    this.time = other.time;
    this.tiltX = other.tiltX;
    this.tiltZ = other.tiltZ;
    Object.assign(this.action, other.action);
    this.applyPose(this.yaw);
    this.prevPos.set(this.position.x, this.bodyY, this.position.z);
    // las patas que siguen estando dejan los pies donde estaban
    this.rig.legs.forEach((leg, i) => {
      const j = other.rig.legs.findIndex((l) => l.segment === leg.segment);
      if (j < 0) return;
      const from = other.legs[j];
      const to = this.legs[i];
      to.foot.copy(from.foot);
      to.swinging = from.swinging;
      to.from.copy(from.from);
      to.to.copy(from.to);
      to.t = from.t;
      to.duration = from.duration;
      to.lift = from.lift;
      if (other.heldLeg === j) this.heldLeg = i;
    });
  }

  /** Golpe: empujón horizontal (u/s) y giro del ladeo (rad/s, vector de rotación del mundo). */
  impulse(dv: THREE.Vector3, spin: THREE.Vector3) {
    this.push.x += dv.x;
    this.push.z += dv.z;
    this.knockOmega.add(spin);
  }

  /**
   * Sacude el resorte de un segmento: le cambia la velocidad angular (rad/s,
   * vector de rotación en el marco de su padre). Es el latigazo de un brazo en
   * cadena cuando el hombro acelera o frena.
   */
  kickSpring(id: string, dOmega: THREE.Vector3) {
    this.springs.get(id)?.omega.add(dOmega);
  }

  /** Suelta la pata retenida: el pie baja desde donde quedó la punta (`tip`) a su lugar. */
  releaseLeg(tip: THREE.Vector3) {
    const i = this.heldLeg;
    if (i === null) return;
    this.heldLeg = null;
    const s = this.legs[i];
    const leg = this.rig.legs[i];
    this.restFoot(leg, s.home);
    s.swinging = true;
    s.t = 0;
    s.duration = 0.22;
    s.lift = 0;
    s.from.copy(tip);
    s.to.copy(s.home);
  }

  update(dtRaw: number, input: MotorInput) {
    const dt = Math.min(dtRaw, 1 / 30);
    if (dt <= 0) return;
    this.time += dt;
    if (this.stance === "quieto") return;

    // el empujón mueve el cuerpo antes de que las patas lo acomoden (en una pata, el pie resbala)
    if (this.push.lengthSq() > 1e-8) {
      this.position.addScaledVector(this.push, dt);
      if (this.stance === "salta" && !this.hop.active && this.legs[0]) this.legs[0].foot.addScaledVector(this.push, dt);
      this.push.multiplyScalar(Math.exp(-this.friction * dt));
    }
    this.knockOmega.addScaledVector(this.knockPhi, -this.knockK * dt).addScaledVector(this.knockOmega, -this.knockC * dt);
    this.knockPhi.addScaledVector(this.knockOmega, dt);
    if (this.knockPhi.length() > 0.5) this.knockPhi.setLength(0.5);

    const airborne = this.action.airborne;
    const targetSpeed = airborne ? 0 : THREE.MathUtils.clamp(input.forward, -1, 1) * this.maxSpeed * (input.forward < 0 ? 0.6 : 1);
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 5);
    this.turnRate += ((airborne ? 0 : THREE.MathUtils.clamp(input.turn, -1, 1)) * this.turnSpeed - this.turnRate) * Math.min(1, dt * 8);
    this.throttle = this.stance === "camina" ? THREE.MathUtils.clamp(1 - (this.strain - 0.3) / 0.25, 0.2, 1) : 1;
    this.yaw += this.turnRate * this.throttle * dt;

    if (airborne) this.airborneUpdate(dt);
    else {
      if (this.airborneBase !== null) this.land();
      if (this.stance === "camina") this.walk(dt);
      else if (this.stance === "salta") this.hopUpdate(dt);
      else this.crawl(dt);
    }

    // aceleración del cuerpo (suavizada) para los resortes
    const pos = tmpV.set(this.position.x, this.bodyY, this.position.z);
    const vel = pos.clone().sub(this.prevPos).divideScalar(dt);
    this.accel.lerp(vel.clone().sub(this.prevVel).divideScalar(dt), 0.3);
    this.prevVel.copy(vel);
    this.prevPos.copy(pos);
    this.updateSprings(dt);
  }

  /**
   * Caminando no sale del fondo del plato. Un golpe sí puede sacarlo (el empujón
   * se aplica aparte): afuera del límite solo se le impide alejarse más.
   */
  private keepOnPlate(prevX: number, prevZ: number) {
    const r = Math.hypot(this.position.x, this.position.z);
    if (r <= PLATE_LIMIT) return;
    const max = Math.max(Math.hypot(prevX, prevZ), PLATE_LIMIT);
    if (r > max) {
      this.position.x *= max / r;
      this.position.z *= max / r;
    }
  }

  heading(out: THREE.Vector3) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  // ---------- En el aire (ataques) ----------

  private airborneUpdate(dt: number) {
    if (this.airborneBase === null) this.airborneBase = this.bodyY;
    this.bodyY = this.airborneBase + this.action.lift;
    const k = 1 - Math.min(1, dt * 6);
    this.tiltX *= k;
    this.tiltZ *= k;
    this.applyPose(this.yaw);
    // patas en reposo: los pies van con el cuerpo
    this.rig.legs.forEach((leg, i) => {
      this.joints.get(leg.segment)!.identity();
      this.toWorld(leg.restTip, this.legs[i].foot);
      this.legs[i].swinging = false;
    });
  }

  /** Aterriza: cada pie queda debajo de donde estaba su punta. */
  private land() {
    this.airborneBase = null;
    this.hop.active = false;
    this.rig.legs.forEach((leg, i) => {
      const s = this.legs[i];
      this.toWorld(leg.restTip, s.foot);
      s.foot.y = leg.footHeight;
      s.swinging = false;
    });
  }

  // ---------- Caminar ----------

  private walk(dt: number) {
    const { legs: rigLegs, center } = this.rig;
    const n = rigLegs.length;
    const held = this.heldLeg;
    const velocity = this.heading(new THREE.Vector3()).multiplyScalar(this.speed * this.throttle);
    const px = this.position.x;
    const pz = this.position.z;
    this.position.addScaledVector(velocity, dt);
    this.keepOnPlate(px, pz);
    const moving = Math.abs(this.speed) > 0.02 || Math.abs(this.turnRate) > 0.2;

    // pies en el aire
    this.legs.forEach((s, i) => {
      if (!s.swinging || i === held) return;
      s.t += dt;
      const u = Math.min(s.t / s.duration, 1);
      const e = u * u * (3 - 2 * u);
      s.foot.lerpVectors(s.from, s.to, e);
      s.foot.y += s.lift * Math.sin(Math.PI * u);
      if (rigLegs[i].knee) this.hinges.set(rigLegs[i].knee!.palito, rigLegs[i].knee!.rest + 0.7 * Math.sin(Math.PI * u));
      if (u >= 1) {
        s.swinging = false;
        s.foot.copy(s.to);
        if (rigLegs[i].knee) this.hinges.set(rigLegs[i].knee!.palito, rigLegs[i].knee!.rest);
      }
    });

    // pasos nuevos: el pie más lejos de su lugar primero, nunca con un vecino en el aire
    // (la pata retenida cuenta como en el aire)
    const up = (j: number) => this.legs[j].swinging || j === held;
    const swingingCount = () => this.legs.filter((_, j) => up(j)).length;
    const errors = this.legs.map((s, i) => {
      this.restFoot(rigLegs[i], s.home);
      return up(i) ? -1 : Math.hypot(s.foot.x - s.home.x, s.foot.z - s.home.z);
    });
    this.strain = errors.reduce((m, e, i) => Math.max(m, e / rigLegs[i].length), 0);
    const byError = errors.map((e, i) => [e, i]).sort((a, b) => b[0] - a[0]);
    for (const [error, i] of byError) {
      if (error < 0) continue;
      const leg = rigLegs[i];
      const threshold = moving ? 0.26 * leg.length : 0.04 * leg.length;
      if (error < threshold) continue;
      if (n < 2 || swingingCount() >= Math.ceil(n / 2)) break;
      const neighbors = n === 2 ? [1 - i] : [(i + n - 1) % n, (i + 1) % n];
      if (neighbors.some(up)) continue;
      const s = this.legs[i];
      s.swinging = true;
      s.t = 0;
      // un pie muy atrasado da el paso más rápido
      s.duration = 0.24 * Math.sqrt(leg.length / 0.42) * (error > 0.45 * leg.length ? 0.75 : 1);
      s.lift = (moving ? 0.16 : 0.08) * leg.length;
      s.from.copy(s.foot);
      // el pie cae adelante del lugar ideal, para quedar debajo de la cadera a mitad del apoyo
      s.to.copy(s.home).addScaledVector(velocity, s.duration * 1.1);
      s.to.y = leg.footHeight;
    }

    // altura e inclinación del cuerpo: cada cadera a la distancia justa de su pie apoyado
    tmpQ.setFromAxisAngle(UP, this.yaw);
    const AtA = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const Atb = [0, 0, 0];
    let planted = 0;
    this.legs.forEach((s, i) => {
      if (up(i)) return;
      const leg = rigLegs[i];
      const hipRel = tmpV.copy(leg.hip).sub(center).applyQuaternion(tmpQ);
      const dx = this.position.x + hipRel.x - s.foot.x;
      const dz = this.position.z + hipRel.z - s.foot.z;
      const reach2 = Math.max(leg.length * leg.length - dx * dx - dz * dz, 1e-4);
      const target = s.foot.y + Math.sqrt(reach2) - hipRel.y;
      const row = [1, -hipRel.z, hipRel.x];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) AtA[r][c] += row[r] * row[c];
        Atb[r] += row[r] * target;
      }
      planted++;
    });
    if (planted > 0) {
      // las inclinaciones prefieren quedarse en cero
      const lambda = 0.0006;
      AtA[1][1] += lambda;
      AtA[2][2] += lambda;
      const sol = solve3(AtA, Atb);
      if (sol) {
        const k = Math.min(1, dt * 18);
        // aunque un pie quede lejos, el cuerpo no se desploma
        const meanLength = rigLegs.reduce((s, l) => s + l.length, 0) / n;
        this.bodyY += (Math.max(sol[0], -0.2 * meanLength) - this.bodyY) * k;
        this.tiltX += (THREE.MathUtils.clamp(sol[1], -MAX_TILT, MAX_TILT) - this.tiltX) * k;
        this.tiltZ += (THREE.MathUtils.clamp(sol[2], -MAX_TILT, MAX_TILT) - this.tiltZ) * k;
      }
    }

    this.applyPose(this.yaw);

    // cada pata apunta a su pie
    const inv = tmpQ2.copy(this.quaternion).invert();
    this.legs.forEach((s, i) => {
      if (i === held) return;
      const leg = rigLegs[i];
      const hipWorld = this.toWorld(leg.hip, new THREE.Vector3());
      const want = s.foot.clone().sub(hipWorld).normalize().applyQuaternion(inv);
      const rest = leg.restTip.clone().sub(leg.hip).normalize();
      this.joints.get(leg.segment)!.setFromUnitVectors(rest, want);
    });
  }

  private applyPose(yaw: number) {
    const a = this.action;
    tmpQ.setFromAxisAngle(UP, yaw + a.spin);
    tmpQ2.setFromAxisAngle(X, this.tiltX);
    this.quaternion.setFromAxisAngle(Z, this.tiltZ).premultiply(tmpQ2).multiply(tmpQ);
    // inclinación del ataque: alrededor del eje que cruza el frente
    if (a.lean !== 0) this.quaternion.premultiply(tmpQ2.setFromAxisAngle(tmpV2.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), a.lean));
    if (this.knockPhi.lengthSq() > 1e-8) this.quaternion.premultiply(fromRotationVector(this.knockPhi, tmpQ2));
  }

  // ---------- Saltar en una pata ----------

  private hopUpdate(dt: number) {
    const leg = this.rig.legs[0];
    const s = this.legs[0];
    if (!leg || !s) return this.crawl(dt);
    const hop = this.hop;
    const moving = Math.abs(this.speed) > 0.03;
    const forward = this.heading(new THREE.Vector3());

    if (!hop.active) {
      hop.cooldown -= dt;
      hop.idle += dt;
      if ((moving && hop.cooldown <= 0) || (!moving && this.idleMotion && hop.idle > 2.6)) {
        hop.active = true;
        hop.t = 0;
        hop.duration = 0.36 * Math.sqrt(leg.length / 0.42);
        hop.height = (moving ? 0.11 : 0.04) * leg.length;
        // el saltito cubre también el rato apoyado
        const v = moving ? (this.speed * (hop.duration + 0.1)) / hop.duration : 0;
        hop.vx = forward.x * v;
        hop.vz = forward.z * v;
        hop.idle = 0;
      } else {
        // apoyado: péndulo invertido sobre el pie
        const sway = this.idleMotion ? 1 : 0;
        this.tiltZ = sway * 0.05 * Math.sin(this.time * 2.3);
        this.tiltX = sway * 0.035 * Math.sin(this.time * 1.7 + 1) - 0.1 * (this.speed / this.maxSpeed);
        this.applyPose(this.yaw);
        // el pie no se mueve: el cuerpo se acomoda alrededor
        const footWorld = this.toWorld(leg.restTip, new THREE.Vector3());
        this.position.x += s.foot.x - footWorld.x;
        this.position.z += s.foot.z - footWorld.z;
        this.bodyY += s.foot.y - footWorld.y;
        this.joints.get(leg.segment)!.identity();
        return;
      }
    }

    hop.t += dt;
    const u = Math.min(hop.t / hop.duration, 1);
    const px = this.position.x;
    const pz = this.position.z;
    this.position.x += hop.vx * dt;
    this.position.z += hop.vz * dt;
    this.keepOnPlate(px, pz);
    this.tiltZ *= 0.9;
    this.tiltX += (-0.12 * (this.speed / this.maxSpeed) - this.tiltX) * Math.min(1, dt * 10);
    this.applyPose(this.yaw);
    // altura: parábola sobre la altura que tenía el cuerpo con el pie apoyado
    const footRel = this.toWorld(leg.restTip, new THREE.Vector3()).y - this.bodyY;
    this.bodyY = leg.footHeight - footRel + hop.height * 4 * u * (1 - u);
    this.joints.get(leg.segment)!.setFromAxisAngle(X, 0.2 * Math.sin(Math.PI * u) * Math.sign(this.speed));
    this.toWorld(leg.restTip, s.foot);
    if (u >= 1) {
      hop.active = false;
      hop.cooldown = moving ? 0.1 : 0.4;
      s.foot.y = leg.footHeight;
      this.joints.get(leg.segment)!.identity();
    }
  }

  // ---------- Arrastrarse ----------

  private crawl(dt: number) {
    const phase = this.time * 2 * Math.PI * 1.5;
    const surge = 0.5 + 0.5 * Math.sin(phase);
    const effort = Math.min(Math.abs(this.speed) / this.maxSpeed, 1);
    const forward = this.heading(new THREE.Vector3());
    const px = this.position.x;
    const pz = this.position.z;
    this.position.addScaledVector(forward, this.speed * surge * 1.7 * dt);
    this.keepOnPlate(px, pz);
    const wiggle = 0.14 * Math.sin(phase + 1.2) * effort + (this.idleMotion ? 0.02 * Math.sin(this.time * 0.8) : 0);
    this.bodyY = 0.004 * surge * effort;
    this.tiltX = -0.03 * surge * Math.sign(this.speed) * effort;
    this.tiltZ = 0;
    this.applyPose(this.yaw + wiggle);
  }

  // ---------- Resortes ----------

  private updateSprings(dt: number) {
    const { segments, order } = this.rig;
    this.worldQ.set("root", this.quaternion);
    for (const id of order) {
      const seg = segments.get(id)!;
      if (id === "root") continue;
      const parentQ = this.worldQ.get(seg.parent!) ?? this.quaternion;
      const spring = this.springs.get(id);
      if (spring) {
        // la aceleración del cuerpo, vista desde el padre, empuja la punta para atrás
        const aLocal = tmpV.copy(this.accel).applyQuaternion(tmpQ.copy(parentQ).invert());
        const torque = new THREE.Vector3().crossVectors(seg.restDir, aLocal.negate()).multiplyScalar((spring.gain * 0.6) / Math.max(seg.reach, 0.1));
        // un poco de vida cuando está quieto
        if (this.idleMotion) {
          torque.x += 0.35 * Math.sin(this.time * 1.3 + spring.seed);
          torque.z += 0.35 * Math.cos(this.time * 1.1 + spring.seed);
        }
        spring.omega.addScaledVector(spring.phi, -spring.k * dt).addScaledVector(spring.omega, -spring.c * dt).addScaledVector(torque, dt);
        spring.phi.addScaledVector(spring.omega, dt);
        if (spring.phi.length() > 0.6) spring.phi.setLength(0.6);
        fromRotationVector(spring.phi, this.joints.get(id)!);
      }
      this.worldQ.set(id, parentQ.clone().multiply(this.joints.get(id)!));
    }
  }
}
