import { Html } from "@react-three/drei";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import { CHIZITO_ORDER, CHIZITO_TYPES, PALITO_ORDER, PALITO_TYPES } from "../model/catalog";
import { reseed } from "../model/design";
import { REFERENCE_DESIGN } from "../model/presets";
import { hashSeed } from "../model/rng";
import Chizito from "../pieces/Chizito";
import Doll from "../pieces/Doll";
import Palito from "../pieces/Palito";

/**
 * Escena de look-dev: las piezas del catálogo sobre el plato y el muñeco de
 * referencia, para comparar materiales y luz contra las fotos.
 */

const deg = THREE.MathUtils.degToRad;
const tmpBox = new THREE.Box3();

/** Apoya su contenido sobre el fondo del plato (mide la caja real de los vértices). */
function OnFloor({ children, deps }: { children: ReactNode; deps: unknown }) {
  const inner = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const group = inner.current;
    if (!group) return;
    group.position.y = 0;
    group.updateWorldMatrix(true, true);
    tmpBox.setFromObject(group, true);
    group.position.y = PLATE_FLOOR_Y - tmpBox.min.y;
  }, [deps]);
  return <group ref={inner}>{children}</group>;
}

function Label({ text, y }: { text: string; y: number }) {
  return (
    <Html position={[0, y, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
      <div className="whitespace-nowrap rounded-full bg-white/75 px-2 py-0.5 text-[11px] font-medium tracking-wide text-neutral-800 backdrop-blur-sm select-none">
        {text}
      </div>
    </Html>
  );
}

// ---------- Fila de chizitos: arco detrás del muñeco, acostados a lo largo del arco ----------
const CHIZITO_ARC = { radius: 0.9, angles: [215, 270, 325] };
// ---------- Fila de palitos: arco delante, apuntando hacia afuera ----------
const PALITO_ARC = { radius: 0.86, angles: [145, 108, 72, 35] };

/** El muñeco de referencia (el modelo de Blender), armado con piezas del catálogo. */
function ReferenceDoll({ batch }: { batch: number }) {
  const design = useMemo(() => reseed(REFERENCE_DESIGN, batch), [batch]);
  return (
    <OnFloor deps={batch}>
      <Doll design={design} />
    </OnFloor>
  );
}

export default function LookDevScene({ batch, labels }: { batch: number; labels: boolean }) {
  return (
    <group>
      <ReferenceDoll batch={batch} />

      {CHIZITO_ORDER.map((id, i) => {
        const theta = deg(CHIZITO_ARC.angles[i]);
        return (
          <group
            key={id}
            position={[CHIZITO_ARC.radius * Math.cos(theta), 0, CHIZITO_ARC.radius * Math.sin(theta)]}
            rotation-y={theta + Math.PI / 2}
          >
            <OnFloor deps={batch}>
              {/* acostado, con la curva (si tiene) apoyada en el plano de la mesa */}
              <Chizito type={id} seed={hashSeed(batch, "cat", id)} rotation={[Math.PI / 2, 0, Math.PI / 2]} />
            </OnFloor>
            {labels && <Label text={CHIZITO_TYPES[id].name} y={0.36} />}
          </group>
        );
      })}

      {PALITO_ORDER.map((id, i) => {
        const theta = deg(PALITO_ARC.angles[i]);
        const length = PALITO_TYPES[id].shape.length;
        return (
          <group
            key={id}
            position={[PALITO_ARC.radius * Math.cos(theta), 0, PALITO_ARC.radius * Math.sin(theta)]}
            rotation-y={Math.PI / 2 - theta}
          >
            <OnFloor deps={batch}>
              <group position={[0, 0, -length / 2]} rotation-x={Math.PI / 2}>
                <Palito type={id} seed={hashSeed(batch, "cat", id)} hingeAngle={id === "quebrado" ? 0.5 : 0} />
              </group>
            </OnFloor>
            {labels && <Label text={PALITO_TYPES[id].name} y={0.2} />}
          </group>
        );
      })}
    </group>
  );
}
