import type { ThreeElements } from "@react-three/fiber";
import { useEffect, useMemo, type Ref } from "react";
import * as THREE from "three";
import { createPalito, type PalitoSegment } from "../geometry/palitoGeometry";
import { PALITO_TYPES, type PalitoTypeId } from "../model/catalog";
import { useChizitoAssets } from "../useChizitoAssets";
import { noRaycast } from "./raycast";

type PalitoProps = ThreeElements["group"] & {
  type: PalitoTypeId;
  seed: number;
  /** Quebrado: cuánto se dobla la bisagra (radianes, alrededor de Z local). */
  hingeAngle?: number;
  /** Palito partido: el pedazo que queda (fracciones del largo). */
  span?: [number, number];
  /** Reemplaza los materiales (fantasmas y resaltados). */
  material?: THREE.Material;
  /** Fantasma: no recibe el mouse ni hace sombra. */
  ghost?: boolean;
  /** Id de la pieza en el diseño, para saber qué tocó el mouse. */
  partId?: string;
  /** Grupo de la bisagra (rotation.z = ángulo), para animarla sin re-render. */
  hingeRef?: Ref<THREE.Group>;
};

/** Un tramo (o el pedazo que queda de él) en su lugar sobre el arco. */
function SegmentMesh({ segment, meshProps }: { segment: PalitoSegment; meshProps: object }) {
  return (
    <group position={segment.offset} rotation-z={segment.angle}>
      <mesh geometry={segment.geometry} {...meshProps} />
    </group>
  );
}

/**
 * Un palito del catálogo: va desde el origen (la punta que se clava) hacia +Y.
 * El quebrado son dos tramos unidos por una bisagra. Un palito partido dibuja
 * solo el pedazo que queda, en el mismo lugar que ocupaba en el entero.
 */
export default function Palito({
  type,
  seed,
  hingeAngle = 0,
  span,
  material,
  ghost = false,
  partId,
  hingeRef,
  ...props
}: PalitoProps) {
  const { palito, crumb } = useChizitoAssets();
  const s0 = span?.[0] ?? 0;
  const s1 = span?.[1] ?? 1;
  const build = useMemo(() => createPalito(PALITO_TYPES[type].shape, seed, [s0, s1]), [type, seed, s0, s1]);
  useEffect(
    () => () => {
      build.first?.geometry.dispose();
      build.second?.geometry.dispose();
    },
    [build],
  );

  const materials = useMemo(
    () => (material ? [material, material] : [palito[seed % palito.length], crumb]),
    [material, palito, crumb, seed],
  );
  const meshProps = {
    material: materials,
    castShadow: !ghost,
    receiveShadow: !ghost,
    raycast: ghost ? noRaycast : THREE.Mesh.prototype.raycast,
  };

  return (
    <group {...props} userData={partId ? { partId } : {}}>
      {build.first && <SegmentMesh segment={build.first} meshProps={meshProps} />}
      {build.second && build.hinge && (
        <group position={build.hinge.pivot}>
          <group rotation-z={hingeAngle} ref={hingeRef}>
            <group position={build.hinge.offset} quaternion={build.hinge.align}>
              <SegmentMesh segment={build.second} meshProps={meshProps} />
            </group>
          </group>
        </group>
      )}
    </group>
  );
}
