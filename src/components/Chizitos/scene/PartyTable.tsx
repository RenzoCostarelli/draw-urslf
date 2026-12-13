import { useEffect, useMemo } from "react";
import { TABLECLOTH_SIZE } from "../assets";
import { createPlateGeometry } from "../geometry/plateGeometry";
import { useChizitoAssets } from "../useChizitoAssets";

/** Mesa del cumpleaños: mantel de papel con pliegues y el plato de cartón (el ring). */
export default function PartyTable() {
  const { tablecloth, plate } = useChizitoAssets();
  const plateGeometry = useMemo(() => createPlateGeometry(), []);
  useEffect(() => () => plateGeometry.dispose(), [plateGeometry]);

  return (
    <>
      <mesh rotation-x={-Math.PI / 2} material={tablecloth} receiveShadow>
        <planeGeometry args={[TABLECLOTH_SIZE, TABLECLOTH_SIZE]} />
      </mesh>
      <mesh geometry={plateGeometry} material={plate} castShadow receiveShadow />
    </>
  );
}
