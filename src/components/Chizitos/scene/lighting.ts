import * as THREE from "three";
import type { LeafLightConfig } from "../materials/leafLight";

/**
 * Luz de una tarde de cumpleaños: sol bajo que entra de costado y apenas desde
 * atrás (marca el borde de las piezas y hace brillar la translucidez del chizito),
 * filtrado por las hojas de un árbol: una rama cercana con hojas reconocibles
 * y la copa más lejos, en manchas difusas.
 */

export const LEAF_LIGHT: LeafLightConfig = {
  sunDirection: new THREE.Vector3(-0.85, 0.5, -0.22),
  tile: 20,
  offset: new THREE.Vector2(0, 0),
  distance: new THREE.Vector2(14, 45),
  softness: 0.0055,
  range: [0.3, 0.45],
  transmission: new THREE.Color(0.07, 0.1, 0.03),
  sway: new THREE.Vector2(0.025, 0.04),
};

/** Textura de las hojas: resolución y seed de la composición. */
export const LEAF_TEXTURE = { size: 1024, coarseSize: 512, seed: 5 };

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
/** Madera de la mesa: leño temprano, leño tardío (la veta) y el fondo de las juntas. */
export const WOOD = { early: "#c3946a", late: "#8c5a37", gap: "#2b1d13" };
export const PLATE_PAPER = "#ebe4d6";

/** Medio lado del área que cubre la sombra del sol (el plato más las sombras largas). */
export const SHADOW_EXTENT = 3.2;
