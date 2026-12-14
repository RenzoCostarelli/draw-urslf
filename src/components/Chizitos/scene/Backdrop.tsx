import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import * as THREE from "three";
import fondoUrl from "../../../assets/Chizitos/Fondo1.jpeg";
import { BACKGROUND } from "./lighting";

/**
 * Fondo: la foto del patio, fuera de foco, detrás de la mesa.
 *
 * El desenfoque se hace una vez en CPU: la foto se reduce a ~480 px de ancho y
 * se le pasan tres box blur (≈ gaussiana); al estirarla a pantalla completa
 * con filtrado lineal queda suave, como fuera de la profundidad de campo.
 *
 * Es el fondo plano de la escena (`scene.background`), encuadrado tipo
 * `object-fit: cover` con un margen, y ese margen se usa para un poco de
 * paralaje: al girar o inclinar la cámara la foto se corre un poco, como algo
 * lejano. Mientras carga, el color liso de siempre.
 */

/** Ancho al que se reduce la foto antes de desenfocarla. */
const BLUR_WIDTH = 480;
/** Radio de cada pasada de box blur (px de la foto reducida). */
const BLUR_RADIUS = 2;
/** Cuánto más grande que "cover" se encuadra (el margen del paralaje). */
const ZOOM = 1.25;
/** Altura de la foto que queda en el centro de la pantalla (0 abajo, 1 arriba). */
const ANCHOR_Y = 0.42;
/** Ángulos de la cámara por defecto (ver el Canvas): ahí la foto queda centrada. */
const HOME_AZIMUTH = Math.atan2(1.9, 4.7);
const HOME_ELEVATION = 0.2;
/** Brillo de la foto: un poco por debajo de la mesa al sol, para que no compita. */
const INTENSITY = 0.85;

/**
 * Niebla, medida desde el blanco de la cámara (el plato): arranca un poco
 * detrás y se cierra antes del borde lejano de la mesa, que así se pierde en un
 * color sacado de la foto. Se recalcula con el zoom, para que el plato nunca
 * quede neblinoso.
 *
 * Probado y descartado: que la niebla de la mesa leyera la foto que tiene
 * detrás en pantalla. Se veía como un reflejo de la foto sobre la mesa y se
 * desfasaba con la resolución y el postproceso.
 */
const FOG_NEAR = 3.5;
const FOG_FAR = 13;
/** Franja de la foto (de arriba hacia abajo) cuyo color promedio tiñe la niebla. */
const HORIZON_BAND = [0.4, 0.65];
/**
 * Cuánto se aclara ese promedio hacia el blanco, en sRGB (en lineal, lo mismo
 * lo deja casi blanco): tal cual, los árboles y la casa daban una niebla oscura
 * que rodeaba la mesa como una viñeta.
 */
const FOG_LIFT = 0.25;

const ORIGIN = new THREE.Vector3();
const offset = new THREE.Vector3();

function boxBlur(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, r: number, horizontal: boolean) {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 4 : w * 4;
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w * 4 : line * 4;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[base + Math.min(Math.max(k, 0), len - 1) * step + c];
      for (let i = 0; i < len; i++) {
        dst[base + i * step + c] = sum * norm;
        const add = Math.min(i + r + 1, len - 1);
        const sub = Math.max(i - r, 0);
        sum += src[base + add * step + c] - src[base + sub * step + c];
      }
    }
  }
}

function blurredTexture(img: HTMLImageElement): { texture: THREE.CanvasTexture; fog: THREE.Color } {
  const w = BLUR_WIDTH;
  const h = Math.round((img.naturalHeight / img.naturalWidth) * w);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  const image = ctx.getImageData(0, 0, w, h);
  const a = image.data;
  const b = new Uint8ClampedArray(a.length);
  for (let pass = 0; pass < 3; pass++) {
    boxBlur(a, b, w, h, BLUR_RADIUS, true);
    boxBlur(b, a, w, h, BLUR_RADIUS, false);
  }
  ctx.putImageData(image, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  // color de la niebla: el promedio de la franja de la foto que queda detrás del borde de la mesa
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.round(h * HORIZON_BAND[0]); y < Math.round(h * HORIZON_BAND[1]); y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) sum[k] += a[i + k];
      n++;
    }
  }
  const lift = (v: number) => v / n / 255 + (1 - v / n / 255) * FOG_LIFT;
  const fog = new THREE.Color().setRGB(lift(sum[0]), lift(sum[1]), lift(sum[2]), THREE.SRGBColorSpace);
  fog.multiplyScalar(INTENSITY);
  return { texture: tex, fog };
}

export default function Backdrop() {
  const get = useThree((s) => s.get);
  const [photo, setPhoto] = useState<{ texture: THREE.CanvasTexture; fog: THREE.Color } | null>(null);
  const texture = photo?.texture ?? null;

  useEffect(() => {
    let cancelled = false;
    let tex: THREE.CanvasTexture | null = null;
    const img = new Image();
    img.src = fondoUrl;
    img
      .decode()
      .then(() => {
        if (cancelled) return;
        const result = blurredTexture(img);
        tex = result.texture;
        setPhoto(result);
      })
      .catch(() => {
        /* sin foto: queda el color liso */
      });
    return () => {
      cancelled = true;
      tex?.dispose();
    };
  }, []);

  useEffect(() => {
    const { scene } = get();
    scene.background = photo?.texture ?? new THREE.Color(BACKGROUND);
    scene.backgroundIntensity = INTENSITY;
    // la niebla funde el fondo de la mesa con la foto (y disimula que el fondo es plano)
    scene.fog = new THREE.Fog(photo?.fog ?? BACKGROUND, 7, 16);
    return () => {
      scene.background = null;
      scene.fog = null;
    };
  }, [get, photo]);

  useFrame((state) => {
    const target = (state.controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? ORIGIN;
    const d = offset.subVectors(state.camera.position, target);
    const fog = state.scene.fog;
    if (fog instanceof THREE.Fog) {
      const reach = d.length();
      fog.near = reach + FOG_NEAR;
      fog.far = reach + FOG_FAR;
    }

    if (!texture) return;
    const img = texture.image as HTMLCanvasElement;
    const screen = state.size.width / Math.max(state.size.height, 1);
    const photoAspect = img.width / img.height;
    // fracción de la foto que entra en pantalla
    const sx = (screen > photoAspect ? 1 : screen / photoAspect) / ZOOM;
    const sy = (screen > photoAspect ? photoAspect / screen : 1) / ZOOM;
    const azimuth = Math.atan2(d.x, d.z);
    const elevation = Math.asin(THREE.MathUtils.clamp(d.y / Math.max(d.length(), 1e-6), -1, 1));
    // girar la cámara hacia un lado corre la foto al otro; mirar más desde arriba la sube
    const px = -Math.sin(azimuth - HOME_AZIMUTH);
    const py = THREE.MathUtils.clamp(-(elevation - HOME_ELEVATION) * 1.5, -1, 1);

    const cx = THREE.MathUtils.clamp(0.5 + px * (1 - sx) * 0.5, sx / 2, 1 - sx / 2);
    const cy = THREE.MathUtils.clamp(ANCHOR_Y + py * (1 - sy) * 0.5, sy / 2, 1 - sy / 2);
    texture.repeat.set(sx, sy);
    texture.offset.set(cx - sx / 2, cy - sy / 2);
  });

  return null;
}
