import { Line } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import { analyze, type Anatomy } from "../model/anatomy";
import type { ChizitoTypeId, PalitoTypeId } from "../model/catalog";
import type { DollDesign, Part } from "../model/design";
import { chizitoCapsule } from "../model/shapes";
import Doll, { Piece } from "../pieces/Doll";
import { findPartId } from "../pieces/raycast";
import { isTouchDevice } from "../ui/media";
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
  onChange: (design: DollDesign) => void;
  onStatus: (status: BuilderStatus) => void;
}

type Hover =
  | {
      kind: "surface";
      partId: string;
      point: THREE.Vector3;
      normal: THREE.Vector3;
      lateral: THREE.Vector3;
    }
  | {
      kind: "tip";
      partId: string;
      point: THREE.Vector3;
      tangent: THREE.Vector3;
    }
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
  onChange,
  onStatus,
}: BuilderSceneProps) {
  const [hover, setHover] = useState<Hover>(null);
  const [ghostSeed, setGhostSeed] = useState(1);
  // el cuerpo arranca a la altura justa para patas cortas: con una pata más larga,
  // el muñeco se apoya en ella en vez de atravesar el plato
  const lift = Math.max(0, -anatomy.groundY);
  const origin = useMemo(
    () => new THREE.Vector3(0, PLATE_FLOOR_Y + lift, 0),
    [lift],
  );

  const materials = useMemo(
    () => ({
      ghost: new THREE.MeshStandardMaterial({
        color: "#fff1bd",
        roughness: 0.6,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
      invalid: new THREE.MeshStandardMaterial({
        color: "#ff5a4f",
        roughness: 0.6,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
      remove: new THREE.MeshBasicMaterial({
        color: "#ff3b30",
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      }),
    }),
    [],
  );
  useEffect(
    () => () => Object.values(materials).forEach((m) => m.dispose()),
    [materials],
  );

  // ---------- Piezas que se pondrían con el click ----------
  const drafts = useMemo<Draft[]>(() => {
    let draft: Draft | null = null;
    if (tool.kind === "chizito" && design.parts.length === 0)
      draft = placeTorso(tool.type, orientation);
    else if (tool.kind === "palito" && hover?.kind === "surface") {
      const host = design.parts.find((p) => p.id === hover.partId);
      if (host?.kind === "chizito")
        draft = placePalito(
          tool.type,
          hover.point,
          hover.normal,
          orientation,
          chizitoCapsule(host),
          hover.lateral,
        );
    } else if (tool.kind === "chizito" && hover?.kind === "tip")
      draft = placeChizitoOnTip(
        tool.type,
        hover.point,
        hover.tangent,
        orientation,
      );
    if (!draft) return [];
    if (!symmetry) return [draft];
    draft = snapToCenter(draft);
    return needsMirror(draft) ? [draft, mirrorDraft(draft)] : [draft];
  }, [tool, design, hover, orientation, symmetry]);

  const problem = useMemo(
    () => (drafts.length ? placementProblem(design, drafts) : null),
    [design, drafts],
  );
  const ghosts = useMemo<Part[]>(
    () =>
      drafts.map(
        (d, i) =>
          ({ ...d, id: `ghost${i}`, seed: ghostSeed + i * 7919 }) as Part,
      ),
    [drafts, ghostSeed],
  );

  // ---------- Mensaje de ayuda ----------
  const status = useMemo<BuilderStatus>(() => {
    if (problem) return { text: problem, error: true };
    // en pantallas táctiles no hay R ni mouse que pase por encima
    const touch = isTouchDevice();
    const turn = touch ? "Girar" : "R";
    if (design.parts.length === 0) {
      return tool.kind === "chizito"
        ? {
            text: `${touch ? "Tocá" : "Hacé click"} para poner el cuerpo · ${turn}: ${ORIENTATION_NAMES.torso[orientation]}`,
            error: false,
          }
        : { text: "Empezá por un chizito: va a ser el cuerpo.", error: false };
    }
    if (tool.kind === "borrar")
      return {
        text: `${touch ? "Tocá" : "Click en"} una pieza para sacarla.`,
        error: false,
      };
    if (tool.kind === "palito") {
      return {
        text:
          `${touch ? "Tocá un chizito" : "Pasá por un chizito y hacé click"} para clavar el palito · ${turn}: ${ORIENTATION_NAMES.palito[orientation]}` +
          (orientation === 1 ? " (más al centro del chizito, más juntas)" : ""),
        error: false,
      };
    }
    return {
      text: `${touch ? "Tocá" : "Pasá por"} la punta libre de un palito para colocar el chizito · ${turn}: ${ORIENTATION_NAMES.ensartado[orientation]}`,
      error: false,
    };
  }, [problem, design.parts.length, tool.kind, orientation]);
  useEffect(() => onStatus(status), [status, onStatus]);

  // ---------- Mouse sobre el muñeco ----------
  const handleMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      const partId = findPartId(e.object);
      const part = design.parts.find((p) => p.id === partId);
      if (!part) return setHover(null);
      const point = e.point.clone().sub(origin);
      if (tool.kind === "borrar")
        return setHover({ kind: "part", partId: part.id });
      if (tool.kind === "palito" && part.kind === "chizito") {
        // la normal de la cápsula, no la del triángulo: los grumos no desvían el palito
        const anchor = surfaceAnchor(chizitoCapsule(part), point);
        // la derecha de la cámara sobre el piso: las patas se separan según el mouse en pantalla
        const lateral = new THREE.Vector3()
          .setFromMatrixColumn(e.camera.matrixWorld, 0)
          .setY(0)
          .normalize();
        return setHover({
          kind: "surface",
          partId: part.id,
          point: anchor.point,
          normal: anchor.normal,
          lateral,
        });
      }
      if (tool.kind === "chizito" && part.kind === "palito") {
        const ends = freeEnds(design, part);
        if (!ends.length) return setHover(null);
        const end = ends.reduce((best, x) =>
          x.point.distanceTo(point) < best.point.distanceTo(point) ? x : best,
        );
        return setHover({
          kind: "tip",
          partId: part.id,
          point: end.point,
          tangent: end.tangent,
        });
      }
      setHover(null);
    },
    [design, tool, origin],
  );
  // con el dedo, el navegador avisa que salió antes del click: el fantasma se queda hasta el próximo toque
  const handleOut = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.pointerType !== "touch") setHover(null);
  }, []);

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
      let next: DollDesign = {
        ...design,
        parts: design.parts.filter((p) => !gone.has(p.id)),
      };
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

  const hovered =
    hover?.kind === "part"
      ? design.parts.find((p) => p.id === hover.partId)
      : null;
  const hoveredMirror =
    hovered && symmetry ? findMirror(design, hovered) : null;

  return (
    <>
      <group position={origin}>
        {/* al apoyar el dedo también: un toque no pasa por encima antes del click */}
        <Doll
          design={design}
          onPointerMove={handleMove}
          onPointerDown={handleMove}
          onPointerOut={handleOut}
          onClick={handleClick}
        />

        {ghosts.map((g) => (
          <Piece
            key={g.id}
            part={g}
            material={problem ? materials.invalid : materials.ghost}
            ghost
          />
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
          <Line
            points={[
              [0, 0.003, -1.1],
              [0, 0.003, 1.1],
            ]}
            color="#3a2a14"
            lineWidth={1}
            transparent
            opacity={0.25}
            dashed
            dashSize={0.04}
            gapSize={0.03}
          />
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
    <mesh
      geometry={geometry}
      position={[0, 0.002, 0.95]}
      rotation-x={-Math.PI / 2}
      raycast={() => null}
    >
      <meshBasicMaterial
        color="#3a2a14"
        transparent
        opacity={0.22}
        depthWrite={false}
      />
    </mesh>
  );
}
