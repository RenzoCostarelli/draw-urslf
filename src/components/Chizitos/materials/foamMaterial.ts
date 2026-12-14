import * as THREE from "three";
import type { FoamTextures } from "../textures/foamTextures";
import { addShaderPatch, expandInclude, patchText } from "./shaderPatch";

/**
 * Material de espuma (chizito y miga del palito): MeshPhysicalMaterial con un
 * parche que agrega
 *
 * 1. Mapeo triplanar en espacio objeto de la textura de poros. La cápsula
 *    deformada no tiene UVs limpias; así los poros no se estiran y viajan con
 *    la pieza cuando se mueve. Normales con "whiteout blend".
 * 2. Cavidad: los poros oscurecen el color y tapan la luz ambiente.
 * 3. Grano de polvo con brillo desparejo y zonas grasosas más brillantes
 *    (atributo `aChz.y`).
 * 4. Dispersión subsuperficial falsa, solo con la luz principal:
 *    - difuso "wrap" teñido: la luz se mete más allá del terminador;
 *    - transluminancia a contraluz, más fuerte donde la pieza es fina
 *      (atributo `aChz.x` = radio local).
 * 5. Destellos de aceite: el objeto se divide en celditas; algunas tienen una
 *    micro-normal al azar y destellan cuando reflejan el sol hacia la cámara.
 *    Se apagan cuando la celdita es más chica que un píxel (si no, titilan).
 */

export interface FoamMaterialOptions {
  textures: FoamTextures;
  /** Repeticiones de la textura por unidad (1 / tamaño del parche). */
  scale: number;
  normalStrength: number;
  cavity: number;
  /** Contraste del brillo del grano (canal B de la textura). */
  grain: number;
  /** Cuánto bajan la rugosidad las zonas grasosas. */
  oil: number;
  scatterColor: THREE.ColorRepresentation;
  /** Multiplica la luz ambiente difusa (dispersión de la luz de relleno). */
  ambientTint: THREE.ColorRepresentation;
  wrap: number;
  translucency: number;
  /** Atenuación de la translucidez con el radio local. */
  thicknessFalloff: number;
  roughness: number;
  /**
   * Reflejo especular (también el rasante del borde). El polvo casi no refleja:
   * con el valor por defecto el borde al sol brilla y el desenfoque lo vuelve halo.
   */
  specular: number;
  /** Película de aceite: un reflejo suave por encima del relieve. */
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenColor: THREE.ColorRepresentation;
  sheenRoughness: number;
  glint: {
    /** Celditas por unidad. */
    scale: number;
    /** Fracción de celditas que pueden destellar. */
    density: number;
    intensity: number;
    /** Exponente del lóbulo: más alto, destello más chico. */
    sharpness: number;
  };
}

const vertexPars = /* glsl */ `
  attribute vec2 aChz;
  varying vec3 vFoamPos;
  varying vec3 vFoamNormal;
  varying vec3 vFoamAxisX;
  varying vec3 vFoamAxisY;
  varying vec3 vFoamAxisZ;
  varying vec2 vFoamData;
`;

const vertexMain = /* glsl */ `
  vFoamPos = transformed;
  vFoamNormal = objectNormal;
  // ejes del objeto en espacio vista: para pasar la normal triplanar a vista
  #ifdef USE_INSTANCING
    // migas: cada instancia gira por su cuenta
    mat3 foamInstance = mat3( instanceMatrix );
    vFoamAxisX = normalize( normalMatrix * ( foamInstance * vec3( 1.0, 0.0, 0.0 ) ) );
    vFoamAxisY = normalize( normalMatrix * ( foamInstance * vec3( 0.0, 1.0, 0.0 ) ) );
    vFoamAxisZ = normalize( normalMatrix * ( foamInstance * vec3( 0.0, 0.0, 1.0 ) ) );
  #else
    vFoamAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
    vFoamAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
    vFoamAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
  #endif
  vFoamData = aChz;
`;

const fragmentPars = /* glsl */ `
  varying vec3 vFoamPos;
  varying vec3 vFoamNormal;
  varying vec3 vFoamAxisX;
  varying vec3 vFoamAxisY;
  varying vec3 vFoamAxisZ;
  varying vec2 vFoamData;
  uniform sampler2D uFoamNormalMap;
  uniform sampler2D uFoamDataMap;
  uniform float uFoamScale;
  uniform float uFoamNormalStrength;
  uniform float uFoamCavity;
  uniform float uFoamGrain;
  uniform float uFoamOil;
  uniform vec3 uFoamScatter;
  uniform vec3 uFoamAmbientTint;
  uniform float uFoamWrap;
  uniform float uFoamTranslucency;
  uniform float uFoamThickness;
  uniform float uFoamGlintScale;
  uniform float uFoamGlintDensity;
  uniform float uFoamGlintIntensity;
  uniform float uFoamGlintSharpness;
`;

const fragmentFunctions = /* glsl */ `
  // 1 de cerca, 0 cuando las celditas de los destellos son más chicas que un píxel
  float foamGlintFade = 0.0;

  vec3 foamWeights( vec3 n ) {
    vec3 w = pow( abs( n ), vec3( 4.0 ) );
    return w / ( w.x + w.y + w.z );
  }

  // hashes sin seno (Dave Hoskins)
  float foamHash13( vec3 p3 ) {
    p3 = fract( p3 * 0.1031 );
    p3 += dot( p3, p3.zyx + 31.32 );
    return fract( ( p3.x + p3.y ) * p3.z );
  }

  vec3 foamHash33( vec3 p3 ) {
    p3 = fract( p3 * vec3( 0.1031, 0.1030, 0.0973 ) );
    p3 += dot( p3, p3.yxz + 33.33 );
    return fract( ( p3.xxy + p3.yxx ) * p3.zyx );
  }

  void foamGlints( const in vec3 lightDir, const in vec3 lightColor, const in vec3 n, const in vec3 v,
                   inout ReflectedLight rl ) {
    if ( foamGlintFade <= 0.0 || dot( n, lightDir ) <= 0.0 ) return;
    vec3 cell = floor( vFoamPos * uFoamGlintScale );
    if ( foamHash13( cell ) > uFoamGlintDensity ) return;
    // micro-normal al azar, fija al objeto
    vec3 j = foamHash33( cell + 17.0 ) - 0.5;
    vec3 jitter = j.x * vFoamAxisX + j.y * vFoamAxisY + j.z * vFoamAxisZ;
    // ±30° alrededor de la normal: muchas celditas destellan del lado del sol
    vec3 mn = normalize( n + jitter * 0.6 );
    float glint = pow( max( dot( mn, normalize( lightDir + v ) ), 0.0 ), uFoamGlintSharpness );
    rl.directSpecular += lightColor * glint * uFoamGlintIntensity * foamGlintFade;
  }

  void foamScatter( const in vec3 lightDir, const in vec3 rawColor, const in vec3 shadowedColor,
                    const in vec3 n, const in vec3 v, const in vec3 albedo, inout ReflectedLight rl ) {
    float ndl = dot( n, lightDir );
    // solo lo que el wrap agrega por encima de Lambert
    float wrapped = max( ( ndl + uFoamWrap ) / ( 1.0 + uFoamWrap ), 0.0 ) - max( ndl, 0.0 );
    // a mitad de camino entre la luz con y sin sombra: ablanda el terminador
    vec3 light = mix( shadowedColor, rawColor, 0.55 );
    float thin = exp( - vFoamData.x * uFoamThickness );
    vec3 h = normalize( lightDir + n * 0.4 );
    float back = pow( clamp( dot( v, - h ), 0.0, 1.0 ), 3.0 ) * thin * uFoamTranslucency;
    // el wrap es difuso extra (con el color de la pieza); la contraluz usa su propio
    // color: multiplicarlo por el albedo saturaría hacia el rojo
    rl.directDiffuse += light * ( albedo * wrapped + uFoamScatter * back ) * RECIPROCAL_PI;
  }
`;

const sampleTriplanar = /* glsl */ `
  #include <color_fragment>
  vec3 foamN = normalize( vFoamNormal );
  vec3 foamW = foamWeights( foamN );
  vec3 foamP = vFoamPos * uFoamScale;
  vec2 foamUvX = foamP.zy;
  vec2 foamUvY = foamP.xz + vec2( 0.37, 0.71 );
  vec2 foamUvZ = foamP.xy + vec2( 0.53, 0.19 );
  vec4 foamData = texture2D( uFoamDataMap, foamUvX ) * foamW.x
                + texture2D( uFoamDataMap, foamUvY ) * foamW.y
                + texture2D( uFoamDataMap, foamUvZ ) * foamW.z;
  float foamCavity = foamData.r;
  // aceite: zonas grandes de la pieza (atributo) y manchas de la textura
  float foamOilAmount = clamp( max( vFoamData.y, foamData.a ), 0.0, 1.0 );
  foamGlintFade = ( 1.0 - smoothstep( 0.6, 2.0, length( fwidth( vFoamPos * uFoamGlintScale ) ) ) )
                * ( 1.0 - foamCavity );
  // los poros se oscurecen hacia un amarillo más saturado (la luz que rebota
  // adentro de la espuma se tiñe), no hacia el gris
  diffuseColor.rgb *= 1.0 - uFoamCavity * foamCavity * vec3( 0.45, 0.6, 0.85 );
  diffuseColor.rgb *= 1.0 + ( foamData.b - 0.5 ) * uFoamGrain;
`;

const roughness = /* glsl */ `
  #include <roughnessmap_fragment>
  roughnessFactor = clamp( mix( roughnessFactor, foamData.g, 0.7 ) - foamOilAmount * uFoamOil, 0.2, 1.0 );
`;

// Película de aceite: el clearcoat se concentra en las manchas aceitosas
const oilCoat = /* glsl */ `
  #include <lights_physical_fragment>
  #ifdef USE_CLEARCOAT
    material.clearcoat = saturate( material.clearcoat * mix( 0.3, 1.5, foamOilAmount ) );
    material.clearcoatRoughness = mix( material.clearcoatRoughness, max( material.clearcoatRoughness * 0.55, 0.06 ), foamOilAmount );
  #endif
`;

const normalTriplanar = /* glsl */ `
  vec3 foamTnX = texture2D( uFoamNormalMap, foamUvX ).xyz * 2.0 - 1.0;
  vec3 foamTnY = texture2D( uFoamNormalMap, foamUvY ).xyz * 2.0 - 1.0;
  vec3 foamTnZ = texture2D( uFoamNormalMap, foamUvZ ).xyz * 2.0 - 1.0;
  foamTnX.xy *= uFoamNormalStrength;
  foamTnY.xy *= uFoamNormalStrength;
  foamTnZ.xy *= uFoamNormalStrength;
  // whiteout blend: suma las pendientes del mapa a la normal de la superficie
  foamTnX = vec3( foamTnX.xy + foamN.zy, abs( foamTnX.z ) * foamN.x );
  foamTnY = vec3( foamTnY.xy + foamN.xz, abs( foamTnY.z ) * foamN.y );
  foamTnZ = vec3( foamTnZ.xy + foamN.xy, abs( foamTnZ.z ) * foamN.z );
  vec3 foamObjN = normalize( foamTnX.zyx * foamW.x + foamTnY.xzy * foamW.y + foamTnZ.xyz * foamW.z );
  normal = normalize( foamObjN.x * vFoamAxisX + foamObjN.y * vFoamAxisY + foamObjN.z * vFoamAxisZ );
`;

const occlusion = /* glsl */ `
  #include <aomap_fragment>
  float foamOcclusion = 1.0 - uFoamCavity * foamCavity;
  // la luz ambiente que entra en la espuma sale teñida de su color: las sombras
  // quedan cálidas y no tiran a lima con el relleno frío o la luz entre hojas
  reflectedLight.indirectDiffuse *= foamOcclusion * uFoamAmbientTint;
  reflectedLight.indirectSpecular *= mix( 1.0, foamOcclusion, 0.7 );
`;

const DIR_HEADER = "#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )";
const DIR_SHADOW = "#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )";
const RE_DIRECT =
  "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );";

export function createFoamMaterial(o: FoamMaterialOptions) {
  const material = new THREE.MeshPhysicalMaterial({
    color: "#ffffff",
    vertexColors: true,
    roughness: o.roughness,
    metalness: 0,
    specularIntensity: o.specular,
    clearcoat: o.clearcoat,
    clearcoatRoughness: o.clearcoatRoughness,
    sheen: o.sheen,
    sheenColor: new THREE.Color(o.sheenColor),
    sheenRoughness: o.sheenRoughness,
  });

  const uniforms: Record<string, THREE.IUniform> = {
    uFoamNormalMap: { value: o.textures.normal },
    uFoamDataMap: { value: o.textures.data },
    uFoamScale: { value: o.scale },
    uFoamNormalStrength: { value: o.normalStrength },
    uFoamCavity: { value: o.cavity },
    uFoamGrain: { value: o.grain },
    uFoamOil: { value: o.oil },
    uFoamScatter: { value: new THREE.Color(o.scatterColor) },
    uFoamAmbientTint: { value: new THREE.Color(o.ambientTint) },
    uFoamWrap: { value: o.wrap },
    uFoamTranslucency: { value: o.translucency },
    uFoamThickness: { value: o.thicknessFalloff },
    uFoamGlintScale: { value: o.glint.scale },
    uFoamGlintDensity: { value: o.glint.density },
    uFoamGlintIntensity: { value: o.glint.intensity },
    uFoamGlintSharpness: { value: o.glint.sharpness },
  };
  material.userData.foamUniforms = uniforms;

  addShaderPatch(material, "foam", (shader) => {
    Object.assign(shader.uniforms, uniforms);

    let vs = shader.vertexShader;
    vs = patchText(vs, "#include <common>", `#include <common>\n${vertexPars}`, "foam v common");
    vs = patchText(vs, "#include <begin_vertex>", `#include <begin_vertex>\n${vertexMain}`, "foam begin_vertex");
    shader.vertexShader = vs;

    let fs = shader.fragmentShader;
    fs = patchText(fs, "#include <common>", `#include <common>\n${fragmentPars}`, "foam f common");
    fs = patchText(fs, "void main() {", `${fragmentFunctions}\nvoid main() {`, "foam main");
    fs = patchText(fs, "#include <color_fragment>", sampleTriplanar, "foam color");
    fs = patchText(fs, "#include <roughnessmap_fragment>", roughness, "foam roughness");
    fs = patchText(fs, "#include <normal_fragment_maps>", normalTriplanar, "foam normal");
    fs = patchText(fs, "#include <aomap_fragment>", occlusion, "foam ao");
    fs = patchText(fs, "#include <lights_physical_fragment>", oilCoat, "foam oil coat");

    // Dispersión: solo en el loop de luces direccionales
    fs = expandInclude(fs, "lights_fragment_begin");
    const at = fs.indexOf(DIR_HEADER);
    if (at < 0) {
      if (import.meta.env.DEV) console.warn("[foam] no se encontró el loop de luces direccionales");
    } else {
      let tail = fs.slice(at);
      tail = patchText(tail, DIR_HEADER, `vec3 foamRawLight = vec3( 0.0 );\n${DIR_HEADER}`, "foam dir header");
      tail = patchText(tail, DIR_SHADOW, `foamRawLight = directLight.color;\n\t\t${DIR_SHADOW}`, "foam raw light");
      tail = patchText(
        tail,
        RE_DIRECT,
        `${RE_DIRECT}
		foamScatter( directLight.direction, foamRawLight, directLight.color, geometryNormal, geometryViewDir, material.diffuseColor, reflectedLight );
		foamGlints( directLight.direction, directLight.color, geometryNormal, geometryViewDir, reflectedLight );`,
        "foam scatter",
      );
      fs = fs.slice(0, at) + tail;
    }
    shader.fragmentShader = fs;
  });

  return material;
}
