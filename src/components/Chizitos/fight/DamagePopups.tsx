import { Html } from "@react-three/drei";
import gsap from "gsap";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Vec3 } from "../model/design";
import { healthColor } from "./healthColor";
import type { FightSim } from "./sim";

/**
 * Daño de cada golpe, en el lugar del golpe: el número salta sobre el punto de
 * impacto, sube y se apaga. Es HTML pegado a un punto 3D (sigue a la cámara).
 * Más grande y más rojo cuanto más fuerte fue.
 */

interface Popup {
  key: number;
  at: Vec3;
  /** Fracción de la vida que perdió el golpeado. */
  amount: number;
}

/** Menos que esto (fracción de la vida) no se muestra: un roce. */
const MIN_SHOWN = 0.004;
/** Lo que dura cada número en pantalla (s). */
const LIFETIME = 1.4;
/** Un golpe "muy fuerte" (para el tamaño y el color). */
const HEAVY = 0.15;
/** El número arranca un poco arriba del impacto, para no tapar la pieza. */
const LIFT = 0.12;

function DamageNumber({ amount }: { amount: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const heavy = Math.min(amount / HEAVY, 1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const drift = (Math.random() - 0.5) * 24;
    const tl = gsap
      .timeline()
      .fromTo(
        el,
        { opacity: 0, scale: 0.4 + 0.3 * heavy, y: 6 },
        { opacity: 1, scale: 1 + 0.45 * heavy, y: 0, duration: 0.16, ease: "back.out(3)" },
      )
      .to(el, { scale: 1, duration: 0.2, ease: "power2.out" })
      .to(el, { y: -34, x: drift, opacity: 0, duration: 0.6, ease: "power2.in" }, 0.7);
    return () => void tl.kill();
  }, [heavy]);
  return (
    <span
      ref={ref}
      className="pointer-events-none block text-2xl font-black tracking-tight whitespace-nowrap tabular-nums opacity-0 drop-shadow-[0_2px_3px_rgba(40,15,0,0.55)] select-none sm:text-3xl"
      style={{ color: healthColor(0.5 - 0.5 * heavy), WebkitTextStroke: "1px rgba(255,255,255,0.85)" }}
    >
      −{Math.max(1, Math.round(amount * 100))}
    </span>
  );
}

export default function DamagePopups({ sim }: { sim: FightSim }) {
  const [popups, setPopups] = useState<Popup[]>([]);

  useEffect(() => {
    let health: [number, number] = sim.health();
    let key = 0;
    const timers = new Set<number>();
    const unsubscribe = sim.subscribe((e) => {
      // las piezas cambiaron (un golpe o el muñeco de práctica que vuelve): la vida al día
      if (e.type === "pieces") health = sim.health();
      if (e.type !== "hit") return;
      const victim = e.attacker === 0 ? 1 : 0;
      const lost = health[victim] - e.health[victim];
      health = e.health;
      if (lost <= MIN_SHOWN) return;
      const popup: Popup = { key: ++key, at: [e.at[0], e.at[1] + LIFT, e.at[2]], amount: lost };
      setPopups((list) => [...list, popup]);
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setPopups((list) => list.filter((p) => p !== popup));
      }, LIFETIME * 1000);
      timers.add(timer);
    });
    return () => {
      unsubscribe();
      timers.forEach((t) => window.clearTimeout(t));
      setPopups([]);
    };
  }, [sim]);

  return (
    <>
      {popups.map((p) => (
        <Html key={p.key} position={p.at} center zIndexRange={[15, 10]} style={{ pointerEvents: "none" }}>
          <DamageNumber amount={p.amount} />
        </Html>
      ))}
    </>
  );
}
