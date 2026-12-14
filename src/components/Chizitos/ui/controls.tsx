import type { ReactNode } from "react";

/** Botón cuadrado con un ícono (44 px: cómodo para el dedo). El nombre va en el tooltip y para lectores de pantalla. */
export function IconButton({
  label,
  shortcut,
  onClick,
  active,
  toggle,
  disabled,
  compact,
  children,
}: {
  label: string;
  shortcut?: string;
  onClick: () => void;
  /** Resaltado (herramienta elegida o interruptor prendido). */
  active?: boolean;
  /** Es un interruptor: avisa si está prendido. */
  toggle?: boolean;
  disabled?: boolean;
  /** En celulares, 36 px en vez de 44 (barras con muchos botones). */
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={toggle ? !!active : undefined}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={`grid shrink-0 place-items-center rounded-xl transition-colors disabled:opacity-30 ${
        compact ? "h-9 w-9 md:h-11 md:w-11" : "h-11 w-11"
      } ${
        active ? "bg-neutral-900 text-white shadow" : "text-neutral-800 hover:bg-white/80"
      }`}
    >
      {children}
    </button>
  );
}

/** Botón de texto (con ícono opcional). */
export function Button({
  onClick,
  children,
  icon,
  primary,
  active,
  disabled,
  className = "",
}: {
  onClick: () => void;
  children: ReactNode;
  icon?: ReactNode;
  primary?: boolean;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const look = primary
    ? "bg-neutral-900 text-white hover:bg-neutral-700"
    : active
      ? "bg-white text-neutral-900 shadow ring-1 ring-neutral-900/15"
      : "bg-white/60 text-neutral-800 hover:bg-white";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors disabled:opacity-35 ${look} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

/** Bloque del panel con su título (y algo a la derecha, como un contador). */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">{title}</h3>
        {aside && <span className="text-[11px] text-neutral-500 tabular-nums">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

export const Divider = ({ vertical }: { vertical?: boolean }) =>
  vertical ? <span className="mx-0.5 h-8 w-px shrink-0 self-center bg-neutral-900/15" /> : <span className="my-0.5 h-px w-8 shrink-0 bg-neutral-900/15" />;

/** Texto de ayuda chico. */
export const Hint = ({ children }: { children: ReactNode }) => <p className="text-xs leading-snug text-neutral-600">{children}</p>;
