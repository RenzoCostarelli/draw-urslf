import type { ThreeElements } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { biteGeometry, createChizitoGeometry } from "../geometry/chizitoGeometry";
import { chizitoFromModel } from "../geometry/chizitoModel";
import { CHIZITO_TYPES, type ChizitoTypeId } from "../model/catalog";
import type { Bite } from "../model/design";
import { useChizitoAssets } from "../useChizitoAssets";
import { noRaycast } from "./raycast";

type ChizitoProps = ThreeElements["group"] & {
  type: ChizitoTypeId;
  seed: number;
  /** Pedazos que le sacaron los golpes (espacio local). */
  bites?: Bite[];
  /** Reemplaza el material (fantasmas y resaltados). */
  material?: THREE.Material;
  /** Fantasma: no recibe el mouse ni hace sombra. */
  ghost?: boolean;
  /** Id de la pieza en el diseño, para saber qué tocó el mouse. */
  partId?: string;
};

/** Un chizito del catálogo. El eje largo va en Y local, centrado en el origen. */
export default function Chizito({ type, seed, bites, material, ghost = false, partId, ...props }: ChizitoProps) {
  const { chizito, models } = useChizitoAssets();
  const model = models[type];
  const base = useMemo(
    () =>
      model
        ? chizitoFromModel(model, CHIZITO_TYPES[type].shape, seed)
        : createChizitoGeometry(CHIZITO_TYPES[type].shape, seed),
    [model, type, seed],
  );
  useEffect(() => () => base.dispose(), [base]);
  // cada mordida nueva parte de la geometría sana (es más barato que regenerarla)
  const geometry = useMemo(() => (bites?.length ? biteGeometry(base, bites, seed) : base), [base, bites, seed]);
  useEffect(() => () => void (geometry !== base && geometry.dispose()), [geometry, base]);

  return (
    <group {...props} userData={partId ? { partId } : {}}>
      <mesh
        geometry={geometry}
        material={material ?? chizito}
        castShadow={!ghost}
        receiveShadow={!ghost}
        raycast={ghost ? noRaycast : THREE.Mesh.prototype.raycast}
      />
    </group>
  );
}
