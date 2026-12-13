import * as THREE from "three";
import { addShaderPatch, expandInclude, patchText } from "./shaderPatch";

/**
 * Sol filtrado por hojas: la sombra de ramas cercanas y de una copa lejana
 * sobre la mesa y las piezas, moviéndose apenas con el viento.
 *
 * Las hojas están en planos perpendiculares al sol (ver `leafTextures.ts`), así
 * que las coordenadas de un fragmento sobre ese plano son su proyección en dos
 * ejes perpendiculares al sol: no hace falta trazar ningún rayo. La distancia a
 * lo largo del sol hasta cada capa da la penumbra (crece con la distancia, como
 * en una foto: la rama cercana se ve nítida y la copa, en manchas difusas) y el
 * campo de distancia de la textura se desenfoca con un `smoothstep` de ese
 * ancho. Sobre la mesa, el sol bajo estira cada hoja a lo largo de la luz.
 *
 * Multiplica solo la luz principal (índice 0, la direccional que proyecta
 * sombras). Las hojas dejan pasar un poco de luz verdosa.
 */

export interface LeafLightConfig {
  /** Dirección hacia el sol (se normaliza). */
  sunDirection: THREE.Vector3;
  /** Lado del mosaico de hojas sobre el plano (el de la textura). */
  tile: number;
  /** Corrimiento del mosaico sobre el plano: encuadra qué ramas caen sobre el plato. */
  offset: THREE.Vector2;
  /** Distancia desde el origen, a lo largo del rayo de sol, a la rama cercana y a la copa. */
  distance: THREE.Vector2;
  /** Penumbra por unidad de distancia (el tamaño aparente del sol). */
  softness: number;
  /** Rango (±) de los campos de distancia de cada capa (el mismo de la textura). */
  range: readonly [near: number, far: number];
  /** Luz que atraviesa una hoja (color lineal). */
  transmission: THREE.Color;
  /** Vaivén del viento de cada capa (cercana, lejana), en unidades. */
  sway: THREE.Vector2;
}

const vertexPars = /* glsl */ `
  varying vec3 vLLWorld;
`;

const vertexMain = /* glsl */ `
#ifdef USE_INSTANCING
  vLLWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vLLWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
`;

const fragmentPars = /* glsl */ `
  varying vec3 vLLWorld;
  uniform sampler2D uLLMap;
  uniform vec3 uLLSun;
  uniform vec3 uLLAxisX;
  uniform vec3 uLLAxisY;
  uniform float uLLTile;
  uniform vec2 uLLOffset;
  uniform vec2 uLLDistance;
  uniform vec2 uLLRange;
  uniform float uLLSoftness;
  uniform vec3 uLLTransmission;
  uniform vec2 uLLSway;
  uniform float uLLTime;

  // Viento: un vaivén de toda la rama y ondas que recorren el follaje,
  // así cada grupo de hojas se mueve un poco distinto
  vec2 llWind( vec2 w, float phase ) {
    float t = uLLTime;
    vec2 gust = vec2(
      sin( t * 0.53 + phase ) + 0.5 * sin( t * 1.31 + phase * 1.7 ),
      sin( t * 0.71 + phase * 0.6 ) + 0.4 * sin( t * 1.73 + phase * 2.3 )
    );
    vec2 ripple = vec2(
      sin( dot( w, vec2( 1.3, 0.7 ) ) + t * 1.9 + phase ),
      sin( dot( w, vec2( -0.6, 1.1 ) ) + t * 2.3 + phase * 1.3 )
    );
    return gust * 0.6 + ripple * 0.4;
  }

  float llLayer( float field, float range, float distanceToLayer ) {
    float d = ( field - 0.5 ) * 2.0 * range;
    float b = max( distanceToLayer, 0.0 ) * uLLSoftness + 0.004;
    return smoothstep( -b, b, d );
  }

  vec3 leafLight( vec3 p ) {
    vec2 w = vec2( dot( p, uLLAxisX ), dot( p, uLLAxisY ) ) + uLLOffset;
    float along = dot( p, uLLSun );
    vec2 wNear = w + uLLSway.x * llWind( w, 0.0 );
    vec2 wFar = w + uLLSway.y * llWind( w * 0.6, 2.1 );
    float nearLit = llLayer( texture2D( uLLMap, wNear / uLLTile + 0.5 ).r, uLLRange.x, uLLDistance.x - along );
    float farLit = llLayer( texture2D( uLLMap, wFar / uLLTile + 0.5 ).g, uLLRange.y, uLLDistance.y - along );
    return mix( uLLTransmission, vec3( 1.0 ), nearLit ) * mix( uLLTransmission, vec3( 1.0 ), farLit );
  }
`;

export class LeafLight {
  readonly uniforms: Record<string, THREE.IUniform>;
  /** Dirección hacia el sol (normalizada): para ubicar la luz principal. */
  readonly sunDirection: THREE.Vector3;

  constructor(c: LeafLightConfig, map: THREE.Texture) {
    const sun = c.sunDirection.clone().normalize();
    this.sunDirection = sun;

    // Ejes del plano perpendicular al sol: X horizontal, Y hacia arriba
    const up = new THREE.Vector3(0, 1, 0);
    const axisY = up.clone().addScaledVector(sun, -sun.dot(up)).normalize();
    const axisX = new THREE.Vector3().crossVectors(axisY, sun).normalize();

    this.uniforms = {
      uLLMap: { value: map },
      uLLSun: { value: sun },
      uLLAxisX: { value: axisX },
      uLLAxisY: { value: axisY },
      uLLTile: { value: c.tile },
      uLLOffset: { value: c.offset.clone() },
      uLLDistance: { value: c.distance.clone() },
      uLLRange: { value: new THREE.Vector2(c.range[0], c.range[1]) },
      uLLSoftness: { value: c.softness },
      uLLTransmission: { value: c.transmission.clone() },
      uLLSway: { value: c.sway.clone() },
      uLLTime: { value: 0 },
    };
  }

  /** Avanza el viento (segundos). */
  setTime(seconds: number) {
    this.uniforms.uLLTime.value = seconds;
  }

  /** Aplica las hojas a un material iluminado (Standard o Physical). */
  patch(material: THREE.Material) {
    addShaderPatch(material, "leaf-light", (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      let vs = patchText(shader.vertexShader, "#include <common>", `#include <common>\n${vertexPars}`, "ll common");
      vs = patchText(vs, "#include <project_vertex>", `#include <project_vertex>\n${vertexMain}`, "ll project_vertex");
      shader.vertexShader = vs;

      let fs = patchText(shader.fragmentShader, "#include <common>", `#include <common>\n${fragmentPars}`, "ll common");
      // una vez por fragmento, antes del loop de luces (que otro parche puede haber expandido)
      fs = patchText(
        fs,
        "#include <lights_physical_fragment>",
        "vec3 llSunFilter = leafLight( vLLWorld );\n#include <lights_physical_fragment>",
        "ll before lights",
      );
      fs = expandInclude(fs, "lights_fragment_begin");
      fs = patchText(
        fs,
        "getDirectionalLightInfo( directionalLight, directLight );",
        `getDirectionalLightInfo( directionalLight, directLight );
		if ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= llSunFilter;`,
        "ll directional",
      );
      shader.fragmentShader = fs;
    });
  }
}
