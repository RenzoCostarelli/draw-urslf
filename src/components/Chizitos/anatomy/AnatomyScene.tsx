import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import Doll from "../pieces/Doll";
import AnatomyOverlay from "./AnatomyOverlay";

interface AnatomySceneProps {
  design: DollDesign;
  anatomy: Anatomy;
  overlay: boolean;
}

/** Un muñeco parado en el centro del plato, con la capa de debug del análisis. */
export default function AnatomyScene({ design, anatomy, overlay }: AnatomySceneProps) {
  return (
    <group position-y={PLATE_FLOOR_Y - anatomy.groundY}>
      <Doll design={design} />
      {overlay && <AnatomyOverlay design={design} anatomy={anatomy} />}
    </group>
  );
}
