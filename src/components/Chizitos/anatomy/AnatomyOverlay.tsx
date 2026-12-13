import { Line } from "@react-three/drei";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign, Vec3 } from "../model/design";
import { ROLE_COLORS } from "./colors";

const ON_TOP = { depthTest: false, depthWrite: false, transparent: true } as const;

/**
 * Capa de debug del análisis, en el espacio del muñeco: miembros por rol,
 * huesos, centro de masa con su plomada al piso, polígono de apoyo y contactos.
 * Se dibuja por encima de todo para verse a través de las piezas.
 */
export default function AnatomyOverlay({ design, anatomy }: { design: DollDesign; anatomy: Anatomy }) {
  const centers = new Map<string, Vec3>();
  for (const part of design.parts) if (part.kind === "chizito") centers.set(part.id, part.position);
  const ground = anatomy.groundY + 0.004;
  const com = anatomy.centerOfMass;
  const support = anatomy.support.map((p): Vec3 => [p[0], ground, p[2]]);

  return (
    <group renderOrder={10}>
      {anatomy.limbs.map((l) => (
        <group key={l.id}>
          <Line
            points={l.joint ? [l.anchor, l.joint, l.tip] : [l.anchor, l.tip]}
            color={ROLE_COLORS[l.role]}
            lineWidth={3}
            {...ON_TOP}
          />
          <mesh position={l.tip} renderOrder={11}>
            <sphereGeometry args={[0.013, 12, 8]} />
            <meshBasicMaterial color={ROLE_COLORS[l.role]} {...ON_TOP} />
          </mesh>
          {l.joint && (
            <mesh position={l.joint} renderOrder={11}>
              <sphereGeometry args={[0.02, 12, 8]} />
              <meshBasicMaterial color="#ffffff" {...ON_TOP} />
            </mesh>
          )}
        </group>
      ))}

      {anatomy.bones.map((b) => {
        const from = centers.get(b.from);
        const to = centers.get(b.to);
        if (!from || !to) return null;
        return <Line key={b.palito} points={[from, to]} color={ROLE_COLORS.hueso} lineWidth={4} dashed dashSize={0.03} gapSize={0.015} {...ON_TOP} />;
      })}

      {/* torso y cabeza */}
      {anatomy.torso && centers.get(anatomy.torso) && (
        <mesh position={centers.get(anatomy.torso)} renderOrder={11}>
          <torusGeometry args={[0.06, 0.006, 8, 32]} />
          <meshBasicMaterial color="#ffffff" {...ON_TOP} />
        </mesh>
      )}
      {anatomy.head && centers.get(anatomy.head) && (
        <mesh position={centers.get(anatomy.head)} renderOrder={11}>
          <torusGeometry args={[0.05, 0.006, 8, 32]} />
          <meshBasicMaterial color={ROLE_COLORS.hueso} {...ON_TOP} />
        </mesh>
      )}

      {/* centro de masa y plomada */}
      <mesh position={com} renderOrder={12}>
        <sphereGeometry args={[0.025, 16, 12]} />
        <meshBasicMaterial color={anatomy.balance === "se cae" ? "#ff2d2d" : "#111111"} {...ON_TOP} />
      </mesh>
      <Line points={[com, [com[0], ground, com[2]]]} color="#111111" lineWidth={1.5} dashed dashSize={0.02} gapSize={0.012} {...ON_TOP} />
      <mesh position={[com[0], ground, com[2]]} rotation-x={-Math.PI / 2} renderOrder={12}>
        <ringGeometry args={[0.012, 0.022, 24]} />
        <meshBasicMaterial color={anatomy.balance === "se cae" ? "#ff2d2d" : "#111111"} {...ON_TOP} />
      </mesh>

      {/* apoyos */}
      {support.length >= 2 && (
        <Line points={support.length > 2 ? [...support, support[0]] : support} color="#111111" lineWidth={2} {...ON_TOP} />
      )}
      {anatomy.contacts.map((c, i) => (
        <mesh key={i} position={[c[0], ground, c[2]]} rotation-x={-Math.PI / 2} renderOrder={11}>
          <ringGeometry args={[0.018, 0.026, 24]} />
          <meshBasicMaterial color="#ffffff" {...ON_TOP} />
        </mesh>
      ))}
    </group>
  );
}
