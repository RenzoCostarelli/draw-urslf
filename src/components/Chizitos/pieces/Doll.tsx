import type { ThreeElements } from "@react-three/fiber";
import { memo, type Ref } from "react";
import type * as THREE from "three";
import type { DollDesign, Part } from "../model/design";
import Chizito from "./Chizito";
import Palito from "./Palito";

type DollProps = ThreeElements["group"] & { design: DollDesign };

interface PieceProps {
  part: Part;
  material?: THREE.Material;
  ghost?: boolean;
  scale?: number | [number, number, number];
  /** Palito quebrado: grupo de la bisagra, para animarla. */
  hingeRef?: Ref<THREE.Group>;
}

/** Una pieza del diseño en su lugar (también para fantasmas y resaltados). */
export function Piece({ part, material, ghost, scale, hingeRef }: PieceProps) {
  if (part.kind === "chizito") {
    return (
      <Chizito
        type={part.type}
        seed={part.seed}
        bites={part.bites}
        position={part.position}
        quaternion={part.quaternion}
        material={material}
        ghost={ghost}
        partId={ghost ? undefined : part.id}
        scale={scale}
      />
    );
  }
  return (
    <Palito
      type={part.type}
      seed={part.seed}
      position={part.position}
      quaternion={part.quaternion}
      hingeAngle={part.hinge ?? 0}
      span={part.span}
      material={material}
      ghost={ghost}
      partId={ghost ? undefined : part.id}
      scale={scale}
      hingeRef={hingeRef}
    />
  );
}

/** Dibuja un muñeco a partir de su diseño (espacio del muñeco: piso en y = 0, frente +Z). */
function Doll({ design, ...props }: DollProps) {
  return (
    <group {...props}>
      {design.parts.map((part) => (
        <Piece key={part.id} part={part} />
      ))}
    </group>
  );
}

export default memo(Doll);
