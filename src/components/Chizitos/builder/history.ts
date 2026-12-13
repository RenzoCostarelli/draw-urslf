import { CHIZITO_TYPES, PALITO_TYPES, RENAMED_CHIZITOS, RENAMED_PALITOS } from "../model/catalog";
import type { DollDesign, Part } from "../model/design";

/** Historial de diseños para deshacer y rehacer. */
export interface History {
  past: DollDesign[];
  present: DollDesign;
  future: DollDesign[];
}

export type HistoryAction =
  | { type: "set"; design: DollDesign }
  | { type: "undo" }
  | { type: "redo" };

const LIMIT = 80;

export function historyReducer(state: History, action: HistoryAction): History {
  switch (action.type) {
    case "set":
      if (action.design === state.present) return state;
      return { past: [...state.past, state.present].slice(-LIMIT), present: action.design, future: [] };
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { past: state.past.slice(0, -1), present: previous, future: [state.present, ...state.future] };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { past: [...state.past, state.present], present: next, future: state.future.slice(1) };
    }
  }
}

const STORAGE_KEY = "chizitos-builder:design:v1";

export const EMPTY_DESIGN: DollDesign = { version: 1, name: "Mi muñeco", parts: [] };

/**
 * Pone al día un diseño guardado con un catálogo anterior: el chizito normal
 * ahora es el fino y el palito largo ya no existe (pasa a corto). Las piezas de
 * un tipo desconocido se descartan.
 */
function migrate(design: DollDesign): DollDesign {
  const parts = design.parts.flatMap((p): Part[] => {
    if (p.kind === "chizito") {
      const type = RENAMED_CHIZITOS[p.type] ?? p.type;
      return type in CHIZITO_TYPES ? [{ ...p, type }] : [];
    }
    const type = RENAMED_PALITOS[p.type] ?? p.type;
    return type in PALITO_TYPES ? [{ ...p, type }] : [];
  });
  return { ...design, parts };
}

/** Diseño guardado en este navegador (o vacío si no hay o no se puede leer). */
export function loadSavedDesign(): DollDesign {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_DESIGN;
    const parsed = JSON.parse(raw) as DollDesign;
    if (parsed?.version !== 1 || !Array.isArray(parsed.parts)) return EMPTY_DESIGN;
    return migrate(parsed);
  } catch {
    return EMPTY_DESIGN;
  }
}

export function saveDesign(design: DollDesign) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(design));
  } catch {
    // sin espacio o en modo privado: se pierde al recargar, nada más
  }
}
