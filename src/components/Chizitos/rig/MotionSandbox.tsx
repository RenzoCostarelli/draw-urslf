import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { Piece } from "../pieces/Doll";
import { buildRig, type Rig } from "./buildRig";
import { fallPlan } from "./fall";
import { DollMotor, type MotorInput } from "./motor";

interface MotionSandboxProps {
  design: DollDesign;
  anatomy: Anatomy;
  /** Pasea solo cuando no se toca el teclado. */
  autoWalk: boolean;
  /** Marcas de los pies: apoyados, en el aire y su lugar ideal. */
  debug: boolean;
}

type GroupMap = RefObject<Map<string, THREE.Group>>;

/** Un segmento del rig y sus hijos: grupos anidados que giran sobre su pivote. */
function SegmentNode({
  rig,
  id,
  parentPivot,
  groups,
  hinges,
}: {
  rig: Rig;
  id: string;
  parentPivot: THREE.Vector3 | null;
  groups: GroupMap;
  hinges: GroupMap;
}) {
  const seg = rig.segments.get(id)!;
  const offset = parentPivot ? seg.pivot.clone().sub(parentPivot) : new THREE.Vector3();
  return (
    <group
      position={offset}
      ref={(g) => {
        if (g) groups.current.set(id, g);
        else groups.current.delete(id);
      }}
    >
      <group position={seg.pivot.clone().negate()}>
        {seg.parts.map((part) => (
          <Piece
            key={part.id}
            part={part}
            hingeRef={
              part.kind === "palito" && part.hinge !== undefined
                ? (g: THREE.Group | null) => {
                    if (g) hinges.current.set(part.id, g);
                    else hinges.current.delete(part.id);
                  }
                : undefined
            }
          />
        ))}
      </group>
      {seg.children.map((child) => (
        <SegmentNode key={child} rig={rig} id={child} parentPivot={seg.pivot} groups={groups} hinges={hinges} />
      ))}
    </group>
  );
}

const KEYS_FORWARD = ["w", "arrowup"];
const KEYS_BACK = ["s", "arrowdown"];
const KEYS_LEFT = ["a", "arrowleft"];
const KEYS_RIGHT = ["d", "arrowright"];

function keyboardInput(keys: Set<string>): MotorInput {
  const has = (list: string[]) => list.some((k) => keys.has(k));
  return {
    forward: (has(KEYS_FORWARD) ? 1 : 0) - (has(KEYS_BACK) ? 1 : 0),
    turn: (has(KEYS_LEFT) ? 1 : 0) - (has(KEYS_RIGHT) ? 1 : 0),
  };
}

/** Paseo automático: elige un punto del plato, va hacia él y elige otro. */
function wanderInput(motor: DollMotor, state: { target: THREE.Vector3 | null; time: number }): MotorInput {
  state.time += 1 / 60;
  const dx = (state.target?.x ?? 0) - motor.position.x;
  const dz = (state.target?.z ?? 0) - motor.position.z;
  if (!state.target || Math.hypot(dx, dz) < 0.15 || state.time > 9) {
    const a = Math.random() * Math.PI * 2;
    const r = 0.25 + Math.random() * 0.65;
    state.target = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    state.time = 0;
  }
  let diff = Math.atan2(dx, dz) - motor.yaw;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  return {
    turn: THREE.MathUtils.clamp(diff * 2.5, -1, 1),
    forward: Math.abs(diff) < 1 ? 1 : 0.15,
  };
}

/**
 * Sandbox de animación: el muñeco sobre el plato, manejado con WASD o flechas,
 * o paseando solo. Toda la pose se aplica por refs en cada frame (sin re-render).
 */
export default function MotionSandbox({ design, anatomy, autoWalk, debug }: MotionSandboxProps) {
  const rig = useMemo(() => buildRig(design, anatomy), [design, anatomy]);
  const fall = useMemo(() => (anatomy.balance === "se cae" ? fallPlan(anatomy, design) : null), [anatomy, design]);
  const motorRef = useRef<DollMotor | null>(null);
  useEffect(() => {
    motorRef.current = new DollMotor(rig, fall);
  }, [rig, fall]);

  const groups = useRef(new Map<string, THREE.Group>());
  const hinges = useRef(new Map<string, THREE.Group>());
  const markers = useRef<THREE.Mesh[]>([]);
  const homes = useRef<THREE.Mesh[]>([]);
  const keys = useRef(new Set<string>());
  const wander = useRef<{ target: THREE.Vector3 | null; time: number }>({ target: null, time: 0 });

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      const key = e.key.toLowerCase();
      if ([...KEYS_FORWARD, ...KEYS_BACK, ...KEYS_LEFT, ...KEYS_RIGHT].includes(key)) {
        keys.current.add(key);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const clear = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  const materials = useMemo(
    () => ({
      planted: new THREE.MeshBasicMaterial({ color: "#2fbf5a", depthTest: false, transparent: true }),
      swinging: new THREE.MeshBasicMaterial({ color: "#ff8a1f", depthTest: false, transparent: true }),
      home: new THREE.MeshBasicMaterial({ color: "#3a2a14", depthTest: false, transparent: true, opacity: 0.45 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  useFrame((_, dt) => {
    const motor = motorRef.current;
    if (!motor || motor.rig !== rig) return;
    let input = keyboardInput(keys.current);
    if (autoWalk && input.forward === 0 && input.turn === 0) input = wanderInput(motor, wander.current);
    motor.update(dt, input);

    const root = groups.current.get("root");
    if (root) {
      root.position.set(motor.position.x, motor.bodyY, motor.position.z);
      root.quaternion.copy(motor.quaternion);
    }
    for (const [id, q] of motor.joints) if (id !== "root") groups.current.get(id)?.quaternion.copy(q);
    for (const [palito, angle] of motor.hinges) {
      const g = hinges.current.get(palito);
      if (g) g.rotation.z = angle;
    }
    if (debug) {
      motor.legs.forEach((s, i) => {
        const m = markers.current[i];
        if (m) {
          m.position.set(s.foot.x, 0.004, s.foot.z);
          m.material = s.swinging ? materials.swinging : materials.planted;
        }
        homes.current[i]?.position.set(s.home.x, 0.003, s.home.z);
      });
    }
  });

  return (
    <group position-y={PLATE_FLOOR_Y}>
      <SegmentNode rig={rig} id="root" parentPivot={null} groups={groups} hinges={hinges} />
      {debug &&
        rig.legs.map((_, i) => (
          <group key={i}>
            <mesh
              ref={(m) => {
                if (m) markers.current[i] = m;
              }}
              rotation-x={-Math.PI / 2}
              renderOrder={12}
              material={materials.planted}
            >
              <ringGeometry args={[0.018, 0.03, 24]} />
            </mesh>
            <mesh
              ref={(m) => {
                if (m) homes.current[i] = m;
              }}
              rotation-x={-Math.PI / 2}
              renderOrder={11}
              material={materials.home}
            >
              <circleGeometry args={[0.01, 16]} />
            </mesh>
          </group>
        ))}
    </group>
  );
}
