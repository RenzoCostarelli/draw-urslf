import * as THREE from "three";
import { PALITO_TYPES, type ChizitoTypeId, type PalitoTypeId } from "./catalog";
import { hashSeed } from "./rng";

/**
 * Diseño de un muñeco: una lista de piezas con su posición en el espacio del
 * muñeco (el piso es y = 0 y el frente es +Z). No guarda cómo están unidas: eso
 * lo deduce `analyze()` a partir de la geometría (una punta de palito dentro de
 * un chizito está clavada), así sirve igual para el constructor, los presets y
 * el rival generado.
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/** Mordida de un golpe en un chizito, en el espacio local de la pieza. */
export interface Bite {
  center: Vec3;
  radius: number;
  depth: number;
}

export interface ChizitoPart {
  kind: "chizito";
  id: string;
  type: ChizitoTypeId;
  seed: number;
  /** Centro del chizito. */
  position: Vec3;
  /** Orientación: el eje largo es +Y local. */
  quaternion: Quat;
  /** Pedazos que le sacaron los golpes (pelea). */
  bites?: Bite[];
}

export interface PalitoPart {
  kind: "palito";
  id: string;
  type: PalitoTypeId;
  seed: number;
  /** Punta inicial del palito. */
  position: Vec3;
  /** Orientación: +Y local apunta hacia la otra punta. */
  quaternion: Quat;
  /** Quebrado: ángulo de la bisagra (radianes). */
  hinge?: number;
  /**
   * Palito partido: el pedazo que queda, en fracciones del largo [desde, hasta].
   * La posición y la orientación siguen siendo las del palito entero.
   */
  span?: [number, number];
}

export type Part = ChizitoPart | PalitoPart;

export interface DollDesign {
  version: 1;
  name: string;
  parts: Part[];
}

/** Frente del muñeco. */
export const FRONT = new THREE.Vector3(0, 0, 1);

const UP = new THREE.Vector3(0, 1, 0);

function quatFromUp(dir: Vec3): Quat {
  const q = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...dir).normalize());
  return [q.x, q.y, q.z, q.w];
}

/** Mismo diseño con otras seeds: las piezas cambian de forma, no de lugar. */
export function reseed(design: DollDesign, batch: number): DollDesign {
  return { ...design, parts: design.parts.map((p) => ({ ...p, seed: hashSeed(batch, p.seed) })) };
}

/** Armado de diseños a mano (presets y pruebas). */
export function designBuilder(name: string, seed = 1) {
  const parts: Part[] = [];
  let count = 0;
  const nextId = (prefix: string) => `${prefix}${++count}`;

  return {
    /** Chizito con el centro en `center` y el eje largo hacia `axis`. */
    chizito(type: ChizitoTypeId, center: Vec3, axis: Vec3 = [0, 1, 0]) {
      const id = nextId("c");
      parts.push({ kind: "chizito", id, type, seed: hashSeed(seed, id), position: center, quaternion: quatFromUp(axis) });
      return id;
    },
    /** Palito que arranca en `from` (la punta clavada) y sale hacia `dir`. */
    palito(type: PalitoTypeId, from: Vec3, dir: Vec3, hinge?: number) {
      const id = nextId("p");
      parts.push({ kind: "palito", id, type, seed: hashSeed(seed, id), position: from, quaternion: quatFromUp(dir), hinge });
      return id;
    },
    /**
     * Palito que termina en `tip` (por ejemplo, una pata apoyada en el piso).
     * Exacto para palitos rectos; en los curvos la punta queda apenas corrida.
     */
    palitoTo(type: PalitoTypeId, tip: Vec3, dir: Vec3, hinge?: number) {
      const d = new THREE.Vector3(...dir).normalize();
      const from = new THREE.Vector3(...tip).addScaledVector(d, -PALITO_TYPES[type].shape.length);
      return this.palito(type, from.toArray() as Vec3, dir, hinge);
    },
    build(): DollDesign {
      return { version: 1, name, parts: [...parts] };
    },
  };
}
