import * as THREE from "three";
import { plateSurface } from "../geometry/plateGeometry";
import { partMass } from "../model/anatomy";
import type { Part } from "../model/design";
import { chainContact, closestSegments, partChain, transformChain, type Chain } from "./colliders";

/**
 * Física casera para lo que se cae (sin Rapier): cuerpos rígidos hechos de
 * piezas, que chocan con el plato, la mesa y entre ellos, y migas sueltas.
 *
 * - Cada cuerpo es una o varias piezas (un palito partido, un brazo con su maza,
 *   el muñeco entero que sale del plato, o cada pieza de un KO).
 * - Contactos con impulsos secuenciales: restitución chica, rozamiento de
 *   Coulomb y una corrección de posición suave. Varios subpasos por frame.
 * - Las piezas que arrancan encimadas (un palito clavado en un chizito) no
 *   chocan entre sí hasta separarse: si no, saldrían disparadas.
 * - Un cuerpo quieto un rato se duerme.
 *
 * Escala: 1 unidad = 10 cm. La gravedad está bajada a propósito: a escala real
 * un muñeco de 12 cm cae en un parpadeo.
 */

export const GRAVITY = 40;
const RESTITUTION = 0.22;
const FRICTION = 0.6;
const SLOP = 0.001;
const MAX_STEP = 1 / 240;

/** Una pieza del cuerpo: `local` lleva del espacio del diseño al del cuerpo (origen en su centro de masa). */
export interface BodyPiece {
  key: string;
  part: Part;
  local: THREE.Matrix4;
}

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpM3 = new THREE.Matrix3();
const tmpM3t = new THREE.Matrix3();
// temporales propios de cada método (no se pisan entre llamadas anidadas)
const imR = new THREE.Vector3();
const imK = new THREE.Vector3();
const aiR = new THREE.Vector3();
const c1 = new THREE.Vector3();
const c2 = new THREE.Vector3();

export class RigidBody {
  readonly pieces: BodyPiece[];
  readonly mass: number;
  readonly invMass: number;
  /** Inversa del tensor de inercia en el espacio del cuerpo. */
  private readonly invInertia = new THREE.Matrix3();
  /** Inversa del tensor en el mundo (se recalcula en cada subpaso). */
  private readonly invInertiaWorld = new THREE.Matrix3();
  /** Centro de masa en el mundo. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angular = new THREE.Vector3();
  /** Del cuerpo al mundo. */
  readonly matrix = new THREE.Matrix4();
  readonly chains: Chain[];
  private readonly worldChains: THREE.Vector3[][];
  /** Radio de una esfera que lo contiene (para descartar pares lejanos). */
  readonly bound: number;
  /** Cuerpos con los que arrancó encimado. */
  readonly ignore = new Set<RigidBody>();
  sleeping = false;
  private still = 0;
  /** Velocidad de caída del golpe más fuerte contra el piso desde la última lectura (para el sonido). */
  landing = 0;

  /** `pieces[i].world` lleva cada pieza del espacio del diseño al mundo. */
  constructor(pieces: { key: string; part: Part; world: THREE.Matrix4 }[]) {
    // masa repartida en puntos sobre el eje de cada pieza
    const masses: { p: THREE.Vector3; m: number; r: number }[] = [];
    const worldChains: Chain[] = [];
    let mass = 0;
    for (const { part, world } of pieces) {
      const chain = partChain(part, 4);
      const points = transformChain(chain, world).map((p) => p.clone());
      worldChains.push({ points, radius: chain.radius });
      const m = partMass(part);
      mass += m;
      const samples: THREE.Vector3[] = [];
      for (let i = 0; i < points.length; i++) {
        samples.push(points[i]);
        if (i < points.length - 1) samples.push(points[i].clone().add(points[i + 1]).multiplyScalar(0.5));
      }
      for (const p of samples) masses.push({ p, m: m / samples.length, r: chain.radius });
    }
    this.mass = Math.max(mass, 1e-3);
    this.invMass = 1 / this.mass;
    const com = new THREE.Vector3();
    for (const s of masses) com.addScaledVector(s.p, s.m);
    com.divideScalar(this.mass);
    this.position.copy(com);

    // tensor de inercia: puntos más una esfera por muestra (el grosor de la pieza)
    const I = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const s of masses) {
      const r = tmpV.copy(s.p).sub(com);
      const r2 = r.lengthSq();
      const sphere = 0.4 * s.r * s.r;
      const xs = [r.x, r.y, r.z];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) I[i * 3 + j] += s.m * ((i === j ? r2 + sphere : 0) - xs[i] * xs[j]);
      }
    }
    this.invInertia.set(I[0], I[1], I[2], I[3], I[4], I[5], I[6], I[7], I[8]).invert();

    const toBody = new THREE.Matrix4().makeTranslation(-com.x, -com.y, -com.z);
    this.pieces = pieces.map(({ key, part, world }) => ({ key, part, local: toBody.clone().multiply(world) }));
    this.chains = worldChains.map((c) => ({ points: c.points.map((p) => p.clone().sub(com)), radius: c.radius }));
    this.worldChains = this.chains.map((c) => c.points.map((p) => p.clone()));
    this.bound = this.chains.reduce((m, c) => Math.max(m, ...c.points.map((p) => p.length() + c.radius)), 0);
    this.updateMatrix();
  }

  updateMatrix() {
    this.matrix.compose(this.position, this.quaternion, tmpV.set(1, 1, 1));
    this.chains.forEach((c, i) => transformChain(c, this.matrix, this.worldChains[i]));
    // inversa del tensor en el mundo: R · I⁻¹ · Rᵀ
    const R = tmpM3.setFromMatrix4(this.matrix);
    this.invInertiaWorld.copy(R).multiply(this.invInertia).multiply(tmpM3t.copy(R).transpose());
  }

  /** Cadenas en el mundo (válidas después de `updateMatrix`). */
  get world() {
    return this.worldChains;
  }

  wake() {
    this.sleeping = false;
    this.still = 0;
  }

  /** Velocidad del punto `p` (mundo) del cuerpo. */
  pointVelocity(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).sub(this.position).cross(this.angular).negate().add(this.velocity);
  }

  /** Aplica el impulso `j` en el punto `p` (mundo). */
  applyImpulse(j: THREE.Vector3, p: THREE.Vector3) {
    this.velocity.addScaledVector(j, this.invMass);
    aiR.copy(p).sub(this.position).cross(j).applyMatrix3(this.invInertiaWorld);
    this.angular.add(aiR);
  }

  /** Masa inversa efectiva en el punto `p` según la dirección `n`: 1/m + n·((I⁻¹(r×n))×r). */
  inverseMassAt(p: THREE.Vector3, n: THREE.Vector3) {
    const r = imR.copy(p).sub(this.position);
    const k = imK.copy(r).cross(n).applyMatrix3(this.invInertiaWorld).cross(r);
    return this.invMass + n.dot(k);
  }

  integrate(dt: number) {
    if (this.sleeping) return;
    this.velocity.y -= GRAVITY * dt;
    this.position.addScaledVector(this.velocity, dt);
    const w = this.angular;
    const angle = w.length() * dt;
    if (angle > 1e-9) {
      tmpQ.setFromAxisAngle(tmpV.copy(w).normalize(), angle);
      this.quaternion.premultiply(tmpQ).normalize();
    }
    this.velocity.multiplyScalar(Math.exp(-0.08 * dt));
    this.angular.multiplyScalar(Math.exp(-0.5 * dt));
    this.updateMatrix();
  }

  /** Contacto con el plato o la mesa. Devuelve si toca. */
  solveGround(): boolean {
    if (this.sleeping) return true;
    let touching = false;
    let push = 0;
    const pushNormal = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    this.worldChains.forEach((chain, c) => {
      const radius = this.chains[c].radius;
      for (let i = 0; i < chain.length; i++) {
        // puntos de la cadena y el medio de cada tramo
        for (let half = 0; half < (i < chain.length - 1 ? 2 : 1); half++) {
          if (half === 0) p.copy(chain[i]);
          else p.copy(chain[i]).add(chain[i + 1]).multiplyScalar(0.5);
          const groundY = plateSurface(p.x, p.z, n);
          const depth = groundY + radius - p.y;
          if (depth <= 0) continue;
          touching = true;
          this.resolveStatic(p.addScaledVector(n, -radius), n);
          if (depth > push) {
            push = depth;
            pushNormal.copy(n);
          }
        }
      }
    });
    if (push > SLOP) {
      this.position.addScaledVector(pushNormal, (push - SLOP) * 0.6);
      this.updateMatrix();
    }
    if (touching) this.angular.multiplyScalar(0.985); // rueda menos: el chizito no es una bolita
    return touching;
  }

  private resolveStatic(contact: THREE.Vector3, n: THREE.Vector3) {
    const v = this.pointVelocity(contact, new THREE.Vector3());
    const vn = v.dot(n);
    if (vn >= 0) return;
    this.landing = Math.max(this.landing, -vn);
    const e = vn < -0.6 ? RESTITUTION : 0;
    const jn = (-(1 + e) * vn) / this.inverseMassAt(contact, n);
    this.applyImpulse(new THREE.Vector3().copy(n).multiplyScalar(jn), contact);
    // rozamiento
    const vt = this.pointVelocity(contact, new THREE.Vector3());
    vt.addScaledVector(n, -vt.dot(n));
    const speed = vt.length();
    if (speed < 1e-6) return;
    const t = vt.divideScalar(speed);
    const jt = Math.min(speed / this.inverseMassAt(contact, t), FRICTION * jn);
    this.applyImpulse(t.multiplyScalar(-jt), contact);
  }

  /** Se duerme si estuvo quieto un rato. */
  settle(dt: number, touching: boolean) {
    if (this.sleeping) return;
    const quiet = touching && this.velocity.lengthSq() < 0.03 * 0.03 && this.angular.lengthSq() < 0.25 * 0.25;
    this.still = quiet ? this.still + dt : 0;
    if (this.still > 0.5) {
      this.sleeping = true;
      this.velocity.set(0, 0, 0);
      this.angular.set(0, 0, 0);
    }
  }
}

/** Choque entre dos cuerpos (cadenas de cápsulas). */
function solvePair(a: RigidBody, b: RigidBody) {
  if (a.sleeping && b.sleeping) return;
  const ignored = a.ignore.has(b);
  if (a.position.distanceTo(b.position) > a.bound + b.bound) {
    if (ignored) {
      a.ignore.delete(b);
      b.ignore.delete(a);
    }
    return;
  }
  let overlapping = false;
  a.world.forEach((ca, i) => {
    const ra = a.chains[i].radius;
    b.world.forEach((cb, j) => {
      const rb = b.chains[j].radius;
      for (let x = 0; x < ca.length - 1; x++) {
        for (let y = 0; y < cb.length - 1; y++) {
          const d2 = closestSegments(ca[x], ca[x + 1], cb[y], cb[y + 1], c1, c2);
          const reach = ra + rb;
          if (d2 >= reach * reach) continue;
          overlapping = true;
          if (ignored) continue;
          const d = Math.sqrt(d2);
          const n = d > 1e-6 ? new THREE.Vector3().subVectors(c2, c1).divideScalar(d) : new THREE.Vector3(0, 1, 0);
          const contact = new THREE.Vector3().copy(c1).addScaledVector(n, ra);
          resolveDynamic(a, b, contact, n, reach - d);
        }
      }
    });
  });
  if (ignored && !overlapping) {
    a.ignore.delete(b);
    b.ignore.delete(a);
  }
}

function resolveDynamic(a: RigidBody, b: RigidBody, contact: THREE.Vector3, n: THREE.Vector3, depth: number) {
  const va = a.pointVelocity(contact, new THREE.Vector3());
  const vb = b.pointVelocity(contact, new THREE.Vector3());
  const rel = vb.sub(va);
  const vn = rel.dot(n);
  const ka = a.sleeping ? 0 : a.inverseMassAt(contact, n);
  const kb = b.sleeping ? 0 : b.inverseMassAt(contact, n);
  if (vn < 0 && ka + kb > 0) {
    const jn = (-(1 + 0.1) * vn) / (ka + kb);
    const j = n.clone().multiplyScalar(jn);
    if (!b.sleeping) b.applyImpulse(j, contact);
    if (!a.sleeping) a.applyImpulse(j.negate(), contact);
    if (jn > 0.02) {
      a.wake();
      b.wake();
    }
  }
  // corrección de posición repartida por masa
  const wa = a.sleeping ? 0 : a.invMass;
  const wb = b.sleeping ? 0 : b.invMass;
  if (wa + wb > 0 && depth > SLOP) {
    const k = ((depth - SLOP) * 0.4) / (wa + wb);
    a.position.addScaledVector(n, -k * wa);
    b.position.addScaledVector(n, k * wb);
    a.updateMatrix();
    b.updateMatrix();
  }
}

/** Marca como encimados los cuerpos nuevos que arrancan tocándose (con cualquier otro). */
export function markInitialOverlaps(fresh: RigidBody[], all: RigidBody[]) {
  for (const a of fresh) {
    for (const b of all) {
      if (a === b || a.ignore.has(b)) continue;
      if (a.position.distanceTo(b.position) > a.bound + b.bound) continue;
      const touching = a.world.some((ca, i) =>
        b.world.some((cb, j) => chainContact(ca, a.chains[i].radius, cb, b.chains[j].radius) !== null),
      );
      if (touching) {
        a.ignore.add(b);
        b.ignore.add(a);
      }
    }
  }
}

/** Avanza todos los cuerpos `dt` segundos, en subpasos. */
export function stepBodies(bodies: RigidBody[], dt: number) {
  if (dt <= 0 || bodies.length === 0) return;
  const steps = Math.ceil(dt / MAX_STEP);
  const h = dt / steps;
  for (let s = 0; s < steps; s++) {
    for (const b of bodies) b.integrate(h);
    const touching = new Map<RigidBody, boolean>();
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) solvePair(bodies[i], bodies[j]);
      }
      for (const b of bodies) touching.set(b, b.solveGround() || touching.get(b) === true);
    }
    for (const b of bodies) b.settle(h, touching.get(b) === true);
  }
}

// ---------- Migas ----------

/**
 * Migas sueltas: partículas que rebotan en el plato y quedan ahí. Se guardan en
 * arreglos planos (un InstancedMesh las dibuja); cuando se llena, las nuevas
 * reemplazan a las más viejas.
 */
export class CrumbField {
  readonly capacity: number;
  count = 0;
  private next = 0;
  readonly position: Float32Array;
  readonly velocity: Float32Array;
  readonly rotation: Float32Array;
  /** Eje de giro por la velocidad angular (rad/s). */
  readonly spin: Float32Array;
  readonly scale: Float32Array;
  readonly resting: Uint8Array;
  /** Hubo cambios desde la última vez que se dibujaron. */
  dirty = false;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.position = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.rotation = new Float32Array(capacity * 4);
    this.spin = new Float32Array(capacity * 3);
    this.scale = new Float32Array(capacity * 3);
    this.resting = new Uint8Array(capacity);
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, size: number, rng: () => number) {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
    this.position.set([p.x, p.y, p.z], i * 3);
    this.velocity.set([v.x, v.y, v.z], i * 3);
    tmpQ.setFromEuler(new THREE.Euler(rng() * 6.28, rng() * 6.28, rng() * 6.28));
    this.rotation.set([tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w], i * 4);
    const w = 8 + rng() * 25;
    tmpV.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize().multiplyScalar(w);
    this.spin.set([tmpV.x, tmpV.y, tmpV.z], i * 3);
    this.scale.set([size * (0.7 + 0.6 * rng()), size * (0.7 + 0.6 * rng()), size * (0.7 + 0.6 * rng())], i * 3);
    this.resting[i] = 0;
    this.dirty = true;
  }

  step(dt: number) {
    if (dt <= 0) return;
    const n = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      if (this.resting[i]) continue;
      this.dirty = true;
      const k = i * 3;
      this.velocity[k + 1] -= GRAVITY * dt;
      for (let a = 0; a < 3; a++) this.position[k + a] += this.velocity[k + a] * dt;
      // giro
      tmpV.set(this.spin[k], this.spin[k + 1], this.spin[k + 2]);
      const angle = tmpV.length() * dt;
      if (angle > 1e-6) {
        tmpQ.setFromAxisAngle(tmpV.normalize(), angle);
        const q = new THREE.Quaternion().fromArray(this.rotation, i * 4).premultiply(tmpQ);
        q.toArray(this.rotation, i * 4);
      }
      // piso: rebota poco y se queda
      const radius = 0.009 * this.scale[k + 1];
      const groundY = plateSurface(this.position[k], this.position[k + 2], n);
      if (this.position[k + 1] < groundY + radius) {
        this.position[k + 1] = groundY + radius;
        if (this.velocity[k + 1] < 0) {
          this.velocity[k + 1] *= -0.3;
          this.velocity[k] *= 0.55;
          this.velocity[k + 2] *= 0.55;
          for (let a = 0; a < 3; a++) this.spin[k + a] *= 0.5;
        }
        const speed = Math.hypot(this.velocity[k], this.velocity[k + 1], this.velocity[k + 2]);
        if (speed < 0.08) this.resting[i] = 1;
      }
    }
  }

  /** Copia las migas al InstancedMesh (solo si cambió algo). */
  writeTo(mesh: THREE.InstancedMesh) {
    if (!this.dirty && mesh.count === this.count) return;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      p.fromArray(this.position, i * 3);
      tmpQ.fromArray(this.rotation, i * 4);
      s.fromArray(this.scale, i * 3);
      mesh.setMatrixAt(i, m.compose(p, tmpQ, s));
    }
    mesh.count = this.count;
    mesh.instanceMatrix.needsUpdate = true;
    this.dirty = false;
  }
}
