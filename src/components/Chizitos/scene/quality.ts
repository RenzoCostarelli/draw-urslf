/**
 * Calidad automática: si la escena no sostiene ~50 fps, baja de nivel; si le
 * sobra, sube (ver QualityMonitor). Cambia solo la resolución y la oclusión
 * ambiental (lo que más cuesta por píxel); las luces y las sombras quedan
 * iguales, para que cambiar de nivel no recompile shaders ni dé un tirón.
 *
 * - alta: hasta 1.5 píxeles por píxel de pantalla, AO "medium" a media resolución.
 * - media: 1 píxel por píxel, AO "performance".
 * - baja: 0.8 (un poco borroso), sin AO.
 */

export type QualityTier = "alta" | "media" | "baja";

const TIERS: QualityTier[] = ["alta", "media", "baja"];

/** En pantallas táctiles (celulares) arranca un escalón abajo. */
export function initialTier(): QualityTier {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches ? "media" : "alta";
}

/** El nivel `delta` escalones más abajo (positivo) o más arriba (negativo). */
export function stepTier(tier: QualityTier, delta: number): QualityTier {
  return TIERS[Math.min(Math.max(TIERS.indexOf(tier) + delta, 0), TIERS.length - 1)];
}

/** Resolución de cada nivel (píxeles de render por píxel de pantalla). */
export function dprFor(tier: QualityTier) {
  const screen = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return tier === "alta" ? Math.min(screen, 1.5) : tier === "media" ? Math.min(screen, 1) : 0.8;
}
