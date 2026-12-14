import gsap from "gsap";
import { useLayoutEffect, useRef } from "react";
import { healthColor } from "./healthColor";
import type { EndReason, IntroStep } from "./sim";

export interface Callout {
  text: string;
  /** Cambia en cada aviso nuevo (dispara la animación). */
  key: number;
  big?: boolean;
}

/** Paso de la presentación que se está mostrando ("go": arrancó la pelea, se van los carteles). */
export type HudIntro = IntroStep | "go" | null;

interface FightHudProps {
  names: [string, string];
  /** Cómo anda y qué golpes tiene cada uno (carteles de la presentación). */
  subtitles: [string, string];
  health: [number, number];
  callout: Callout | null;
  result: { winner: 0 | 1 | null; reason: EndReason } | null;
  intro: HudIntro;
  onRematch: () => void;
  onNewRival: () => void;
}

const REASON: Record<EndReason, string> = {
  ko: "por KO",
  afuera: "lo sacó del plato",
  puntos: "por puntos",
};

/** Color de cada luchador en los carteles de la presentación. */
const COLORS = ["#f2b632", "#e8664f"];

/**
 * Vida: el mismo color para los dos, de verde a rojo según baja. Lo que se
 * perdió en un golpe queda claro un momento y después se vacía. El número del
 * daño sale en el lugar del golpe (DamagePopups, dentro de la escena).
 */
function HealthBar({ name, value, side }: { name: string; value: number; side: 0 | 1 }) {
  const right = side === 1;
  const width = `${Math.round(value * 100)}%`;
  return (
    <div className={`flex min-w-0 max-w-56 flex-1 flex-col gap-1 ${right ? "items-end" : "items-start"}`}>
      <span className="max-w-full truncate text-xs font-semibold text-neutral-900 drop-shadow-[0_1px_0_rgba(255,255,255,0.6)] sm:text-sm">
        {name}
      </span>
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/60 shadow-inner backdrop-blur-sm">
        {/* lo que se perdió queda claro un momento y después se vacía */}
        <div
          className={`absolute inset-y-0 rounded-full bg-white transition-[width] delay-300 duration-700 ease-in-out ${right ? "right-0" : "left-0"}`}
          style={{ width }}
        />
        <div
          className={`absolute inset-y-0 rounded-full transition-[width,background-color] duration-150 ease-out ${right ? "right-0" : "left-0"}`}
          style={{ width, background: healthColor(value) }}
        />
      </div>
    </div>
  );
}

/** Cartel de un luchador en la presentación. */
function IntroCard({ name, subtitle, side, cardRef }: { name: string; subtitle: string; side: 0 | 1; cardRef: React.Ref<HTMLDivElement> }) {
  return (
    <div
      ref={cardRef}
      className={`flex max-w-[42%] min-w-0 flex-col rounded-2xl bg-white/85 px-3 py-2 opacity-0 shadow-lg backdrop-blur-md sm:max-w-72 sm:px-5 sm:py-3 ${side === 1 ? "items-end text-right" : "items-start"}`}
      style={{ borderBottom: `4px solid ${COLORS[side]}` }}
    >
      <span className="max-w-full truncate text-lg font-black tracking-tight text-neutral-900 sm:text-2xl">{name}</span>
      <span className="text-xs text-neutral-600 sm:text-sm">{subtitle}</span>
    </div>
  );
}

/**
 * Vida de los dos, presentación (carteles y VS), avisos de los golpes y el
 * resultado. Las transiciones son de GSAP con el mismo vocabulario que la
 * escena: `power2.out` para entrar, `power2.in` para salir, `power3.out` para
 * los golpes de efecto (el VS, los avisos).
 */
export default function FightHud({ names, subtitles, health, callout, result, intro, onRematch, onNewRival }: FightHudProps) {
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const vs = useRef<HTMLSpanElement>(null);
  const calloutRef = useRef<HTMLParagraphElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // presentación: cada paso agrega lo suyo; al arrancar la pelea se van todos
  useLayoutEffect(() => {
    const cards = [left.current, right.current, vs.current];
    if (cards.some((c) => !c)) return;
    const [l, r, v] = cards as HTMLElement[];
    const enter = (el: HTMLElement, from: number) =>
      gsap.fromTo(el, { x: from, opacity: 0 }, { x: 0, opacity: 1, duration: 0.5, ease: "power2.out", overwrite: true });
    const shown = (el: HTMLElement) => Number(gsap.getProperty(el, "opacity")) > 0.5;
    // la vida aparece recién cuando arranca la pelea
    if (bars.current) {
      if (intro === "go") gsap.fromTo(bars.current, { y: -12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: "power2.out", delay: 0.15 });
      else gsap.set(bars.current, { opacity: 0 });
    }
    if (intro === null) gsap.set(cards, { opacity: 0, x: 0, y: 0, scale: 1 });
    else if (intro === "a") enter(l, -70);
    else if (intro === "b") {
      enter(r, 70);
      gsap.to(l, { opacity: 0.75, duration: 0.4, ease: "power2.out" });
    } else if (intro === "vs") {
      // en la presentación corta, los carteles entran recién acá
      if (!shown(l)) enter(l, -70);
      if (!shown(r)) enter(r, 70);
      gsap.to(l, { opacity: 1, duration: 0.3 });
      gsap.fromTo(v, { scale: 2.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: "power3.out", overwrite: true });
    } else {
      gsap.to(cards, { opacity: 0, y: -14, duration: 0.35, ease: "power2.in", stagger: 0.04, overwrite: true });
    }
  }, [intro]);
  useLayoutEffect(() => () => gsap.killTweensOf([left.current, right.current, vs.current, bars.current]), []);

  // aviso de golpe: entra grande y se va
  useLayoutEffect(() => {
    const el = calloutRef.current;
    if (!el || !callout) return;
    const tl = gsap
      .timeline()
      .fromTo(el, { scale: 1.5, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.18, ease: "power3.out" })
      .to(el, { opacity: 0, scale: 0.96, duration: 0.3, ease: "power2.in" }, callout.big ? 1.5 : 0.8);
    return () => void tl.kill();
  }, [callout]);

  // resultado: baja un poco y aparece
  useLayoutEffect(() => {
    const el = resultRef.current;
    if (!el || !result) return;
    const tween = gsap.fromTo(
      el,
      { y: -14, opacity: 0, scale: 0.96 },
      { y: 0, opacity: 1, scale: 1, duration: 0.45, delay: 0.5, ease: "power2.out" },
    );
    return () => void tween.kill();
  }, [result]);

  return (
    <>
      {/* en celulares deja lugar a «Terminar pelea» y el sonido, arriba a la izquierda */}
      <div
        ref={bars}
        className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center gap-3 pr-3 pl-[6.75rem] opacity-0 sm:top-6 sm:gap-10 md:px-4"
      >
        <HealthBar name={names[0]} value={health[0]} side={0} />
        <span className="self-end pb-0.5 text-xs font-bold tracking-widest text-neutral-800/70">VS</span>
        <HealthBar name={names[1]} value={health[1]} side={1} />
      </div>

      {/* Presentación */}
      <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 flex items-center justify-center gap-2 px-3 sm:bottom-16 sm:gap-6 sm:px-6">
        <IntroCard name={names[0]} subtitle={subtitles[0]} side={0} cardRef={left} />
        <span
          ref={vs}
          className="text-4xl font-black tracking-tighter text-white opacity-0 drop-shadow-[0_3px_8px_rgba(60,30,0,0.5)] sm:text-6xl"
        >
          VS
        </span>
        <IntroCard name={names[1]} subtitle={subtitles[1]} side={1} cardRef={right} />
      </div>

      {callout && (
        <div className="pointer-events-none absolute inset-x-0 top-[38%] z-10 flex justify-center px-4">
          <p
            key={callout.key}
            ref={calloutRef}
            className={`text-center font-black tracking-tight text-white opacity-0 drop-shadow-[0_2px_6px_rgba(60,30,0,0.45)] ${
              callout.big ? "text-5xl sm:text-6xl" : "text-2xl sm:text-3xl"
            }`}
          >
            {callout.text}
          </p>
        </div>
      )}

      {result && (
        // arriba, debajo de la vida: no tapa lo que quedó sobre el plato
        <div className="absolute inset-x-0 top-20 z-10 flex justify-center pr-3 pl-[6.75rem] sm:top-24 md:px-4">
          <div
            ref={resultRef}
            className="flex flex-col items-center gap-2 rounded-2xl bg-white/85 p-3 text-center opacity-0 shadow-lg backdrop-blur-md sm:flex-row sm:gap-4 sm:py-2.5 sm:pr-2.5 sm:pl-5 sm:text-left"
          >
            <p className="text-base font-semibold text-neutral-900 sm:text-lg">
              {result.winner === null ? "Empate" : `Ganó ${names[result.winner]}`}
              <span className="font-normal text-neutral-600"> · {result.winner === null ? "por puntos" : REASON[result.reason]}</span>
            </p>
            <div className="flex gap-2">
              <button
                onClick={onRematch}
                className="rounded-full bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700"
              >
                Revancha
              </button>
              <button
                onClick={onNewRival}
                className="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-neutral-900 ring-1 ring-neutral-900/10 hover:bg-neutral-100"
              >
                Otro rival
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
