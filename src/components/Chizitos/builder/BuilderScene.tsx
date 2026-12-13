import { Line } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import { analyze, type Anatomy } from "../model/anatomy";
import type { ChizitoTypeId, PalitoTypeId } from "../model/catalog";
import type { DollDesign, Part } from "../model/design";
import { chizitoCapsule } from "../model/shapes";
import { fallPlan } from "../rig/fall";
import Doll, { Piece } from "../pieces/Doll";
import { findPartId } from "../pieces/raycast";
import {
  ORIENTATION_NAMES,
  surfaceAnchor,
  snapToCenter,
  findMirror,
  freeEnds,
  mirrorDraft,
  needsMirror,
  nextId,
  placeChizitoOnTip,
  placePalito,
  placementProblem,
  placeTorso,
  type Draft,
  type Orientation,
} from "./placement";

export type BuilderTool =
  | { kind: "chizito"; type: ChizitoTypeId }
  | { kind: "palito"; type: PalitoTypeId }
  | { kind: "borrar" };

export interface BuilderStatus {
  text: string;
  error: boolean;
}

interface BuilderSceneProps {
  design: DollDesign;
  anatomy: Anatomy;
  tool: BuilderTool;
  orientation: Orientation;
  symmetry: boolean;
  testing: boolean;
  onChange: (design: DollDesign) => void;
  onStatus: (status: BuilderStatus) => void;
}

type Hover =
  | { kind: "surface"; partId: string; point: THREE.Vector3; normal: THREE.Vector3; lateral: THREE.Vector3 }
  | { kind: "tip"; partId: string; point: THREE.Vector3; tangent: THREE.Vector3 }
  | { kind: "part"; partId: string }
  | null;

/** El muñeco vive en el espacio del diseño: su piso (y = 0) es el fondo del plato. */
const ORIGIN = new THREE.Vector3(0, PLATE_FLOOR_Y, 0);
/** Si el mouse se movió más que esto entre apretar y soltar, fue para girar la cámara. */
const CLICK_SLOP = 5;

const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

export default function BuilderScene({
  design,
  anatomy,
  tool,
  orientation,
  symmetry,
  testing,
  onChange,
  onStatus,
}: BuilderSceneProps) {
  const [hover, setHover] = useState<Hover>(null);
  const [ghostSeed, setGhostSeed] = useState(1);
  // el cuerpo arranca a la altura justa para patas cortas: con una pata más larga,
  // el muñeco se apoya en ella en vez de atravesar el plato
  const lift = Math.max(0, -anatomy.groundY);
  const origin = useMemo(() => new THREE.Vector3(0, PLATE_FLOOR_Y + lift, 0), [lift]);

  const materials = useMemo(
    () => ({
      ghost: new THREE.MeshStandardMaterial({ color: "#fff1bd", roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false }),
      invalid: new THREE.MeshStandardMaterial({ color: "#ff5a4f", roughness: 0.6, transparent: true, opacity: 0.5, depthWrite: false }),
      remove: new THREE.MeshBasicMaterial({ color: "#ff3b30", transparent: true, opacity: 0.35, depthWrite: false }),
    }),
    [],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  // ---------- Piezas que se pondrían con el click ----------
  const drafts = useMemo<Draft[]>(() => {
    let draft: Draft | null = null;
    if (tool.kind === "chizito" && design.parts.length === 0) draft = placeTorso(tool.type, orientation);
    else if (tool.kind === "palito" && hover?.kind === "surface") {
      const host = design.parts.find((p) => p.id === hover.partId);
      if (host?.kind === "chizito")
        draft = placePalito(tool.type, hover.point, hover.normal, orientation, chizitoCapsule(host), hover.lateral);
    }
    else if (tool.kind === "chizito" && hover?.kind === "tip")
      draft = placeChizitoOnTip(tool.type, hover.point, hover.tangent, orientation);
    if (!draft) return [];
    if (!symmetry) return [draft];
    draft = snapToCenter(draft);
    return needsMirror(draft) ? [draft, mirrorDraft(draft)] : [draft];
  }, [tool, design, hover, orientation, symmetry]);

  const problem = useMemo(() => (drafts.length ? placementProblem(design, drafts) : null), [design, drafts]);
  const ghosts = useMemo<Part[]>(
    () => drafts.map((d, i) => ({ ...d, id: `ghost${i}`, seed: ghostSeed + i * 7919 }) as Part),
    [drafts, ghostSeed],
  );

  // ---------- Mensaje de ayuda ----------
  const status = useMemo<BuilderStatus>(() => {
    if (testing) {
      const verdict = { estable: "Se para solo.", dinámico: "Se sostiene haciendo equilibrio.", "se cae": "Se cae." };
      return { text: verdict[anatomy.balance], error: anatomy.balance === "se cae" };
    }
    if (problem) return { text: problem, error: true };
    if (design.parts.length === 0) {
      return tool.kind === "chizito"
        ? { text: `Hacé click para poner el cuerpo · R: ${ORIENTATION_NAMES.torso[orientation]}`, error: false }
        : { text: "Empezá por un chizito: va a ser el cuerpo.", error: false };
    }
    if (tool.kind === "borrar") return { text: "Click en una pieza para sacarla.", error: false };
    if (tool.kind === "palito") {
      return {
        text:
          `Pasá por un chizito y hacé click para clavar el palito · R: ${ORIENTATION_NAMES.palito[orientation]}` +
          (orientation === 1 ? " (más al centro del chizito, más juntas)" : ""),
        error: false,
      };
    }
    return {
      text: `Pasá por la punta libre de un palito para ensartar el chizito · R: ${ORIENTATION_NAMES.ensartado[orientation]}`,
      error: false,
    };
  }, [testing, anatomy.balance, problem, design.parts.length, tool.kind, orientation]);
  useEffect(() => onStatus(status), [status, onStatus]);

  // ---------- Mouse sobre el muñeco ----------
  const handleMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      const partId = findPartId(e.object);
      const part = design.parts.find((p) => p.id === partId);
      if (!part) return setHover(null);
      const point = e.point.clone().sub(origin);
      if (tool.kind === "borrar") return setHover({ kind: "part", partId: part.id });
      if (tool.kind === "palito" && part.kind === "chizito") {
        // la normal de la cápsula, no la del triángulo: los grumos no desvían el palito
        const anchor = surfaceAnchor(chizitoCapsule(part), point);
        // la derecha de la cámara sobre el piso: las patas se separan según el mouse en pantalla
        const lateral = new THREE.Vector3().setFromMatrixColumn(e.camera.matrixWorld, 0).setY(0).normalize();
        return setHover({ kind: "surface", partId: part.id, point: anchor.point, normal: anchor.normal, lateral });
      }
      if (tool.kind === "chizito" && part.kind === "palito") {
        const ends = freeEnds(design, part);
        if (!ends.length) return setHover(null);
        const end = ends.reduce((best, x) => (x.point.distanceTo(point) < best.point.distanceTo(point) ? x : best));
        return setHover({ kind: "tip", partId: part.id, point: end.point, tangent: end.tangent });
      }
      setHover(null);
    },
    [design, tool, origin],
  );
  const handleOut = useCallback(() => setHover(null), []);

  const commit = useCallback(() => {
    if (!drafts.length || problem) return;
    const taken: string[] = [];
    const parts = drafts.map((d, i) => {
      const id = nextId(design, d.kind, taken);
      taken.push(id);
      return { ...d, id, seed: ghostSeed + i * 7919 } as Part;
    });
    onChange({ ...design, parts: [...design.parts, ...parts] });
    setGhostSeed(randomSeed());
    setHover(null);
  }, [drafts, problem, design, ghostSeed, onChange]);

  const remove = useCallback(
    (partId: string) => {
      const part = design.parts.find((p) => p.id === partId);
      if (!part) return;
      const mirror = symmetry ? findMirror(design, part) : null;
      const gone = new Set([part.id, mirror?.id].filter(Boolean));
      let next: DollDesign = { ...design, parts: design.parts.filter((p) => !gone.has(p.id)) };
      // lo que queda suelto se cae con la pieza
      const loose = new Set(analyze(next).loose);
      next = { ...next, parts: next.parts.filter((p) => !loose.has(p.id)) };
      onChange(next);
      setHover(null);
    },
    [design, symmetry, onChange],
  );

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta > CLICK_SLOP) return;
      if (tool.kind === "borrar") {
        const partId = findPartId(e.object);
        if (partId) remove(partId);
      } else {
        commit();
      }
    },
    [tool.kind, remove, commit],
  );

  const handleEmptyClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta > CLICK_SLOP) return;
      commit();
    },
    [commit],
  );

  const hovered = hover?.kind === "part" ? design.parts.find((p) => p.id === hover.partId) : null;
  const hoveredMirror = hovered && symmetry ? findMirror(design, hovered) : null;

  if (testing) {
    return (
      <group position={ORIGIN}>
        <DropTest anatomy={anatomy} design={design}>
          <Doll design={design} />
        </DropTest>
      </group>
    );
  }

  return (
    <>
      <group position={origin}>
        <Doll design={design} onPointerMove={handleMove} onPointerOut={handleOut} onClick={handleClick} />

        {ghosts.map((g) => (
          <Piece key={g.id} part={g} material={problem ? materials.invalid : materials.ghost} ghost />
        ))}

        {[hovered, hoveredMirror].map(
          (p) =>
            p && (
              <Piece
                key={`del-${p.id}`}
                part={p}
                material={materials.remove}
                ghost
                scale={p.kind === "chizito" ? 1.05 : [1.35, 1, 1.35]}
              />
            ),
        )}

        {/* Con el diseño vacío, cualquier click pone el cuerpo */}
        {design.parts.length === 0 && tool.kind === "chizito" && (
          <mesh position={[0, 0.7, 0]} onClick={handleEmptyClick}>
            <cylinderGeometry args={[1.8, 1.8, 1.6, 24]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
        )}
      </group>

      <group position={ORIGIN}>
        <FrontArrow />
        {symmetry && (
          <Line points={[[0, 0.003, -1.1], [0, 0.003, 1.1]]} color="#3a2a14" lineWidth={1} transparent opacity={0.25} dashed dashSize={0.04} gapSize={0.03} />
        )}
      </group>
    </>
  );
}

/** Flecha en el plato que marca el frente del muñeco (+Z). */
function FrontArrow() {
  const geometry = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-0.035, 0);
    s.lineTo(0.035, 0);
    s.lineTo(0.035, 0.16);
    s.lineTo(0.09, 0.16);
    s.lineTo(0, 0.27);
    s.lineTo(-0.09, 0.16);
    s.lineTo(-0.035, 0.16);
    s.closePath();
    return new THREE.ShapeGeometry(s);
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} position={[0, 0.002, 0.95]} rotation-x={-Math.PI / 2} raycast={() => null}>
      <meshBasicMaterial color="#3a2a14" transparent opacity={0.22} depthWrite={false} />
    </mesh>
  );
}

// ---------- Prueba: el muñeco cae al plato ----------

const FALL_TIME = 0.55;
const TIP_TIME = 0.7;

function easeOutBounce(x: number) {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

function DropTest({ anatomy, design, children }: { anatomy: Anatomy; design: DollDesign; children: ReactNode }) {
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
