import * as THREE from "three";
import type { WindowLightConfig } from "../materials/windowLight";

/**
 * Luz de una tarde de cumpleaños: sol bajo que entra de costado y apenas desde
 * atrás (marca el borde de las piezas y hace brillar la translucidez del chizito),
 * con la sombra del marco de la ventana sobre la mesa.
 */

export const WINDOW_LIGHT: WindowLightConfig = {
  sunDirection: new THREE.Vector3(-0.85, 0.5, -0.22),
  focus: new THREE.Vector3(0, 0, 0),
  wallDistance: 9,
  windowHalfSize: new THREE.Vector2(3.6, 2.8),
  panes: new THREE.Vector2(3, 3),
  mullion: 0.06,
  softness: 0.02,
};

/**
 * Intensidades: el sol tiene que dominar sobre la luz ambiente para que las
 * sombras largas de las patas se lean; el entorno solo abre las sombras.
 */
export const LIGHT = {
  sun: 3.4,
  fill: 0.3,
  hemisphere: 0.22,
  environment: 0.18,
};

export const BACKGROUND = "#cbbfb0";
export const TABLECLOTH = "#8fc5d3";
export const PLATE_PAPER = "#ebe4d6";

/** Medio lado del área que cubre la sombra del sol (el plato más las sombras largas). */
export const SHADOW_EXTENT = 3.2;
