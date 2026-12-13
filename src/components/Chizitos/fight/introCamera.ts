import gsap from "gsap";
import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import type { Fighter } from "./fighter";
import type { FightSim } from "./sim";

/**
 * Cámara de la presentación: un primer plano de tres cuartos de cada muñeco,
 * de frente (el primero mira a +X, el segundo a −X), un poco bajo para que se
 * vean heroicos, y al "VS" se abre hasta encuadrar a los dos y termina en el
 * ángulo que tenía el usuario. Se deriva del tiempo de la simulación con los
 * easings de GSAP aplicados al leer (no hay tweens que pelear con la cámara).
 */

export interface CameraShot {
  target: THREE.Vector3;
  distance: number;
  /** Ángulos de THREE.Spherical: theta alrededor de Y desde +Z, phi desde +Y. */
  theta: number;
  phi: number;
}

const inOut = gsap.parseEase("power2.inOut");
const out = gsap.parseEase("power2.out");
const out3 = gsap.parseEase("power3.out");
const clamp01 = (v: number) => THREE.MathUtils.clamp(v, 0, 1);
const lerp = THREE.MathUtils.lerp;

/** Ángulo bajo de los primeros planos (≈ 9° sobre el horizonte). */
const LOW_PHI = 1.41;

function closeUp(f: Fighter, theta: number): CameraShot {
  const h = Math.max(f.anatomy.height, 0.3);
  // ocupa algo más de la mitad del alto: entre la vida (arriba) y el cartel (abajo)
  const target = new THREE.Vector3(f.position.x, PLATE_FLOOR_Y + h * 0.55, f.position.z);
  return { target, distance: THREE.MathUtils.clamp(h * 3.5, 1.9, 4.5), theta, phi: LOW_PHI };
}

function mix(a: CameraShot, b: CameraShot, k: number): CameraShot {
  return {
    target: a.target.clone().lerp(b.target, k),
    distance: lerp(a.distance, b.distance, k),
    // por el camino corto: si venía mirando desde atrás, no da la vuelta entera
    theta: a.theta + Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta)) * k,
    phi: lerp(a.phi, b.phi, k),
  };
}

/**
 * Encuadre de la presentación en el tiempo actual de `sim`. `start` es la
 * cámara al empezar (entra desde ahí) y `wide` el encuadre de la pelea con el
 * ángulo del usuario (termina ahí).
 */
export function introShot(sim: FightSim, start: CameraShot, wide: CameraShot): CameraShot {
  const { a, b, vs, go } = sim.intro;
  const t = sim.time;
  const [fa, fb] = sim.fighters;
  // tres cuartos de frente, con una deriva lenta para que no quede quieto
  const onA = closeUp(fa, lerp(0.8, 0.62, clamp01((t - a) / (b - a))));
  onA.distance *= lerp(1.12, 1, out3(clamp01((t - a) / (b - a))));
  const onB = closeUp(fb, lerp(-0.62, -0.76, clamp01((t - b) / (vs - b))));

  if (t < b) return mix(start, onA, out(clamp01((t - a + 0.15) / 0.55)));
  if (t < vs) return mix(onA, onB, inOut(clamp01((t - b) / 0.65)));
  return mix(onB, wide, out3(clamp01((t - vs) / (go - vs))));
}
