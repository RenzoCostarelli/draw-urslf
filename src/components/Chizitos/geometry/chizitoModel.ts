import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { ChizitoShape, ChizitoTypeId } from "../model/catalog";
import { clamp, createNoise3, fbm3, lerp, mulberry32, smoothstep } from "../model/rng";
import { BASE, billowAt, PALE, TOAST } from "./chizitoGeometry";

/**
 * Chizitos modelados en Blender (public/models/chizito). Reemplazan a la
 * geometría procedural del mismo tipo con la misma API: el modelo se centra y
 * se escala a las medidas del catálogo (así uniones, física e imanes no
 * cambian), y cada seed le da un giro, una curva leve y su tono.
 */

export type ChizitoModels = Partial<Record<ChizitoTypeId, THREE.BufferGeometry>>;

/**
 * Tipos que salen de un modelo. 2026-12-14: el gordo volvió a ser procedural
 * (el usuario va a rehacer public/models/chizito/chizito.glb); para usarlo de
 * nuevo: `gordo: "/models/chizito/chizito.glb"`.
 */
const MODEL_URLS: Partial<Record<ChizitoTypeId, string>> = {};

let modelsPromise: Promise<ChizitoModels> | null = null;

/** Carga (una sola vez) los modelos; el que falle queda procedural. */
export function loadChizitoModels(): Promise<ChizitoModels> {
  if (!modelsPromise) {
    const loader = new GLTFLoader();
    modelsPromise = Promise.all(
      Object.entries(MODEL_URLS).map(async ([type, url]) => {
        try {
          const gltf = await loader.loadAsync(url);
          let found: THREE.BufferGeometry | null = null;
          gltf.scene.traverse((o) => {
            if (!found && (o as THREE.Mesh).isMesh) {
              const mesh = o as THREE.Mesh;
              mesh.updateWorldMatrix(true, false);
              found = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
            }
          });
          if (!found) throw new Error("el glb no tiene mallas");
          return [type, prepareModel(found)] as const;
        } catch (err) {
          if (import.meta.env.DEV) console.warn(`[chizitos] no se pudo cargar ${url}:`, err);
          return [type, null] as const;
        }
      }),
    ).then((entries) => {
      const out: ChizitoModels = {};
      for (const [type, geo] of entries) if (geo) out[type as ChizitoTypeId] = geo;
      return out;
    });
  }
  return modelsPromise;
}

/**
 * Deja la malla lista para usar: sin UVs ni costuras (el material es
 * triplanar), centrada en el origen con el eje largo en Y y a ~1.1 mm por
 * arista (las mordidas hunden vértices: con 2 mm quedaban facetadas).
 */
function prepareModel(src: THREE.BufferGeometry): THREE.BufferGeometry {
  let geo = new THREE.BufferGeometry();
  geo.setAttribute("position", src.getAttribute("position").clone());
  if (src.index) geo.setIndex(src.index.clone());
  src.dispose();
  geo = mergeVertices(geo, 1e-5);

  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  // el eje largo pasa a Y
  if (size.x > size.y && size.x >= size.z) geo.rotateZ(Math.PI / 2);
  else if (size.z > size.y && size.z > size.x) geo.rotateX(Math.PI / 2);
  geo.computeBoundingBox();
  geo.center();
  geo.computeVertexNormals();

  // subdividir hasta ~1.1 mm por arista (en las unidades finales, aproximado
  // con el tamaño de un gordo: 5.4 cm de largo)
  const len = geo.boundingBox!.max.y - geo.boundingBox!.min.y;
  const edge = averageEdge(geo) * (0.54 / len);
  let passes = 0;
  while (edge / 2 ** passes > 0.0016 && passes < 2) passes++;
  for (let i = 0; i < passes; i++) geo = subdivide(geo);
  return geo;
}

function averageEdge(geo: THREE.BufferGeometry): number {
  const pos = geo.getAttribute("position");
  const idx = geo.index!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  let sum = 0;
  const n = Math.min(idx.count, 3000);
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1));
    sum += a.distanceTo(b);
  }
  return sum / (n / 3);
}

/**
 * Parte cada triángulo en 4. El punto medio de cada arista sale de una curva
 * de Hermite con las normales de las puntas (como los PN triangles), así la
 * superficie se redondea en vez de quedar con las mismas facetas.
 */
function subdivide(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const idx = geo.index!;
  const positions: number[] = Array.from(pos.array as Float32Array);
  const mids = new Map<number, number>();
  const nv = pos.count;
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const d = new THREE.Vector3();
  const m = new THREE.Vector3();

  const mid = (i: number, j: number) => {
    const key = i < j ? i * nv + j : j * nv + i;
    const hit = mids.get(key);
    if (hit !== undefined) return hit;
    p0.fromBufferAttribute(pos, i);
    p1.fromBufferAttribute(pos, j);
    n0.fromBufferAttribute(nor, i);
    n1.fromBufferAttribute(nor, j);
    d.subVectors(p1, p0);
    // (p0 + p1) / 2 + ((d·n1) n1 − (d·n0) n0) / 8
    m.addVectors(p0, p1)
      .multiplyScalar(0.5)
      .addScaledVector(n1, d.dot(n1) / 8)
      .addScaledVector(n0, -d.dot(n0) / 8);
    const k = positions.length / 3;
    positions.push(m.x, m.y, m.z);
    mids.set(key, k);
    return k;
  };

  const index: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t);
    const b = idx.getX(t + 1);
    const c = idx.getX(t + 2);
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    index.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  out.setIndex(index);
  out.computeVertexNormals();
  geo.dispose();
  return out;
}

/**
 * Una copia del modelo para una pieza: escalada a las medidas del catálogo,
 * girada sobre su eje y apenas curvada según la seed, con los atributos que
 * usa el material de espuma (`color` y `aChz`, ver `createChizitoGeometry`).
 */
export function chizitoFromModel(model: THREE.BufferGeometry, shape: ChizitoShape, seed: number): THREE.BufferGeometry {
  const geo = model.clone();
  const rng = mulberry32(seed);
  const noise2 = createNoise3(seed ^ 0x9e3779b9);
  const ox = rng() * 100;
  const oy = rng() * 100;
  const oz = rng() * 100;

  geo.computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  const r = shape.radius;
  const halfTotal = r + shape.halfLength;
  geo.scale((2 * r) / ((size.x + size.z) / 2), (2 * halfTotal) / size.y, (2 * r) / ((size.x + size.z) / 2));
  geo.rotateY(rng() * Math.PI * 2);
  if (rng() < 0.5) geo.rotateZ(Math.PI); // de punta a punta

  geo.computeVertexNormals();
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
  const count = pos.count;
  const n = new THREE.Vector3();
  const colors = new Float32Array(count * 3);
  const chz = new Float32Array(count * 2);
  const kappa = (shape.bend * lerp(0.3, 1, rng())) / (2 * halfTotal);
  const toastBias = lerp(-0.2, 0.15, rng());
  const v = new THREE.Vector3();
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(pos, i);
    const sx = v.x + ox;
    const sy = v.y + oy;
    const sz = v.z + oz;
    const radial = Math.hypot(v.x, v.z);

    // tono: manchas leves, como en la procedural
    const tone =
      fbm3(noise2, sx / 0.05, sy / 0.05, sz / 0.05, 2) * 0.35 + noise2(sx / 0.15, sy / 0.15, sz / 0.15) * 0.35 + toastBias;
    if (tone < 0) color.copy(BASE).lerp(PALE, Math.min(-tone, 1) * 0.8);
    else color.copy(BASE).lerp(TOAST, Math.min(tone, 1) * 0.8);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
    chz[i * 2] = clamp(radial, r * 0.4, r * 1.2);
    chz[i * 2 + 1] = smoothstep(0.3, 0.7, noise2(sx / 0.07, sy / 0.07, sz / 0.07));

    // las mismas burbujas grandes que la procedural (ver BILLOW_* ahí)
    n.fromBufferAttribute(nor, i);
    v.addScaledVector(n, billowAt(noise2, sx, sy, sz));

    // curvar el eje en el plano XY
    if (Math.abs(kappa) > 1e-5) {
      const R = 1 / kappa;
      const a = v.y * kappa;
      const x = v.x;
      v.x = R - (R - x) * Math.cos(a);
      v.y = (R - x) * Math.sin(a);
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aChz", new THREE.BufferAttribute(chz, 2));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
