import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { ChizitoShape } from "../model/catalog";
import type { Bite } from "../model/design";
import { clamp, createNoise3, fbm3, lerp, mulberry32, smoothstep, type Noise3 } from "../model/rng";

/**
 * Geometría procedural de un chizito (cheese puff): una cápsula inflada y lisa,
 * de ancho casi constante, con puntas redondeadas, a veces un estrangulamiento
 * leve y la sección apenas ovalada. Única por seed.
 *
 * Parte de una icosfera (sin polos, triángulos parejos) y la lleva a cápsula con
 * el teorema de Arquímedes: en la esfera y en el cilindro el área por unidad de
 * altura es la misma, así que mapear `y` linealmente reparte los vértices sin
 * amontonarlos. Después aplica el perfil, una ondulación suave con bultitos de
 * ~4 mm y arrugas que cruzan la pieza, y curva el eje. El detalle fino (costra
 * granulada y poros) lo pone el material.
 *
 * Atributos extra para el material de espuma:
 * - `color`: variación de tono de la espuma (lineal).
 * - `aChz`: (radio local en unidades → translucidez, zona grasosa 0..1 → brillo).
 */

// Amarillo pálido de la espuma de maíz: claro, base y más dorado
// (sRGB; THREE.Color lo pasa a lineal)
// (2026-12-14: a mitad de camino entre #fdf3b8/#f7e27c/#f1cf5c, que era muy
// amarillo, y #fdf6cc/#f8e9a2/#f2da86, que era muy pálido)
export const PALE = new THREE.Color("#fdf5c2");
export const BASE = new THREE.Color("#f8e68f");
export const TOAST = new THREE.Color("#f2d571");

/**
 * Largo de arista buscado: ~1.2 mm. La superficie es lisa y los poros los pone
 * el material: con esto un gordo tiene ~5000 triángulos (con 0.8 mm eran
 * ~11 500) sin que se note en el contorno. Las mordidas chicas quedan algo más
 * suaves.
 */
const TARGET_EDGE = 0.012;

/**
 * Burbujas grandes (~4 a 8 mm): cuánto sale la superficie en este punto (en
 * unidades, ±0.2 mm). |ruido| da bultos redondos con un pliegue entre ellos;
 * suavizado, el pliegue es blando y no una arista. Más marcadas (±0.35 mm) se
 * leían como espuma de poliuretano.
 */
export function billowAt(noise: Noise3, x: number, y: number, z: number): number {
  const a = noise(x / 0.075, y / 0.075, z / 0.075);
  const b = noise(x / 0.038 + 17, y / 0.038, z / 0.038);
  return 0.004 *((0.5 - Math.sqrt(a * a + 0.01)) * 0.65 + (0.5 - Math.sqrt(b * b + 0.01)) * 0.35);
}

interface Pinch {
  at: number;
  depth: number;
  width: number;
}

export function createChizitoGeometry(shape: ChizitoShape, seed: number): THREE.BufferGeometry {
  const r = shape.radius;
  const h = shape.halfLength;
  const rng = mulberry32(seed);
  const noise = createNoise3(seed);
  const noise2 = createNoise3(seed ^ 0x9e3779b9);
  const ox = rng() * 100;
  const oy = rng() * 100;
  const oz = rng() * 100;

  // Densidad de malla pareja según la superficie de la pieza
  const area = 4 * Math.PI * r * (r + h);
  const tris = area / (0.433 * TARGET_EDGE * TARGET_EDGE);
  const detail = clamp(Math.round(Math.sqrt(tris / 20) - 1), 9, 20);

  const sphere = new THREE.IcosahedronGeometry(1, detail);
  sphere.deleteAttribute("normal");
  sphere.deleteAttribute("uv");
  const geo = mergeVertices(sphere);
  sphere.dispose();

  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const chz = new Float32Array(count * 2);

  const halfTotal = r + h;
  const k = shape.bluntness;
  const kappa = shape.bend / (2 * halfTotal);
  const toastBias = lerp(-0.2, 0.15, rng());

  // Lóbulos del inflado: estrangulamientos leves en lugares al azar
  const pinches: Pinch[] = [];
  const pinchCount = Math.round(rng() * shape.pinches);
  for (let i = 0; i < pinchCount; i++) {
    pinches.push({
      at: lerp(-0.45, 0.45, rng()),
      depth: lerp(0.03, 0.07, rng()),
      width: lerp(0.15, 0.25, rng()),
    });
  }
  // Sección ovalada, orientada al azar
  const ovalAngle = rng() * Math.PI;
  const ovality = shape.ovality * lerp(0.5, 1, rng());

  const p = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(pos, i);
    const theta = Math.atan2(p.z, p.x);

    // Esfera → cápsula (área pareja), con puntas superelípticas
    const Y = p.y * halfTotal;
    const ay = Math.abs(Y);
    let axial = ay;
    let rho = 1;
    if (ay > h) {
      const s = Math.min((ay - h) / r, 1);
      axial = h + r * Math.pow(s, 2 / k);
      rho = Math.pow(Math.max(1 - s * s, 0), 1 / k);
    }
    const sign = Y < 0 ? -1 : 1;
    const y = sign * axial;
    const t = y / halfTotal;

    // Perfil: ancho casi constante, con algún estrangulamiento leve
    let profile = 1;
    let pinchSum = 0;
    for (const c of pinches) {
      const g = c.depth * Math.exp(-(((t - c.at) / c.width) ** 2));
      profile *= 1 - g;
      pinchSum += g;
    }
    profile *= 1 + ovality * Math.cos(2 * (theta - ovalAngle));
    const rr = r * rho * profile;
    v.set(Math.cos(theta) * rr, y, Math.sin(theta) * rr);

    // Dirección de desplazamiento: desde el eje (o desde el centro de la punta)
    n0.set(v.x, y - clamp(y, -h, h), v.z);
    if (n0.lengthSq() < 1e-12) n0.set(0, sign, 0);
    n0.normalize();

    // Ondulación suave: el inflado nunca es una cápsula perfecta
    const sx = v.x + ox;
    const sy = v.y + oy;
    const sz = v.z + oz;
    const blob = noise(sx / 0.2, sy / 0.2, sz / 0.2);
    const puff = fbm3(noise, sx / 0.09, sy / 0.09, sz / 0.09, 2);
    // Burbujas grandes (~4 a 8 mm): la espuma se infla desparejo al salir de la
    // extrusora. |ruido| da bultos redondos con un pliegue angosto entre ellos
    // (como un pochoclo); de lejos el contorno sigue siendo una cápsula. Las
    // burbujas de menos de ~2 mm las pone el material.
    v.addScaledVector(n0, r * (0.035 * blob + shape.lumpiness * puff) + billowAt(noise2, sx, sy, sz));

    // Curvar el eje en el plano XY
    if (Math.abs(kappa) > 1e-5) {
      const R = 1 / kappa;
      const a = v.y * kappa;
      const x = v.x;
      v.x = R - (R - x) * Math.cos(a);
      v.y = (R - x) * Math.sin(a);
    }
    pos.setXYZ(i, v.x, v.y, v.z);

    // Tono: el polvo es parejo, con manchas leves; en los lóbulos se junta un poco más
    const tone =
      fbm3(noise2, sx / 0.05, sy / 0.05, sz / 0.05, 2) * 0.35 +
      noise2(sx / 0.15, sy / 0.15, sz / 0.15) * 0.35 +
      toastBias;
    if (tone < 0) color.copy(BASE).lerp(PALE, Math.min(-tone, 1) * 0.8);
    else color.copy(BASE).lerp(TOAST, Math.min(tone, 1) * 0.8);
    color.lerp(TOAST, Math.min(pinchSum * 2, 1) * 0.25);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;

    chz[i * 2] = rr;
    chz[i * 2 + 1] = smoothstep(0.3, 0.7, noise2(sx / 0.07, sy / 0.07, sz / 0.07));
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aChz", new THREE.BufferAttribute(chz, 2));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** Adentro la espuma es más clara y seca: no tiene el polvo ni el aceite de la superficie. */
const INSIDE = new THREE.Color("#fff6cf");

/**
 * Chizito mordido por los golpes: copia la geometría y hunde cráteres de borde
 * desparejo en cada mordida (espacio local de la pieza). Adentro queda la
 * espuma más clara y sin aceite.
 */
export function biteGeometry(base: THREE.BufferGeometry, bites: Bite[], seed: number): THREE.BufferGeometry {
  const geo = base.clone();
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
  const col = geo.getAttribute("color") as THREE.BufferAttribute;
  const chz = geo.getAttribute("aChz") as THREE.BufferAttribute;
  const noise = createNoise3(seed ^ 0x5bd1e995);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  const centers = bites.map((b) => new THREE.Vector3(...b.center));

  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    let push = 0;
    let inside = 0;
    bites.forEach((b, k) => {
      const d = p.distanceTo(centers[k]);
      // borde desmigajado: el radio varía con un ruido fino
      const edge = b.radius * (0.8 + 0.35 * noise(p.x / 0.01, p.y / 0.01, p.z / 0.01 + k * 3.1));
      if (d >= edge) return;
      const f = (1 - (d / edge) ** 2) ** 2;
      const rough = 0.7 + 0.6 * (0.5 + 0.5 * noise(p.x / 0.006 + 11, p.y / 0.006, p.z / 0.006));
      push = Math.max(push, b.depth * f * rough);
      inside = Math.max(inside, Math.min(f * 1.6, 1));
    });
    if (push <= 0) continue;
    n.fromBufferAttribute(nor, i);
    p.addScaledVector(n, -push);
    pos.setXYZ(i, p.x, p.y, p.z);
    c.fromBufferAttribute(col, i).lerp(INSIDE, 0.6 * inside);
    col.setXYZ(i, c.r, c.g, c.b);
    chz.setY(i, chz.getY(i) * (1 - inside));
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

const CRUMB_FOAM = [PALE, BASE, TOAST, INSIDE];
const CRUMB_PALITO = [new THREE.Color("#f3e2b8"), new THREE.Color("#e9cf98"), new THREE.Color("#c98d4c"), new THREE.Color("#b5773d")];

/**
 * Miga suelta (para un InstancedMesh): un grumo irregular de ~1.2 mm con los
 * mismos atributos que el chizito, así usa su material. `palito` da migas de
 * palito: miga clara con algo de corteza.
 */
export function createCrumbGeometry(seed: number, palito = false): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 1);
  ico.deleteAttribute("normal");
  ico.deleteAttribute("uv");
  const geo = mergeVertices(ico);
  ico.dispose();
  const noise = createNoise3(seed);
  const rng = mulberry32(seed);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const chz = new Float32Array(pos.count * 2);
  const palette = palito ? CRUMB_PALITO : CRUMB_FOAM;
  const squash = new THREE.Vector3(lerp(0.7, 1.2, rng()), lerp(0.55, 0.9, rng()), lerp(0.8, 1.3, rng()));
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  const size = 0.012;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const k = 0.7 + 0.45 * noise(p.x * 1.7, p.y * 1.7, p.z * 1.7) + 0.15 * noise(p.x * 4, p.y * 4 + 9, p.z * 4);
    p.multiply(squash).multiplyScalar(size * k);
    pos.setXYZ(i, p.x, p.y, p.z);
    const t = clamp(0.5 + 0.8 * noise(p.x / 0.004, p.y / 0.004 + 5, p.z / 0.004), 0, 0.999) * (palette.length - 1);
    c.copy(palette[Math.floor(t)]).lerp(palette[Math.floor(t) + 1], t % 1);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    chz[i * 2] = size;
    chz[i * 2 + 1] = palito ? 0 : 0.3;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aChz", new THREE.BufferAttribute(chz, 2));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
