import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { easeOutBounce, FALL_TIME, fallPlan, TIP_TIME } from "./fall";

/**
 * La prueba: el muñeco cae al plato con rebote; si hace equilibrio se bambolea
 * y si no se para, vuelca alrededor del borde de apoyo hasta que alguna pieza
 * toca el plato. Los hijos van en el espacio del diseño (piso en y = 0).
 */
export default function DropTest({ anatomy, design, children }: { anatomy: Anatomy; design: DollDesign; children: ReactNode }) {
  const plan = useMemo(() => fallPlan(anatomy, design), [anatomy, design]);
  const group = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  const swayAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    start.current ??= state.clock.elapsedTime;
    const t = state.clock.elapsedTime - start.current;
    const k = Math.min(t / FALL_TIME, 1);
    const fall = plan.drop < 0 ? easeOutBounce(k) : 1 - (1 - k) ** 3;
    g.position.set(plan.pivot.x, plan.pivot.y + plan.drop * fall, plan.pivot.z);
    if (plan.tips && t > FALL_TIME) {
      const u = Math.min((t - FALL_TIME) / TIP_TIME, 1);
      const settle = t - FALL_TIME - TIP_TIME;
      // cae acelerando y rebota un poco al tocar el plato
      const angle = u < 1 ? plan.tipAngle * u * u : plan.tipAngle - 0.04 * Math.sin(settle * 18) * Math.exp(-settle * 5);
      g.quaternion.setFromAxisAngle(plan.tipAxis, angle);
    } else if (plan.sways) {
      g.quaternion.setFromAxisAngle(swayAxis, 0.05 * Math.sin(t * 7) * Math.exp(-t * 0.9));
    } else {
      g.quaternion.identity();
    }
  });

  return (
    <group ref={group} position={plan.pivot}>
      <group position={plan.pivot.clone().negate()}>{children}</group>
    </group>
  );
}
