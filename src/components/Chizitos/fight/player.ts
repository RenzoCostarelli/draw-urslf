import * as THREE from "three";
import type { AttackKind } from "../model/anatomy";
import type { DollMotor, MotorInput } from "../rig/motor";
import type { Fighter, FighterController, FighterIntent } from "./fighter";
import type { Move } from "./moves";

/**
 * El jugador maneja su muñeco (modo libre): WASD o flechas (o el joystick en
 * pantallas táctiles) para caminar, las teclas 1 a n eligen el golpe y la E
 * (o un toque) lo tira. Sin tocar nada, puede pasear solo.
 *
 * Es un `FighterController`, igual que la IA: el día que el jugador pelee, se
 * enchufa en `FightSim` sin cambiar nada más.
 */

const KEYS = {
  forward: ["w", "arrowup"],
  back: ["s", "arrowdown"],
  left: ["a", "arrowleft"],
  right: ["d", "arrowright"],
};

/** Teclas que mueven al muñeco (se las saca al navegador para que no haga scroll). */
export const WALK_KEYS = new Set(Object.values(KEYS).flat());

/** Un golpe pedido mientras termina el golpe anterior se guarda este tiempo (s). */
const BUFFER = 0.5;

const clamp = THREE.MathUtils.clamp;

export class PlayerController implements FighterController {
  readonly keys = new Set<string>();
  /**
   * Joystick táctil: hacia dónde empuja el pulgar en pantalla (x a la derecha,
   * y hacia arriba, largo hasta 1). Es relativo a la cámara: el muñeco gira
   * hacia ese lado y camina (no es un control de tanque como WASD).
   */
  readonly stick = { x: 0, y: 0 };
  /** Hacia dónde mira la cámara sobre el piso (x, z normalizado): lo pone la escena en cada cuadro. */
  readonly view = { x: 0, z: -1 };
  autoWalk = false;
  /** Golpe elegido (índice en `fighter.moves`). */
  selected = 0;
  private pending: number | null = null;
  private pendingAge = 0;
  private readonly wander = { target: null as THREE.Vector3 | null, time: 0 };

  select(index: number) {
    this.selected = index;
  }

  setAutoWalk(on: boolean) {
    this.autoWalk = on;
  }

  /** Joystick táctil: dirección en pantalla, x a la derecha e y hacia arriba (sin tocar: 0, 0). */
  setStick(x: number, y: number) {
    this.stick.x = x;
    this.stick.y = y;
  }

  /** Hacia dónde mira la cámara (cualquier vector; se usa su proyección sobre el piso). */
  setView(x: number, z: number) {
    const len = Math.hypot(x, z);
    if (len < 1e-6) return;
    this.view.x = x / len;
    this.view.z = z / len;
  }

  /** Tira el golpe elegido (o el que se pida). */
  strike(index = this.selected) {
    this.pending = index;
    this.pendingAge = 0;
  }

  /** Suelta todo (al perder el foco o cambiar de muñeco). */
  release() {
    this.keys.clear();
    this.stick.x = 0;
    this.stick.y = 0;
    this.pending = null;
  }

  decide(self: Fighter, _foe: Fighter | null, dt: number): FighterIntent {
    const has = (list: string[]) => list.some((k) => this.keys.has(k));
    let forward = clamp((has(KEYS.forward) ? 1 : 0) - (has(KEYS.back) ? 1 : 0), -1, 1);
    let turn = clamp((has(KEYS.left) ? 1 : 0) - (has(KEYS.right) ? 1 : 0), -1, 1);
    if (forward === 0 && turn === 0 && (this.stick.x !== 0 || this.stick.y !== 0)) ({ forward, turn } = this.stickInput(self.motor));
    if (this.autoWalk && forward === 0 && turn === 0) ({ forward, turn } = wanderInput(self.motor, this.wander, dt));

    let attack: number | null = null;
    if (this.pending !== null) {
      this.pendingAge += dt;
      if (this.pendingAge > BUFFER || this.pending >= self.moves.length) this.pending = null;
      else if (!self.active && self.cooldown <= 0 && self.stun <= 0 && self.standing()) {
        attack = this.pending;
        this.pending = null;
      }
    }
    return { forward, turn, attack };
  }

  /**
   * Joystick relativo a la cámara: arriba es "hacia adentro de la pantalla",
   * a la derecha es la derecha de la cámara. El muñeco gira hacia esa
   * dirección y camina; si tiene que darse vuelta, casi no avanza hasta mirar
   * para ese lado (no camina para atrás).
   */
  private stickInput(motor: DollMotor): MotorInput {
    const { x, y } = this.stick;
    const amount = Math.min(Math.hypot(x, y), 1);
    // la derecha de la cámara sobre el piso
    const rx = -this.view.z;
    const rz = this.view.x;
    const dx = rx * x + this.view.x * y;
    const dz = rz * x + this.view.z * y;
    let diff = Math.atan2(dx, dz) - motor.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    return {
      turn: clamp(diff * 2.5, -1, 1),
      // de frente, todo lo que empuja el pulgar; de costado o de espaldas, gira casi en el lugar
      forward: amount * clamp((Math.cos(diff) + 0.2) / 1.2, 0.1, 1),
    };
  }
}

/** Paseo automático: elige un punto del plato, va hacia él y elige otro. */
function wanderInput(motor: DollMotor, state: { target: THREE.Vector3 | null; time: number }, dt: number): MotorInput {
  state.time += dt;
  const dx = (state.target?.x ?? 0) - motor.position.x;
  const dz = (state.target?.z ?? 0) - motor.position.z;
  if (!state.target || Math.hypot(dx, dz) < 0.15 || state.time > 9) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.25 + Math.random() * 0.65;
    state.target = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    state.time = 0;
  }
  let diff = Math.atan2(dx, dz) - motor.yaw;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  return {
    turn: clamp(diff * 2.5, -1, 1),
    forward: Math.abs(diff) < 1 ? 1 : 0.15,
  };
}

export const MOVE_NAMES: Record<AttackKind, string> = {
  piña: "Piña",
  mazazo: "Mazazo",
  cabezazo: "Cabezazo",
  coletazo: "Coletazo",
  patada: "Patada",
  embestida: "Embestida",
};

/**
 * Nombre de cada golpe para la lista del modo libre. Si hay dos del mismo tipo,
 * dice de qué lado del muñeco sale (su izquierda es +X: mira a +Z); si aun así
 * se repiten, van numerados.
 */
export function moveLabels(moves: Move[], center: THREE.Vector3): string[] {
  const base = moves.map((m) => MOVE_NAMES[m.kind]);
  const sided = moves.map((m, i) => {
    if (base.filter((b) => b === base[i]).length < 2) return base[i];
    const x = m.pivot.x - center.x;
    return `${base[i]} (${x > 0.02 ? "izq." : x < -0.02 ? "der." : "medio"})`;
  });
  return sided.map((label, i) => {
    if (sided.filter((l) => l === label).length < 2) return label;
    return `${label} ${sided.slice(0, i + 1).filter((l) => l === label).length}`;
  });
}
