import type { LimbRole } from "../model/anatomy";

/** Colores de cada rol en la capa de debug y en la leyenda del panel. */
export const ROLE_COLORS: Record<LimbRole | "hueso", string> = {
  pierna: "#2f7bff",
  brazo: "#ff4d4d",
  antena: "#25b552",
  cola: "#b45cff",
  hueso: "#ffb21f",
};
