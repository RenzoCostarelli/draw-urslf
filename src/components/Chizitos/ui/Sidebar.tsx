import type { ReactNode } from "react";
import { Divider, IconButton } from "./controls";
import { IconAnatomy, IconCollapse, IconDesign, IconFight, IconFree, IconMenu, IconPencil, IconPieces } from "./icons";

export type Mode = "diseno" | "libre" | "pelear" | "anatomia" | "piezas";

const MODES: { id: Mode; label: string; icon: ReactNode; dev?: boolean }[] = [
  { id: "diseno", label: "Diseño", icon: <IconDesign /> },
  { id: "libre", label: "Modo libre", icon: <IconFree /> },
  { id: "pelear", label: "Pelear", icon: <IconFight /> },
  { id: "anatomia", label: "Anatomía", icon: <IconAnatomy />, dev: true },
  { id: "piezas", label: "Piezas", icon: <IconPieces />, dev: true },
];

/** Anatomía y Piezas son herramientas de desarrollo: publicadas no aparecen. */
const SHOW_DEV_MODES = import.meta.env.DEV;

export function ModeSelector({
  mode,
  onMode,
  disabled = {},
}: {
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** Modos que no se pueden abrir, con el motivo (va en el tooltip). */
  disabled?: Partial<Record<Mode, string>>;
}) {
  const button = (m: (typeof MODES)[number]) => (
    <button
      key={m.id}
      type="button"
      onClick={() => onMode(m.id)}
      disabled={!!disabled[m.id]}
      title={disabled[m.id]}
      aria-pressed={mode === m.id}
      className={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        mode === m.id ? "bg-neutral-900 text-white shadow" : "text-neutral-800 enabled:hover:bg-white/80"
      }`}
    >
      {m.icon}
      {m.label}
    </button>
  );
  return (
    <nav aria-label="Modo" className="space-y-1">
      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/50 p-1">{MODES.filter((m) => !m.dev).map(button)}</div>
      {SHOW_DEV_MODES && (
        <div className="grid grid-cols-3 gap-1 rounded-2xl border border-dashed border-neutral-900/20 p-1">
          {MODES.filter((m) => m.dev).map(button)}
          <span className="self-center text-center text-[10px] leading-tight text-neutral-500">solo en desarrollo</span>
        </div>
      )}
    </nav>
  );
}

interface SidebarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** En pantallas chicas, abierta va encima de la escena (con un fondo que la cierra). */
  overlay: boolean;
  /** Arriba del panel abierto: el selector de modo. */
  header: ReactNode;
  /** Lo del modo actual, con todo. */
  children: ReactNode;
  /** Cerrada: lo más usado del modo, solo íconos. */
  rail: ReactNode;
  /** Título de la barra abierta: el nombre del muñeco. */
  title: string;
  /** Click en el título: cambiar el nombre. */
  onRename: () => void;
}

/**
 * Barra de la izquierda. Abierta: el selector de modo y todo lo del modo.
 * Cerrada: un riel angosto de íconos con lo que más se usa (las piezas del
 * constructor, los golpes del modo libre), para dejar la escena libre. En
 * celulares arranca cerrada y se abre encima de la escena.
 */
export default function Sidebar({ open, onOpenChange, overlay, header, children, rail, title, onRename }: SidebarProps) {
  // nunca más alta que la escena: lo que no entra se scrollea adentro
  const place = "absolute top-2 left-2 z-30 max-h-[calc(100%-1rem)] md:top-3 md:left-3 md:max-h-[calc(100%-1.5rem)]";

  if (!open) {
    return (
      <aside
        aria-label="Herramientas"
        className={`${place} flex w-14 flex-col items-center gap-1 overflow-y-auto rounded-2xl bg-white/60 p-1.5 shadow-sm backdrop-blur-md [scrollbar-width:none]`}
      >
        <IconButton label="Abrir el menú" onClick={() => onOpenChange(true)}>
          <IconMenu />
        </IconButton>
        {rail && <Divider />}
        {rail}
      </aside>
    );
  }

  return (
    <>
      {overlay && (
        <button
          type="button"
          aria-label="Cerrar el menú"
          className="absolute inset-0 z-20 cursor-default bg-neutral-900/15"
          onClick={() => onOpenChange(false)}
        />
      )}
      <aside
        aria-label="Herramientas"
        className={`${place} flex w-[min(17rem,calc(100%-1rem))] flex-col rounded-2xl bg-white/75 shadow-lg backdrop-blur-md md:w-64`}
      >
        <div className="flex items-center justify-between gap-1 py-1 pr-1 pl-2">
          {/* el nombre del muñeco es el título: click para cambiarlo */}
          <button
            type="button"
            onClick={onRename}
            title="Cambiar el nombre"
            className="group flex min-w-0 items-center gap-1.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/80"
          >
            <span className="truncate text-base font-semibold tracking-tight text-neutral-900">{title}</span>
            <span className="shrink-0 text-neutral-500 transition-colors group-hover:text-neutral-900">
              <IconPencil />
            </span>
          </button>
          <IconButton label="Cerrar el menú" onClick={() => onOpenChange(false)}>
            <IconCollapse />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3 [scrollbar-color:rgb(0_0_0/0.2)_transparent] [scrollbar-width:thin]">
          {header}
          {children}
        </div>
      </aside>
    </>
  );
}
