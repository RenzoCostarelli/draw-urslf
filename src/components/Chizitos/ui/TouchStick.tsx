import { useRef, type PointerEvent } from "react";

/** Recorrido del pulgar desde el centro (px). */
const TRAVEL = 40;
/** Zona muerta: un pulgar apoyado sin querer no mueve al muñeco. */
const DEAD = 0.18;

/**
 * Joystick para pantallas táctiles: arriba avanza, abajo retrocede, a los
 * costados gira (como WASD). Escribe en `onChange` sin re-render: el pulgar se
 * mueve por estilo.
 */
export default function TouchStick({ onChange }: { onChange: (forward: number, turn: number) => void }) {
  const base = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  const move = (x: number, y: number) => {
    const rect = base.current!.getBoundingClientRect();
    let dx = x - (rect.left + rect.width / 2);
    let dy = y - (rect.top + rect.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > TRAVEL) {
      dx *= TRAVEL / len;
      dy *= TRAVEL / len;
    }
    thumb.current!.style.transform = `translate(${dx}px, ${dy}px)`;
    const forward = -dy / TRAVEL;
    // girar a la izquierda es positivo
    const turn = -dx / TRAVEL;
    onChange(Math.abs(forward) < DEAD ? 0 : forward, Math.abs(turn) < DEAD ? 0 : turn);
  };

  const end = (e: PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    thumb.current!.style.transform = "";
    onChange(0, 0);
  };

  return (
    <div
      ref={base}
      role="presentation"
      className="relative h-28 w-28 touch-none rounded-full bg-white/35 ring-1 ring-white/70 backdrop-blur-sm select-none"
      onPointerDown={(e) => {
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointer.current === e.pointerId) move(e.clientX, e.clientY);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div
        ref={thumb}
        className="pointer-events-none absolute top-1/2 left-1/2 -mt-6 -ml-6 h-12 w-12 rounded-full bg-white/90 shadow-md"
      />
    </div>
  );
}
