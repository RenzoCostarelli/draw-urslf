import * as THREE from "three";
import { addShaderPatch, expandInclude, patchText } from "./shaderPatch";

/**
 * Luz de ventana: el sol de la tarde entra por una ventana y el marco proyecta
 * su sombra sobre la mesa (adaptado del rig de estudio).
 *
 * El desenfoque de una sombra crece con la distancia entre lo que tapa y lo que
 * recibe: para cada fragmento se traza un rayo hacia el sol, se lo corta con el
 * plano de la pared y el hueco y los parantes se evalúan analíticamente con una
 * penumbra proporcional a esa distancia. Multiplica solo la luz principal
 * (índice 0, la direccional que proyecta sombras).
 */

export interface WindowLightConfig {
  /** Dirección hacia el sol (se normaliza). */
  sunDirection: THREE.Vector3;
  /** Punto de la mesa que queda en el centro del rectángulo de sol. */
  focus: THREE.Vector3;
  /** Distancia horizontal desde el foco hasta la pared de la ventana. */
  wallDistance: number;
  /** Medio ancho y medio alto del hueco de la ventana. */
  windowHalfSize: THREE.Vector2;
  /** Paños de la ventana (columnas, filas). */
  panes: THREE.Vector2;
  /** Medio espesor de los parantes del marco. */
  mullion: number;
  /** Difuminado del marco por unidad de distancia. */
  softness: number;
}

const fragmentGlsl = /* glsl */ `
  varying vec3 vWLWorld;
  uniform vec3 uWLSun;
  uniform vec3 uWLWallN;
  uniform vec3 uWLWallU;
  uniform float uWLWallDist;
  uniform vec2 uWLWindowCenter;
  uniform vec2 uWLWindowHalf;
  uniform vec2 uWLPanes;
  uniform float uWLMullion;
  uniform float uWLSoftness;

  float wlSoftInside(float x, float h, float b) {
    return smoothstep(-b, b, h - abs(x));
  }

  float wlBarDistance(float x, float halfSize, float n) {
    float cell = 2.0 * halfSize / n;
    return abs(fract((x + halfSize) / cell + 0.5) - 0.5) * cell;
  }

  float windowLight(vec3 p) {
    float sunOut = dot(uWLSun, uWLWallN);
    if (sunOut <= 0.0) return 0.0;
    float tW = (uWLWallDist - dot(p, uWLWallN)) / sunOut;
    vec3 qW = p + uWLSun * tW;
    vec2 w = vec2(dot(qW, uWLWallU), qW.y) - uWLWindowCenter;
    float b = max(tW, 0.0) * uWLSoftness + 0.004;
    float opening = wlSoftInside(w.x, uWLWindowHalf.x, b) * wlSoftInside(w.y, uWLWindowHalf.y, b);
    float barsX = smoothstep(uWLMullion - b, uWLMullion + b, wlBarDistance(w.x, uWLWindowHalf.x, uWLPanes.x));
    float barsY = smoothstep(uWLMullion - b, uWLMullion + b, wlBarDistance(w.y, uWLWindowHalf.y, uWLPanes.y));
    return opening * barsX * barsY;
  }
`;

export class WindowLight {
  readonly uniforms: Record<string, THREE.IUniform>;
  /** Dirección hacia el sol (normalizada): para ubicar la luz principal. */
  readonly sunDirection: THREE.Vector3;

  constructor(c: WindowLightConfig) {
    const sun = c.sunDirection.clone().normalize();
    this.sunDirection = sun;

    // Pared vertical de frente al sol
    const wallN = new THREE.Vector3(sun.x, 0, sun.z).normalize();
    const wallU = new THREE.Vector3(0, 1, 0).cross(wallN).normalize();
    const wallDist = c.focus.dot(wallN) + c.wallDistance;

    // Centro de la ventana: donde el rayo desde el foco hacia el sol corta la pared
    const t = (wallDist - c.focus.dot(wallN)) / sun.dot(wallN);
    const hit = c.focus.clone().addScaledVector(sun, t);

    this.uniforms = {
      uWLSun: { value: sun },
      uWLWallN: { value: wallN },
      uWLWallU: { value: wallU },
      uWLWallDist: { value: wallDist },
      uWLWindowCenter: { value: new THREE.Vector2(hit.dot(wallU), hit.y) },
      uWLWindowHalf: { value: c.windowHalfSize.clone() },
      uWLPanes: { value: c.panes.clone() },
      uWLMullion: { value: c.mullion },
      uWLSoftness: { value: c.softness },
    };
  }

  /** Aplica la ventana a un material iluminado (Standard o Physical). */
  patch(material: THREE.Material) {
    addShaderPatch(material, "window-light", (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = patchText(
        patchText(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vWLWorld;", "wl common"),
        "#include <project_vertex>",
        `#include <project_vertex>
#ifdef USE_INSTANCING
  vWLWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vWLWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
        "wl project_vertex",
      );
      let fs = patchText(shader.fragmentShader, "#include <common>", `#include <common>\n${fragmentGlsl}`, "wl common");
      fs = expandInclude(fs, "lights_fragment_begin");
      fs = patchText(
        fs,
        "getDirectionalLightInfo( directionalLight, directLight );",
        `getDirectionalLightInfo( directionalLight, directLight );
		if ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= windowLight( vWLWorld );`,
        "wl directional",
      );
      shader.fragmentShader = fs;
    });
  }
}
