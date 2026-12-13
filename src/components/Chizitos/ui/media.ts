import { useSyncExternalStore } from "react";

/** Sigue una media query (se actualiza al girar el celular o cambiar el tamaño). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Pantalla táctil sin mouse (celulares y tablets). */
export const TOUCH_QUERY = "(pointer: coarse)";
/** Pantallas chicas: la barra de la izquierda arranca cerrada y se abre encima. */
export const SMALL_QUERY = "(max-width: 767px)";

export const isTouchDevice = () => typeof window !== "undefined" && window.matchMedia(TOUCH_QUERY).matches;
