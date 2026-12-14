import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { useChizitoAssets } from "../useChizitoAssets";
import Backdrop from "./Backdrop";
import { LIGHT, SHADOW_EXTENT } from "./lighting";

// Una sola vez por página: el RectAreaLight necesita sus tablas
RectAreaLightUniformsLib.init();

/**
 * Rig de luces (receta de estudio adaptada a una mesa de cumpleaños):
 * - Entorno RoomEnvironment: reflejos creíbles y luz ambiente suave.
 * - Sol: cálido, con sombras suaves y largas, filtrado por hojas que se mueven con el viento.
 * - Relleno frío del cielo del lado opuesto.
 * - Softbox atrás: el reflejo suave que recorre la corteza brillante del palito.
 * - Hemisferio: rebote cálido de la mesa.
 */
export default function Studio() {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const { leafLight } = useChizitoAssets();

  useFrame((state) => leafLight.setTime(state.clock.elapsedTime));

  useEffect(() => {
    const { scene } = get();
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = LIGHT.environment;
    room.dispose();
    pmrem.dispose();
    return () => {
      if (scene.environment === target.texture) scene.environment = null;
      target.dispose();
    };
  }, [gl, get]);

  const sunPosition = useMemo(
    () => leafLight.sunDirection.clone().multiplyScalar(12),
    [leafLight],
  );

  return (
    <>
      <Backdrop />

      <directionalLight
        position={sunPosition}
        color="#ffdcae"
        intensity={LIGHT.sun}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.004}
        shadow-radius={4}
      >
        <orthographicCamera
          attach="shadow-camera"
          args={[-SHADOW_EXTENT, SHADOW_EXTENT, SHADOW_EXTENT, -SHADOW_EXTENT, 1, 30]}
        />
      </directionalLight>

      <directionalLight position={[3.5, 2.5, 3]} color="#cddbff" intensity={LIGHT.fill} />

      <rectAreaLight
        position={[0.8, 3, -3.6]}
        args={["#ffffff", 2.6, 5.5, 2]}
        onUpdate={(light) => light.lookAt(0, 0, 0)}
      />

      <hemisphereLight args={["#e6eeff", "#efe5d8", LIGHT.hemisphere]} />
    </>
  );
}
