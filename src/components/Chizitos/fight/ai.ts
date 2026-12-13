import * as THREE from "three";
import { mulberry32, type Rng } from "../model/rng";
import type { Fighter, FighterController, FighterIntent } from "./fighter";

/**
 * IA por utilidad: cada tanto (su tiempo de reacción) puntúa las opciones y se
 * queda con la mejor.
 *
 * - Atacar: algún golpe listo, con el rival a su alcance y de frente. Los
 *   golpes más fuertes puntúan más.
 * - Acercarse: el rival está más lejos que el alcance de su mejor golpe.
 * - Retroceder: con poca vida (y menos que el rival), recién golpeado o
 *   demasiado encima. Contra el borde del plato, no.
 * - Rodear: un poco al azar, para que no sea un ida y vuelta en línea recta.
 *
 * Cada IA tiene su carácter (agresividad, reflejos) sacado de la seed.
 */

type Plan = "acercarse" | "atacar" | "retroceder" | "rodear";

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class UtilityAI implements FighterController {
  private readonly rng: Rng;
  private readonly aggression: number;
  private readonly reaction: number;
  private think = 0;
  private plan: Plan = "acercarse";
  private chosen: number | null = null;
  private strafe = 1;
  private lastHits = 0;
  private flinch = 0;
  /** Tiempo acercándose sin poder pegar (trabado contra el otro). */
  private stuck = 0;
  private lastDistance = Infinity;

  constructor(seed: number) {
    this.rng = mulberry32(seed);
    this.aggression = 0.35 + 0.5 * this.rng();
    this.reaction = 0.12 + 0.12 * this.rng();
    this.strafe = this.rng() < 0.5 ? 1 : -1;
  }

  decide(self: Fighter, foe: Fighter | null, dt: number): FighterIntent {
    if (!foe) return { forward: 0, turn: 0, attack: null };
    const dx = foe.position.x - self.position.x;
    const dz = foe.position.z - self.position.z;
    // del centro propio a la superficie del cuerpo del rival (un gusano largo no es un círculo)
    const distance = foe.gapFrom(self.position);
    const diff = wrap(Math.atan2(dx, dz) - self.yaw);
    const facing = THREE.MathUtils.clamp(diff * 2.5, -1, 1);

    if (self.hitsTaken !== this.lastHits) {
      this.lastHits = self.hitsTaken;
      this.flinch = 0.5;
      this.think = Math.min(this.think, 0.05);
    }
    this.flinch = Math.max(0, this.flinch - dt);

    // tirando un golpe: solo sigue al rival mientras carga
    if (self.active) {
      this.stuck = 0;
      return { forward: 0, turn: facing, attack: null };
    }

    // trabado: quiere acercarse pero no avanza (algo del otro se lo impide)
    if (this.plan === "acercarse" && distance > this.lastDistance - 0.02 * dt) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    this.lastDistance = distance;
    if (this.stuck > 1.5 && self.cooldown <= 0 && self.stun <= 0 && Math.abs(diff) < 0.6 && self.moves.length) {
      // pega con lo que más llega: le dará a lo que esté en el medio
      this.stuck = 0;
      let longest = 0;
      self.moves.forEach((m, i) => {
        if (m.reach > self.moves[longest].reach) longest = i;
      });
      return { forward: 0, turn: facing, attack: longest };
    }

    this.think -= dt;
    if (this.think <= 0) {
      this.think = this.reaction + 0.12 * this.rng();
      this.choose(self, foe, distance, diff);
    }

    switch (this.plan) {
      case "atacar": {
        const attack = this.chosen;
        this.plan = "acercarse";
        this.chosen = null;
        return { forward: 0, turn: facing, attack };
      }
      case "acercarse":
        return { forward: Math.abs(diff) < 0.8 ? 1 : 0.2, turn: facing, attack: null };
      case "retroceder":
        return { forward: -1, turn: facing, attack: null };
      case "rodear":
        return {
          forward: 0.6,
          turn: THREE.MathUtils.clamp((diff + this.strafe * 0.9) * 2.5, -1, 1),
          attack: null,
        };
    }
  }

  private choose(self: Fighter, foe: Fighter, distance: number, diff: number) {
    const moves = self.moves;
    const maxPower = moves.reduce((m, mv) => Math.max(m, mv.attack.power), 1e-6);
    // golpe listo y al alcance
    let best: number | null = null;
    let bestScore = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const inRange = distance <= m.reach;
      const aligned = m.spin || Math.abs(diff) < 0.45;
      if (!inRange || !aligned) continue;
      const score = (0.5 + 0.5 * (m.attack.power / maxPower)) * (0.75 + 0.5 * this.rng());
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    const ready = self.cooldown <= 0 && self.stun <= 0;
    const preferred = 0.8 * moves.reduce((m, mv) => Math.max(m, mv.reach), 0.15);
    const health = self.health();
    const foeHealth = foe.health();
    const edge = Math.hypot(self.position.x, self.position.z);

    const utility: Record<Plan, number> = {
      atacar: best !== null && ready ? 0.7 + 0.4 * this.aggression : 0,
      acercarse: distance > preferred ? Math.min(1, (distance - preferred) / 0.4) * (0.6 + 0.4 * this.aggression) : 0,
      retroceder:
        (health < 0.4 && health < foeHealth ? 0.55 : 0) +
        (this.flinch > 0 ? 0.35 * (1 - this.aggression) : 0) +
        (distance < preferred * 0.5 ? 0.4 : 0),
      rodear: 0.1 + 0.2 * this.rng() + (distance <= preferred && !ready ? 0.25 : 0),
    };
    // contra el borde, retroceder es caerse del plato
    if (edge > 0.9) {
      utility.retroceder *= 0.2;
      utility.rodear += 0.3;
    }

    let plan: Plan = "acercarse";
    for (const p of Object.keys(utility) as Plan[]) if (utility[p] > utility[plan]) plan = p;
    this.plan = plan;
    this.chosen = plan === "atacar" ? best : null;
    if (this.rng() < 0.15) this.strafe = -this.strafe;
  }
}

/** Sin decisiones: se queda quieto (intro, festejo). */
export const IDLE_CONTROLLER: FighterController = {
  decide: () => ({ forward: 0, turn: 0, attack: null }),
};
