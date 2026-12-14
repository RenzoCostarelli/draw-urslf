import * as THREE from "three";

/**
 * Varios parches de GLSL sobre el mismo material (por ejemplo, la luz entre hojas
 * y la espuma del chizito). Three.js admite un solo `onBeforeCompile`, así que
 * cada material guarda su lista de parches y los aplica en orden.
 *
 * Cada parche tiene una clave: la concatenación es el `customProgramCacheKey`,
 * así materiales con los mismos parches comparten programa (los uniforms siguen
 * siendo de cada material).
 */

export type ShaderPatchFn = (shader: THREE.WebGLProgramParametersWithUniforms) => void;

interface PatchEntry {
  key: string;
  fn: ShaderPatchFn;
}

const registry = new WeakMap<THREE.Material, PatchEntry[]>();

export function addShaderPatch(material: THREE.Material, key: string, fn: ShaderPatchFn) {
  let list = registry.get(material);
  if (!list) {
    const entries: PatchEntry[] = [];
    list = entries;
    registry.set(material, entries);
    material.onBeforeCompile = (shader) => {
      for (const entry of entries) entry.fn(shader);
    };
    material.customProgramCacheKey = () => entries.map((e) => e.key).join("|");
  }
  if (list.some((e) => e.key === key)) return;
  list.push({ key, fn });
  material.needsUpdate = true;
}

/** Reemplaza un `#include <chunk>` por su código, para poder parchear adentro. */
export function expandInclude(source: string, chunk: string): string {
  const token = `#include <${chunk}>`;
  if (!source.includes(token)) return source;
  return source.replace(token, (THREE.ShaderChunk as Record<string, string>)[chunk]);
}

/**
 * `replace` que avisa en desarrollo si no encontró el texto: los chunks cambian
 * entre versiones de Three.js y un reemplazo fallido no da error.
 */
export function patchText(source: string, search: string, replacement: string, label: string): string {
  if (!source.includes(search)) {
    if (import.meta.env.DEV) console.warn(`[shaderPatch] "${label}": no se encontró`, search);
    return source;
  }
  return source.replace(search, replacement);
}

/** Igual que `patchText` pero sobre todas las apariciones. */
export function patchTextAll(source: string, search: string, replacement: string, label: string): string {
  if (!source.includes(search)) {
    if (import.meta.env.DEV) console.warn(`[shaderPatch] "${label}": no se encontró`, search);
    return source;
  }
  return source.split(search).join(replacement);
}
