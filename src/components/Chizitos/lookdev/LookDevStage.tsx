import { OrbitControls } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useState, type ComponentProps, type RefObject } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import AnatomyScene from "../anatomy/AnatomyScene";
import BuilderScene from "../builder/BuilderScene";
import FightScene from "../fight/FightScene";
import type { PlayerController } from "../fight/player";
import type { FightEvent, FightSetup } from "../fight/sim";
import { plateHeightAt } from "../geometry/plateGeometry";
import MotionSandbox from "../rig/MotionSandbox";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import Effects from "../scene/Effects";
import FpsProbe from "../scene/FpsProbe";
import QualityMonitor from "../scene/QualityMonitor";
import { initialTier, type QualityTier } from "../scene/quality";
import PartyTable from "../scene/PartyTable";
import Studio from "../scene/Studio";
import { ChizitoAssetsContext, useLoadChizitoAssets } from "../useChizitoAssets";
import LookDevScene from "./LookDevScene";

const FOCUS: [number, number, number] = [0, 0.45, 0];

/** Lo más cerca que la cámara llega al plato o a la mesa que tiene abajo. */
const CAMERA_CLEARANCE = 0.05;
/** Lo más que la cámara mira hacia arriba (rad por debajo del horizonte del blanco). */
const MAX_LOOK_UP = 0.35;

export type LabView =
  | { kind: "armar"; builder: ComponentProps<typeof BuilderScene> }
  | { kind: "libre"; design: DollDesign; anatomy: Anatomy; player: PlayerController; debug: boolean }
  | { kind: "pelear"; setup: FightSetup; onEvent: (e: FightEvent) => void }
  | { kind: "piezas" }
  | { kind: "anatomia"; design: DollDesign; anatomy: Anatomy; overlay: boolean }
  /** Solo la mesa (por ejemplo, Pelear con un muñeco que no se para). */
  | { kind: "vacio" };

interface LookDevStageProps {
  view: LabView;
  /** Tanda de seeds: cambiarla regenera las piezas del catálogo. */
  batch: number;
  labels: boolean;
  onReady: () => void;
  /** Elemento donde escribir los fps (si se muestran). */
  fpsTarget?: RefObject<HTMLElement | null>;
}

/**
 * La cámara puede bajar hasta ver el muñeco apenas desde abajo (para poner las
 * patas), pero nunca se mete debajo del plato ni de la mesa: el ángulo máximo
 * sale de la distancia al blanco y de la altura del piso debajo de la cámara.
 */
function CameraFloor() {
  useFrame((state) => {
    const ctl = state.controls as unknown as OrbitControlsImpl | null;
    if (!ctl) return;
    const cam = state.camera.position;
    const d = cam.distanceTo(ctl.target);
    if (d < 1e-6) return;
    const floor = plateHeightAt(Math.hypot(cam.x, cam.z)) + CAMERA_CLEARANCE;
    const limit = Math.acos(THREE.MathUtils.clamp((floor - ctl.target.y) / d, -1, 1));
    ctl.maxPolarAngle = Math.min(limit, Math.PI / 2 + MAX_LOOK_UP);
  });
  return null;
}

/** FOV vertical de la cámara (el del Canvas) en pantallas apaisadas. */
const FOV = 28;

/**
 * En pantallas angostas (un celular parado) el FOV vertical crece para que
 * entre de ancho lo mismo que en una pantalla cuadrada: con 28° fijos, el
 * muñeco llenaba la pantalla.
 */
function ResponsiveFov() {
  useFrame((state) => {
    const cam = state.camera as THREE.PerspectiveCamera;
    const aspect = state.size.width / Math.max(state.size.height, 1);
    const half = THREE.MathUtils.degToRad(FOV / 2);
    const fov = aspect >= 1 ? FOV : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / aspect));
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  });
  return null;
}

/** Contenido del Canvas: carga los materiales y arma estudio, mesa, la vista elegida y postproceso. */
export default function LookDevStage({ view, batch, labels, onReady, fpsTarget }: LookDevStageProps) {
  const assets = useLoadChizitoAssets();
  const [tier, setTier] = useState<QualityTier>(initialTier);

  useEffect(() => {
    if (assets) onReady();
  }, [assets, onReady]);

  if (!assets) return null;

  return (
    <ChizitoAssetsContext.Provider value={assets}>
      <Studio />
      <PartyTable />
      {view.kind === "armar" && <BuilderScene {...view.builder} />}
      {view.kind === "libre" && (
        <MotionSandbox design={view.design} anatomy={view.anatomy} player={view.player} debug={view.debug} />
      )}
      {view.kind === "pelear" && <FightScene setup={view.setup} onEvent={view.onEvent} home={FOCUS} />}
      {view.kind === "piezas" && <LookDevScene batch={batch} labels={labels} />}
      {view.kind === "anatomia" && (
        <AnatomyScene design={view.design} anatomy={view.anatomy} overlay={view.overlay} />
      )}
      <OrbitControls makeDefault target={FOCUS} enableDamping minDistance={1.4} maxDistance={9} />
      <CameraFloor />
      <ResponsiveFov />
      <Effects tier={tier} />
      <QualityMonitor tier={tier} onChange={setTier} />
      {fpsTarget && <FpsProbe target={fpsTarget} tier={tier} />}
    </ChizitoAssetsContext.Provider>
  );
}
