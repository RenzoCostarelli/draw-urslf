import * as THREE from "three";
import { smoothstep } from "../model/rng";

/**
 * Plato de cartón: el ring de la pelea. Un torno con fondo plano, pared curva,
 * ala casi horizontal y labio redondeado, con el plisado radial del cartón
 * prensado en la pared y el ala.
 */

export const PLATE_RADIUS = 1.75;
/** Espesor del cartón: el fondo del plato queda a esta altura. */
const THICKNESS = 0.008;
const LIFT = 0.0005;
/** Altura del fondo del plato (donde se paran los muñecos). */
export const PLATE_FLOOR_Y = THICKNESS + LIFT;

const BASE_RADIUS = 1.3;
const WALL_RADIUS = 1.58;
const PLEATS = 96;
const PLEAT_DEPTH = 0.0045;
/** Tamaño de la textura de cartón sobre el plato. */
const UV_TILE = 1.2;

/** Altura de arriba del plato (sin el plisado) a la distancia `r` del centro; afuera, la mesa (0). */
export function plateHeightAt(r: number): number {
  const t = THICKNESS + LIFT;
  if (r <= BASE_RADIUS) return t;
  if (r <= WALL_RADIUS) return t + 0.1 * ((r - BASE_RADIUS) / (WALL_RADIUS - BASE_RADIUS)) ** 1.7;
  const rimStart = PLATE_RADIUS - 0.005;
  if (r <= rimStart) return t + 0.1 + 0.022 * Math.sin((((r - WALL_RADIUS) / (rimStart - WALL_RADIUS)) * Math.PI) / 2);
  if (r <= PLATE_RADIUS + 0.008) return t + 0.122;
  return 0;
}

/**
 * Superficie sobre la que caen las piezas (plato o mesa) en (x, z): devuelve la
 * altura y deja la normal en `normal`.
 */
export function plateSurface(x: number, z: number, normal: THREE.Vector3): number {
  const r = Math.hypot(x, z);
  const y = plateHeightAt(r);
  if (r < BASE_RADIUS - 0.01 || r > PLATE_RADIUS + 0.02) {
    normal.set(0, 1, 0);
    return y;
  }
  const e = 0.004;
  const slope = (plateHeightAt(r + e) - plateHeightAt(Math.max(r - e, 0))) / (2 * e);
  normal.set((-slope * x) / r, 1, (-slope * z) / r).normalize();
  return y;
}

export function createPlateGeometry(): THREE.BufferGeometry {
  const t = THICKNESS;
  const top: THREE.Vector2[] = [
    new THREE.Vector2(0, t),
    new THREE.Vector2(BASE_RADIUS * 0.5, t),
    new THREE.Vector2(BASE_RADIUS, t),
  ];
  for (let i = 1; i <= 12; i++) {
    const a = i / 12;
    top.push(new THREE.Vector2(BASE_RADIUS + (WALL_RADIUS - BASE_RADIUS) * a, t + 0.1 * a ** 1.7));
  }
  for (let i = 1; i <= 6; i++) {
    const a = i / 6;
    top.push(
      new THREE.Vector2(WALL_RADIUS + (PLATE_RADIUS - 0.005 - WALL_RADIUS) * a, t + 0.1 + 0.022 * Math.sin((a * Math.PI) / 2)),
    );
  }
  const bottom = top.map((p) => new THREE.Vector2(p.x, p.y - t));
  const edge = top[top.length - 1];
  const lip = [
    new THREE.Vector2(edge.x + 0.007, edge.y - 0.007),
    new THREE.Vector2(edge.x + 0.011, edge.y - 0.004),
    new THREE.Vector2(edge.x + 0.007, edge.y - 0.001),
  ];
  // De abajo hacia afuera y de vuelta por arriba: así las normales del torno salen hacia afuera
  const profile = [...bottom, ...lip, ...top.reverse()];

  const segments = 220;
  const geo = new THREE.LatheGeometry(profile, segments);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const phi = Math.atan2(z, x);
    // Plisado: arranca en la pared y se suaviza hacia el labio
    const mask = smoothstep(BASE_RADIUS, BASE_RADIUS + 0.12, r) * (1 - 0.4 * smoothstep(1.62, PLATE_RADIUS, r));
    const y = pos.getY(i) + PLEAT_DEPTH * Math.sin(PLEATS * phi) * mask + LIFT;
    pos.setY(i, y);
    uv.setXY(i, x / UV_TILE, z / UV_TILE);
  }

  geo.computeVertexNormals();
  const normals = geo.getAttribute("normal") as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  const m = new THREE.Vector3();
  const rows = profile.length;
  // Costura del torno (primera y última columna comparten posición)
  for (let j = 0; j < rows; j++) {
    const a = j;
    const b = segments * rows + j;
    n.fromBufferAttribute(normals, a);
    m.fromBufferAttribute(normals, b);
    n.add(m).normalize();
    normals.setXYZ(a, n.x, n.y, n.z);
    normals.setXYZ(b, n.x, n.y, n.z);
  }
  // Centro: arriba y abajo son planos
  for (let i = 0; i < pos.count; i++) {
    if (Math.hypot(pos.getX(i), pos.getZ(i)) < 1e-5) {
      normals.setXYZ(i, 0, pos.getY(i) > t * 0.5 ? 1 : -1, 0);
    }
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
