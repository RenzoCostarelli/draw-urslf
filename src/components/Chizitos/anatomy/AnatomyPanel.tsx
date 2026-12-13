import type { Anatomy, LimbRole, Stats } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { ROLE_COLORS } from "./colors";

const STAT_LABELS: Record<keyof Stats, string> = {
  vida: "Vida",
  peso: "Peso",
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

const STANCE_LABELS = { camina: "Camina", salta: "Salta en una pata", rueda: "Rueda / se arrastra" };
const BALANCE_LABELS = { estable: "estable", dinámico: "equilibrio dinámico", "se cae": "se cae" };

/** Panel HTML con lo que el análisis dedujo del muñeco. */
export default function AnatomyPanel({ design, anatomy }: { design: DollDesign; anatomy: Anatomy }) {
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
    <div className="w-72 rounded-2xl bg-white/85 p-4 text-sm text-neutral-800 shadow-lg backdrop-blur-md select-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-base font-semibold text-neutral-900">{design.name}</h2>
        <span className="text-xs text-neutral-500">
          {chizitos} {chizitos === 1 ? "chizito" : "chizitos"} · {palitos} {palitos === 1 ? "palito" : "palitos"}
        </span>
      </div>

      <p className="mt-1 text-neutral-700">
        {STANCE_LABELS[anatomy.stance]}
        <span className={anatomy.balance === "se cae" ? "text-red-600" : "text-neutral-500"}>
          {" "}
          · {BALANCE_LABELS[anatomy.balance]}
        </span>
      </p>
      <p className="text-xs text-neutral-500">
        {anatomy.mass.toFixed(1)} g · {(anatomy.height * 10).toFixed(1)} cm de alto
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
