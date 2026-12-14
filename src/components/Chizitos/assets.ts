import * as THREE from "three";
import { createFoamMaterial } from "./materials/foamMaterial";
import { LeafLight } from "./materials/leafLight";
import { LEAF_LIGHT, LEAF_TEXTURE, PLATE_PAPER, WOOD } from "./scene/lighting";
import { createFoamTextures } from "./textures/foamTextures";
import { createLeafShadowTexture } from "./textures/leafTextures";
import { createPalitoTextures } from "./textures/palitoTextures";
import { createPaperTextures } from "./textures/paperTextures";
import { createWoodTextures } from "./textures/woodTextures";

/**
 * Texturas y materiales compartidos por todas las piezas. Generarlos es trabajo
 * pesado de CPU (cientos de ms), así que se hace una sola vez, detrás de un
 * loader, y se cachea mientras haya alguien usándolos.
 */

export const PALITO_VARIANTS = 4;

/** Tamaño de un parche de la textura de poros del chizito (10 mm). */
const FOAM_TILE = 0.1;
/** La miga del palito tiene poros un poco más chicos. */
const CRUMB_TILE = 0.07;
/**
 * Una repetición de la madera: 6 tablas de 11 cm de ancho por 1,32 m de largo.
 * La geometría de la mesa pone las UV en estas unidades (ver PartyTable).
 */
const WOOD_PLANKS = 6;
export const WOOD_TILE_ACROSS = 6.6;
export const WOOD_TILE_ALONG = 13.2;

export interface ChizitoAssets {
  leafLight: LeafLight;
  chizito: THREE.MeshPhysicalMaterial;
  crumb: THREE.MeshPhysicalMaterial;
  palito: THREE.MeshPhysicalMaterial[];
  table: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  dispose(): void;
}

function buildAssets(maxAnisotropy: number): ChizitoAssets {
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const size = coarse ? 512 : 1024;
  const textures: THREE.Texture[] = [];
  const keep = <T extends THREE.Texture>(t: T) => {
    t.anisotropy = Math.min(8, maxAnisotropy);
    textures.push(t);
    return t;
  };

  const leafMap = keep(
    createLeafShadowTexture({
      size: coarse ? LEAF_TEXTURE.coarseSize : LEAF_TEXTURE.size,
      seed: LEAF_TEXTURE.seed,
      tile: LEAF_LIGHT.tile,
      range: LEAF_LIGHT.range,
    }),
  );
  const leafLight = new LeafLight(LEAF_LIGHT, leafMap);

  // ---------- Espuma: chizito y miga ----------
  const foam = createFoamTextures(size, 7);
  keep(foam.normal);
  keep(foam.data);

  // Chizito: espuma amarillo pálido, aceitosa: brillo suave de la película de
  // aceite y destellos chiquitos de los cristalitos
  const chizito = createFoamMaterial({
    textures: foam,
    scale: 1 / FOAM_TILE,
    normalStrength: 1,
    cavity: 0.25,
    grain: 0.4,
    oil: 0.15,
    scatterColor: "#fff0b0",
    wrap: 0.55,
    translucency: 0.8,
    thicknessFalloff: 14,
    roughness: 0.45,
    specular: 0.7,
    clearcoat: 0.15,
    clearcoatRoughness: 0.3,
    sheen: 0.15,
    sheenColor: "#fff4c0",
    sheenRoughness: 0.6,
    glint: { scale: 330, density: 0.3, intensity: 3.5, sharpness: 220 },
  });

  // Miga del palito partido: seca, sin aceite ni destellos
  const crumb = createFoamMaterial({
    textures: foam,
    scale: 1 / CRUMB_TILE,
    normalStrength: 0.7,
    cavity: 0.4,
    grain: 0.3,
    oil: 0,
    scatterColor: "#ffd2a0",
    wrap: 0.4,
    translucency: 0.4,
    thicknessFalloff: 20,
    roughness: 0.92,
    specular: 0.5,
    clearcoat: 0,
    clearcoatRoughness: 0,
    sheen: 0.3,
    sheenColor: "#fff0d0",
    sheenRoughness: 0.7,
    glint: { scale: 330, density: 0, intensity: 0, sharpness: 1 },
  });

  // ---------- Corteza del palito: algunas variantes ----------
  const palito = Array.from({ length: PALITO_VARIANTS }, (_, v) => {
    const t = createPalitoTextures(v, 31, coarse ? 512 : 1024, coarse ? 128 : 256);
    keep(t.map);
    keep(t.normalMap);
    keep(t.roughnessMap);
    return new THREE.MeshPhysicalMaterial({
      map: t.map,
      normalMap: t.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: t.roughnessMap,
      roughness: 1,
      metalness: 0,
      clearcoat: 0.18,
      clearcoatRoughness: 0.42,
      sheen: 0.2,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color("#ffe2b0"),
    });
  });

  // ---------- Mesa de madera y plato ----------
  // Todo el relieve (juntas, veta, poros, rayones) va en el normal map
  const wood = createWoodTextures({
    width: size,
    height: size,
    seed: 41,
    planks: WOOD_PLANKS,
    tileAcross: WOOD_TILE_ACROSS,
    tileAlong: WOOD_TILE_ALONG,
    ...WOOD,
  });
  keep(wood.map);
  keep(wood.normalMap);
  keep(wood.roughnessMap);
  const table = new THREE.MeshStandardMaterial({
    map: wood.map,
    normalMap: wood.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: wood.roughnessMap,
    roughness: 1,
  });

  const paper = createPaperTextures({
    size: coarse ? 256 : 512,
    seed: 23,
    color: PLATE_PAPER,
    creases: false,
    roughness: 0.88,
  });
  keep(paper.map);
  keep(paper.normalMap);
  keep(paper.roughnessMap);
  const plate = new THREE.MeshStandardMaterial({
    map: paper.map,
    normalMap: paper.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughnessMap: paper.roughnessMap,
    roughness: 1,
  });

  const materials = [chizito, crumb, ...palito, table, plate];
  for (const m of materials) leafLight.patch(m);

  return {
    leafLight,
    chizito,
    crumb,
    palito,
    table,
    plate,
    dispose() {
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

let cache: ChizitoAssets | null = null;
let users = 0;
let disposeTimer: number | undefined;

export function acquireChizitoAssets(maxAnisotropy: number): ChizitoAssets {
  users++;
  window.clearTimeout(disposeTimer);
  if (!cache) cache = buildAssets(maxAnisotropy);
  return cache;
}

/**
 * Libera con un poco de demora: en desarrollo StrictMode desmonta y vuelve a
 * montar enseguida, y regenerar todo sería tirar medio segundo.
 */
export function releaseChizitoAssets() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  window.clearTimeout(disposeTimer);
  disposeTimer = window.setTimeout(() => {
    if (users === 0 && cache) {
      cache.dispose();
      cache = null;
    }
  }, 1500);
}
