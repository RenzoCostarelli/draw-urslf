import { useMemo, useState, type ReactNode } from "react";
import { analyze, type Anatomy } from "../model/anatomy";
import {
  CHIZITO_ORDER,
  CHIZITO_TYPES,
  PALITO_ORDER,
  PALITO_TYPES,
  type ChizitoTypeId,
  type PalitoTypeId,
} from "../model/catalog";
import type { DollDesign } from "../model/design";
import { PRESETS } from "../model/presets";
import { Button, Divider, Hint, IconButton, Section } from "../ui/controls";
import {
  IconMirror,
  IconPlus,
  IconRedo,
  IconRemove,
  IconRotate,
  IconSelect,
  IconStats,
  IconUndo,
} from "../ui/icons";
import type { BuilderTool } from "./BuilderScene";
import { LIMITS } from "./placement";
import { TEMPLATE_PHOTOS } from "./templatePhotos";

const CHIZITO_FILL = "#f2d36b";
const CHIZITO_STROKE = "#c9a23c";
const PALITO = "#c98d4c";

type PieceTool = Exclude<
  BuilderTool,
  { kind: "borrar" } | { kind: "seleccionar" }
>;

const PIECES: PieceTool[] = [
  ...CHIZITO_ORDER.map((type) => ({ kind: "chizito" as const, type })),
  ...PALITO_ORDER.map((type) => ({ kind: "palito" as const, type })),
];

const pieceName = (p: PieceTool) =>
  p.kind === "chizito" ? CHIZITO_TYPES[p.type].name : PALITO_TYPES[p.type].name;

const sameTool = (a: BuilderTool, b: BuilderTool) =>
  a.kind === b.kind &&
  (a.kind === "borrar" ||
    a.kind === "seleccionar" ||
    a.type === (b as { type: string }).type);

/** Silueta de cada pieza para los botones. */
function PieceIcon({ tool }: { tool: PieceTool }) {
  let shape: ReactNode;
  if (tool.kind === "chizito") {
    const size: Record<ChizitoTypeId, [number, number]> = {
      gordo: [30, 17],
      fino: [30, 12],
      corto: [18, 12],
    };
    const [w, h] = size[tool.type];
    shape = (
      <rect
        x={20 - w / 2}
        y={12 - h / 2}
        width={w}
        height={h}
        rx={h / 2}
        fill={CHIZITO_FILL}
        stroke={CHIZITO_STROKE}
      />
    );
  } else {
    // largos a escala: el quebrado (el más largo) ocupa 30 px
    const common = {
      stroke: PALITO,
      strokeLinecap: "round" as const,
      fill: "none",
    };
    const icons: Record<PalitoTypeId, ReactNode> = {
      largo: (
        <line x1={9} y1={12} x2={31} y2={12} strokeWidth={4} {...common} />
      ),
      // la mitad del largo
      corto: (
        <line x1={14.5} y1={12} x2={25.5} y2={12} strokeWidth={4} {...common} />
      ),
      // apenas arqueado: con más curva parecía un bumerán
      curvo: <path d="M7 14.5 Q20 8.5 33 14.5" strokeWidth={4} {...common} />,
      grueso: (
        <line x1={8} y1={12} x2={32} y2={12} strokeWidth={7} {...common} />
      ),
      quebrado: (
        <polyline
          points="5,15 20,9 35,17"
          strokeWidth={4}
          strokeLinejoin="round"
          {...common}
        />
      ),
    };
    shape = icons[tool.type];
  }
  return (
    <svg width={40} height={24} viewBox="0 0 40 24" aria-hidden>
      {shape}
    </svg>
  );
}

/** Cómo anda, solo si se distingue: caminar es lo de todos y no se menciona. */
const STANCE = {
  camina: null,
  salta: "Salta en una pata",
  rueda: "Se arrastra",
};

/** Cómo anda (si no camina) y qué golpes tiene (para las plantillas). */
function describe(a: Anatomy) {
  const kinds = [...new Set(a.attacks.map((x) => x.kind))];
  return [STANCE[a.stance], kinds.join(", ")].filter(Boolean).join(" · ");
}

export interface BuilderToolsProps {
  design: DollDesign;
  tool: BuilderTool;
  onTool: (tool: BuilderTool) => void;
  /** Tacho: saca la pieza elegida con Seleccionar o pasa a la herramienta de sacar. */
  onRemove: () => void;
  symmetry: boolean;
  onSymmetry: () => void;
  onRotate: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Arranca un muñeco nuevo (vacío, con otro nombre). */
  onNew: () => void;
}

export interface BuilderPanelProps extends BuilderToolsProps {
  /** Carga una plantilla (solo con el muñeco vacío). */
  onTemplate: (index: number) => void;
  statsOpen: boolean;
  onStats: () => void;
}

function useCounts(design: DollDesign) {
  return useMemo(() => {
    const chizito = design.parts.filter((p) => p.kind === "chizito").length;
    return { chizito, palito: design.parts.length - chizito };
  }, [design]);
}

const isFull = (p: PieceTool, counts: { chizito: number; palito: number }) =>
  p.kind === "chizito"
    ? counts.chizito >= LIMITS.chizito
    : counts.palito >= LIMITS.palito;

type PanelTab = "partes" | "plantillas";

/**
 * Diseño con la barra abierta: pestañas de partes (por defecto) y plantillas,
 * y estadísticas. El nombre es el título de la barra (ver Sidebar).
 */
export function BuilderPanel({
  onTemplate,
  statsOpen,
  onStats,
  ...props
}: BuilderPanelProps) {
  const { design, tool, onTool } = props;
  const counts = useCounts(design);
  const empty = design.parts.length === 0;
  const [tab, setTab] = useState<PanelTab>("partes");
  const templates = useMemo(
    () => (tab === "plantillas" ? PRESETS.map((p) => analyze(p)) : []),
    [tab],
  );

  const pieceButton = (p: PieceTool, i: number) => (
    <button
      key={`${p.kind}-${p.type}`}
      type="button"
      onClick={() => onTool(p)}
      disabled={isFull(p, counts)}
      aria-pressed={sameTool(tool, p)}
      title={`${p.kind === "chizito" ? "Chizito" : "Palito"} ${pieceName(p).toLowerCase()} (${i + 1})`}
      className={`flex flex-col items-center rounded-xl px-0.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-35 ${
        sameTool(tool, p)
          ? "bg-neutral-900 text-white shadow"
          : "text-neutral-700 hover:bg-white/80"
      }`}
    >
      <PieceIcon tool={p} />
      {pieceName(p)}
    </button>
  );

  return (
    <>
      <div
        role="tablist"
        aria-label="Armar"
        className="grid grid-cols-2 gap-1 rounded-2xl bg-white/50 p-1"
      >
        {(["partes", "plantillas"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-xl px-2 py-1.5 text-sm font-medium transition-colors ${
              tab === t
                ? "bg-neutral-900 text-white shadow"
                : "text-neutral-800 hover:bg-white/80"
            }`}
          >
            {t === "partes" ? "Partes" : "Plantillas"}
          </button>
        ))}
      </div>

      {tab === "plantillas" ? (
        <div role="tabpanel" className="space-y-2">
          <Hint>
            {empty
              ? "Partí de una plantilla y cambiala a tu gusto."
              : "Reemplazá tu creación por una ya creada."}
          </Hint>
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p, i) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  onTemplate(i);
                  setTab("partes");
                }}
                title={describe(templates[i])}
                className="group overflow-hidden rounded-xl bg-white/60 text-left ring-1 ring-neutral-900/5 transition hover:bg-white hover:ring-neutral-900/20"
              >
                <img
                  src={TEMPLATE_PHOTOS[i]}
                  alt=""
                  width={276}
                  height={276}
                  loading="lazy"
                  className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <span className="block truncate px-2 py-1 text-xs font-medium text-neutral-900">
                  {p.name}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div role="tabpanel" className="space-y-4">
          <Section
            title="Chizitos"
            aside={`${counts.chizito}/${LIMITS.chizito}`}
          >
            <div className="grid grid-cols-3 gap-1">
              {PIECES.slice(0, CHIZITO_ORDER.length).map((p, i) =>
                pieceButton(p, i),
              )}
            </div>
          </Section>
          <Section title="Palitos" aside={`${counts.palito}/${LIMITS.palito}`}>
            <div className="grid grid-cols-4 gap-1">
              {PIECES.slice(CHIZITO_ORDER.length).map((p, i) =>
                pieceButton(p, i + CHIZITO_ORDER.length),
              )}
            </div>
          </Section>
        </div>
      )}

      <Button
        icon={<IconStats />}
        active={statsOpen}
        disabled={empty}
        onClick={onStats}
      >
        Estadísticas
      </Button>
    </>
  );
}

/**
 * Nuevo muñeco, seleccionar, sacar, girar, simetría, deshacer y rehacer: barra flotante
 * arriba al centro de la escena, solo en Diseño (esté la barra lateral abierta
 * o cerrada). Con Seleccionar, sacar y girar actúan sobre la pieza elegida.
 */
export function BuilderActions({
  sidebarOpen,
  ...props
}: BuilderToolsProps & { sidebarOpen: boolean }) {
  const selecting = props.tool.kind === "seleccionar";
  return (
    // Desktop (lg): siempre al centro de la escena, abra o cierre la barra lateral
    // (con el panel abierto igual le sobra lugar). Celulares y tablets: centrada
    // en el espacio que deja la barra (al lado del riel o del panel), con botones
    // más chicos; si aun así no entra, se desliza de costado.
    <div
      className={`pointer-events-none absolute top-2 right-2 left-[4.25rem] z-10 flex justify-center md:top-3 md:right-3 lg:left-3 ${
        sidebarOpen ? "md:left-[17.5rem]" : "md:left-[4.75rem]"
      }`}
    >
      <div
        role="toolbar"
        aria-label="Herramientas"
        className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-2xl bg-white/60 p-0.5 shadow-sm backdrop-blur-md [scrollbar-width:none] md:gap-1 md:p-1"
      >
      <IconButton
        compact
        label="Nuevo muñeco"
        disabled={props.design.parts.length === 0}
        onClick={props.onNew}
      >
        <IconPlus />
      </IconButton>
      <IconButton
        compact
        label="Seleccionar"
        shortcut="V"
        active={selecting}
        onClick={() => props.onTool({ kind: "seleccionar" })}
      >
        <IconSelect />
      </IconButton>
      <IconButton
        compact
        label={selecting ? "Sacar la pieza elegida" : "Sacar piezas"}
        shortcut="Supr"
        active={props.tool.kind === "borrar"}
        onClick={props.onRemove}
      >
        <IconRemove />
      </IconButton>
      <IconButton
        compact
        label={selecting ? "Girar la pieza elegida" : "Girar la pieza"}
        shortcut="R"
        onClick={props.onRotate}
      >
        <IconRotate />
      </IconButton>
      <IconButton
        compact
        label="Simetría"
        toggle
        active={props.symmetry}
        onClick={props.onSymmetry}
      >
        <IconMirror />
      </IconButton>
      <span className="hidden md:contents"><Divider vertical /></span>
      <IconButton
        compact
        label="Deshacer"
        shortcut="Ctrl+Z"
        disabled={!props.canUndo}
        onClick={props.onUndo}
      >
        <IconUndo />
      </IconButton>
      <IconButton
        compact
        label="Rehacer"
        shortcut="Ctrl+Shift+Z"
        disabled={!props.canRedo}
        onClick={props.onRedo}
      >
        <IconRedo />
      </IconButton>
    </div>
    </div>
  );
}

/** Diseño con la barra cerrada: las piezas, solo íconos. */
export function BuilderRail(props: BuilderToolsProps) {
  const counts = useCounts(props.design);
  return (
    <>
      {PIECES.map((p, i) => (
        <IconButton
          key={`${p.kind}-${p.type}`}
          label={`${p.kind === "chizito" ? "Chizito" : "Palito"} ${pieceName(p).toLowerCase()}`}
          shortcut={String(i + 1)}
          active={sameTool(props.tool, p)}
          disabled={isFull(p, counts)}
          onClick={() => props.onTool(p)}
        >
          <PieceIcon tool={p} />
        </IconButton>
      ))}
    </>
  );
}
