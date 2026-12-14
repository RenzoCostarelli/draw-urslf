import { displayName } from "../builder/history";
import type { Anatomy, LimbRole, Stats } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { IconClose } from "../ui/icons";
import { ROLE_COLORS } from "./colors";

const STAT_LABELS: Record<keyof Stats, string> = {
  vida: "Vida",
  estabilidad: "Estabilidad",
  velocidad: "Velocidad",
  alcance: "Alcance",
  golpe: "Golpe",
};

const ROLE_LABELS: Record<LimbRole, [string, string]> = {
  pierna: ["pierna", "piernas"],
  brazo: ["brazo", "brazos"],
  antena: ["antena", "antenas"],
  cola: ["cola", "colas"],
};

/** Cómo anda, solo si se distingue: caminar es lo de todos y no se menciona. */
const STANCE_LABELS = { camina: null, salta: "Salta en una pata", rueda: "Rueda / se arrastra" };
const BALANCE_LABELS = { estable: "estable", dinámico: "equilibrio dinámico", "se cae": "se cae" };

/** Panel HTML con lo que el análisis dedujo del muñeco (con `onClose`, se puede cerrar). */
export default function AnatomyPanel({
  design,
  anatomy,
  onClose,
}: {
  design: DollDesign;
  anatomy: Anatomy;
  onClose?: () => void;
}) {
  const chizitos = design.parts.filter((p) => p.kind === "chizito").length;
  const palitos = design.parts.length - chizitos;
  const roles = (Object.keys(ROLE_LABELS) as LimbRole[])
    .map((role) => {
      const limbs = anatomy.limbs.filter((l) => l.role === role);
      const knees = limbs.filter((l) => l.knee).length;
      const maces = limbs.filter((l) => l.tipChizito).length;
      return { role, count: limbs.length, knees, maces };
    })
    .filter((r) => r.count > 0);

  return (
    <div className="max-h-full w-full overflow-y-auto rounded-2xl bg-white/85 p-4 text-sm text-neutral-800 shadow-lg backdrop-blur-md select-none">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-neutral-900">{displayName(design)}</h2>
          <span className="text-xs text-neutral-500">
            {chizitos} {chizitos === 1 ? "chizito" : "chizitos"} · {palitos} {palitos === 1 ? "palito" : "palitos"}
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar las estadísticas"
            className="-mt-1.5 -mr-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl text-neutral-700 hover:bg-neutral-900/5"
          >
            <IconClose />
          </button>
        )}
      </div>

      <p className="mt-1 text-neutral-700">
        {STANCE_LABELS[anatomy.stance]}
        <span className={anatomy.balance === "se cae" ? "text-red-600" : "text-neutral-500"}>
          {STANCE_LABELS[anatomy.stance] && " · "}
          {BALANCE_LABELS[anatomy.balance]}
        </span>
      </p>
      <p className="text-xs text-neutral-500">
        {(anatomy.height * 10).toFixed(1)} cm de alto
        {anatomy.head ? " · con cabeza" : " · sin cabeza"}
      </p>

      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
        {roles.map(({ role, count, knees, maces }) => (
          <li key={role} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: ROLE_COLORS[role] }} />
            {count} {ROLE_LABELS[role][count === 1 ? 0 : 1]}
            {knees > 0 && <span className="text-neutral-500">({knees} con rodilla)</span>}
            {maces > 0 && <span className="text-neutral-500">({maces} con maza)</span>}
          </li>
        ))}
        {anatomy.bones.length > 0 && (
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: ROLE_COLORS.hueso }} />
            {anatomy.bones.map((b) => b.role).join(", ")}
          </li>
        )}
      </ul>

      <div className="mt-3 space-y-1.5">
        {(Object.keys(STAT_LABELS) as (keyof Stats)[]).map((key) => (
          <div key={key} className="flex items-center gap-2">
            <span className="w-20 text-xs text-neutral-600">{STAT_LABELS[key]}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-200">
              <div className="h-full rounded-full bg-amber-400" style={{ width: `${anatomy.stats[key]}%` }} />
            </div>
            <span className="w-7 text-right text-xs tabular-nums text-neutral-600">
              {Math.round(anatomy.stats[key])}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-3">
        <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">Ataques</p>
        <p className="text-neutral-700">
          {anatomy.attacks.map((a) => a.kind).join(", ") || "ninguno"}
        </p>
      </div>

      {anatomy.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-red-600">
          {anatomy.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
