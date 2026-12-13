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
  | { type: "rename"; name: string }
  | { type: "undo" }
  | { type: "redo" };

const LIMIT = 80;

export function historyReducer(state: History, action: HistoryAction): History {
  switch (action.type) {
    case "set":
      if (action.design === state.present) return state;
      return { past: [...state.past, state.present].slice(-LIMIT), present: action.design, future: [] };
    case "rename": {
      // el nombre no es un paso del historial: deshacer una pieza no lo cambia
      const rename = (d: DollDesign) => (d.name === action.name ? d : { ...d, name: action.name });
      return { past: state.past.map(rename), present: rename(state.present), future: state.future.map(rename) };
    }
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

/** Nombres para los muñecos nuevos (el usuario los cambia en Diseño). */
const NAMES = [
  "Crocante",
  "Don Chizo",
  "Palitroque",
  "Migajón",
  "Maicito",
  "La Maza",
  "Sr. Crujiente",
  "Chizitín",
  "Copetín",
  "Doña Espuma",
  "El Quebrado",
  "Torre de Maíz",
  "Palito Pérez",
  "Crunchón",
];

export function randomName(avoid?: string) {
  const options = NAMES.filter((n) => n !== avoid);
  return options[Math.floor(Math.random() * options.length)];
}

/** Un muñeco vacío con un nombre al azar. */
export function emptyDesign(name = randomName()): DollDesign {
  return { version: 1, name, parts: [] };
}

/** Nombre para mostrar (un diseño con el nombre borrado). */
export const displayName = (design: DollDesign) => design.name.trim() || "Sin nombre";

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

/** Diseño guardado en este navegador (o uno vacío si no hay o no se puede leer). */
export function loadSavedDesign(): DollDesign {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDesign();
    const parsed = JSON.parse(raw) as DollDesign;
    if (parsed?.version !== 1 || !Array.isArray(parsed.parts)) return emptyDesign();
    return migrate({ ...parsed, name: typeof parsed.name === "string" ? parsed.name : randomName() });
  } catch {
    return emptyDesign();
  }
}

export function saveDesign(design: DollDesign) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(design));
  } catch {
    // sin espacio o en modo privado: se pierde al recargar, nada más
  }
}
