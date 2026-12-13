import type { ReactNode } from "react";
import { CHIZITO_ORDER, CHIZITO_TYPES, PALITO_ORDER, PALITO_TYPES, type ChizitoTypeId, type PalitoTypeId } from "../model/catalog";
import { PRESETS } from "../model/presets";
import type { BuilderStatus, BuilderTool } from "./BuilderScene";
import { LIMITS } from "./placement";

const CHIZITO_FILL = "#f2d36b";
const CHIZITO_STROKE = "#c9a23c";
const PALITO = "#c98d4c";

/** Silueta de cada pieza para los botones. */
function PieceIcon({ tool }: { tool: BuilderTool }) {
  let shape: ReactNode;
  if (tool.kind === "chizito") {
    const size: Record<ChizitoTypeId, [number, number]> = { gordo: [30, 17], fino: [30, 12], corto: [18, 12] };
    const [w, h] = size[tool.type];
    shape = <rect x={20 - w / 2} y={12 - h / 2} width={w} height={h} rx={h / 2} fill={CHIZITO_FILL} stroke={CHIZITO_STROKE} />;
  } else if (tool.kind === "palito") {
    // largos a escala: el quebrado (el más largo) ocupa 30 px
    const common = { stroke: PALITO, strokeLinecap: "round" as const, fill: "none" };
    const icons: Record<PalitoTypeId, ReactNode> = {
      corto: <line x1={9} y1={12} x2={31} y2={12} strokeWidth={4} {...common} />,
      curvo: <path d="M7 16 Q20 4 33 16" strokeWidth={4} {...common} />,
      grueso: <line x1={8} y1={12} x2={32} y2={12} strokeWidth={7} {...common} />,
      quebrado: <polyline points="5,15 20,9 35,17" strokeWidth={4} strokeLinejoin="round" {...common} />,
    };
    shape = icons[tool.type];
  } else {
    shape = (
      <g stroke="#d92d20" strokeWidth={2.5} strokeLinecap="round">
        <line x1={14} y1={6} x2={26} y2={18} />
        <line x1={26} y1={6} x2={14} y2={18} />
      </g>
    );
  }
  return (
    <svg width={40} height={24} viewBox="0 0 40 24" aria-hidden>
      {shape}
    </svg>
  );
}

function ToolButton({
  active,
  disabled,
  onClick,
  label,
  hint,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={`flex flex-col items-center rounded-xl px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-35 ${
        active ? "bg-white text-neutral-900 shadow" : "text-neutral-700 hover:bg-white/60"
      }`}
    >
      {children}
      {label}
    </button>
  );
}

function ActionButton({
  onClick,
  disabled,
  active,
  children,
  hint,
}: {
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-35 ${
        active ? "bg-neutral-900 text-white" : "bg-white text-neutral-900 hover:bg-neutral-100"
      }`}
    >
      {children}
    </button>
  );
}

export interface BuilderToolbarProps {
  tool: BuilderTool;
  onTool: (tool: BuilderTool) => void;
  symmetry: boolean;
  onSymmetry: () => void;
  onRotate: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onPreset: (index: number) => void;
  testing: boolean;
  canTest: boolean;
  onTest: () => void;
  counts: { chizito: number; palito: number };
  status: BuilderStatus | null;
}

const sameTool = (a: BuilderTool, b: BuilderTool) =>
  a.kind === b.kind && (a.kind === "borrar" || a.type === (b as { type: string }).type);

/** Controles del constructor (HTML, abajo al centro). */
export default function BuilderToolbar(props: BuilderToolbarProps) {
  const { tool, onTool, testing, counts, status } = props;
  const pieces: Exclude<BuilderTool, { kind: "borrar" }>[] = [
    ...CHIZITO_ORDER.map((type) => ({ kind: "chizito" as const, type })),
    ...PALITO_ORDER.map((type) => ({ kind: "palito" as const, type })),
  ];

  return (
    <div className="flex flex-col items-center gap-2">
      {status && (
        <p
          className={`rounded-full px-3 py-1 text-sm backdrop-blur-sm ${
            status.error ? "bg-red-600/90 text-white" : "bg-white/70 text-neutral-800"
          }`}
        >
          {status.text}
        </p>
      )}

      {!testing && (
        <div className="flex items-end gap-1 rounded-2xl bg-white/55 p-1.5 shadow-sm backdrop-blur-md">
          {pieces.map((p, i) => {
            const isChizito = p.kind === "chizito";
            const name = p.kind === "chizito" ? CHIZITO_TYPES[p.type].name : PALITO_TYPES[p.type].name;
            const full = isChizito ? counts.chizito >= LIMITS.chizito : counts.palito >= LIMITS.palito;
            return (
              <div key={`${p.kind}-${name}`} className="flex items-end">
                {i === CHIZITO_ORDER.length && <span className="mx-1 h-10 w-px self-center bg-neutral-900/15" />}
                <ToolButton
                  active={sameTool(tool, p)}
                  disabled={full}
                  onClick={() => onTool(p)}
                  label={name}
                  hint={`${isChizito ? "Chizito" : "Palito"} ${name.toLowerCase()} (${i + 1})`}
                >
                  <PieceIcon tool={p} />
                </ToolButton>
              </div>
            );
          })}
          <span className="mx-1 h-10 w-px self-center bg-neutral-900/15" />
          <ToolButton active={tool.kind === "borrar"} onClick={() => onTool({ kind: "borrar" })} label="Sacar" hint="Sacar piezas (Supr)">
            <PieceIcon tool={{ kind: "borrar" }} />
          </ToolButton>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {!testing && (
          <>
            <ActionButton onClick={props.onRotate} hint="Girar la pieza (R)">
              Girar
            </ActionButton>
            <ActionButton onClick={props.onSymmetry} active={props.symmetry} hint="Poner las piezas de a pares, espejadas">
              Simetría
            </ActionButton>
            <ActionButton onClick={props.onUndo} disabled={!props.canUndo} hint="Deshacer (Ctrl+Z)">
              Deshacer
            </ActionButton>
            <ActionButton onClick={props.onRedo} disabled={!props.canRedo} hint="Rehacer (Ctrl+Shift+Z)">
              Rehacer
            </ActionButton>
            <select
              value=""
              onChange={(e) => e.target.value !== "" && props.onPreset(Number(e.target.value))}
              className="rounded-full bg-white px-3 py-1.5 text-sm font-medium text-neutral-900"
              aria-label="Cargar un muñeco de muestra"
            >
              <option value="">Muestras…</option>
              {PRESETS.map((p, i) => (
                <option key={p.name} value={i}>
                  {p.name}
                </option>
              ))}
            </select>
            <ActionButton onClick={props.onClear} disabled={counts.chizito + counts.palito === 0}>
              Nuevo
            </ActionButton>
            <span className="px-1 text-xs tabular-nums text-neutral-700">
              {counts.chizito}/{LIMITS.chizito} chizitos · {counts.palito}/{LIMITS.palito} palitos
            </span>
          </>
        )}
        <ActionButton onClick={props.onTest} disabled={!props.canTest} active={testing} hint="Soltarlo sobre el plato">
          {testing ? "Volver a armar" : "Probar"}
        </ActionButton>
      </div>
    </div>
  );
}
