import { OrbitControls } from "@react-three/drei";
import { useEffect, useState, type ComponentProps, type RefObject } from "react";
import AnatomyScene from "../anatomy/AnatomyScene";
import BuilderScene from "../builder/BuilderScene";
import FightScene from "../fight/FightScene";
import type { FightEvent, FightSetup } from "../fight/sim";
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

export type LabView =
  | { kind: "armar"; builder: ComponentProps<typeof BuilderScene> }
  | { kind: "mover"; design: DollDesign; anatomy: Anatomy; autoWalk: boolean; debug: boolean }
  | { kind: "pelear"; setup: FightSetup; onEvent: (e: FightEvent) => void }
  | { kind: "piezas" }
  | { kind: "anatomia"; design: DollDesign; anatomy: Anatomy; overlay: boolean };

interface LookDevStageProps {
  view: LabView;
  /** Tanda de seeds: cambiarla regenera las piezas del catálogo. */
  batch: number;
  labels: boolean;
  onReady: () => void;
  /** Elemento donde escribir los fps (si se muestran). */
  fpsTarget?: RefObject<HTMLElement | null>;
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
      {view.kind === "mover" && (
        <MotionSandbox design={view.design} anatomy={view.anatomy} autoWalk={view.autoWalk} debug={view.debug} />
      )}
      {view.kind === "pelear" && <FightScene setup={view.setup} onEvent={view.onEvent} home={FOCUS} />}
      {view.kind === "piezas" && <LookDevScene batch={batch} labels={labels} />}
      {view.kind === "anatomia" && (
        <AnatomyScene design={view.design} anatomy={view.anatomy} overlay={view.overlay} />
      )}
      <OrbitControls
        makeDefault
        target={FOCUS}
        enableDamping
        minDistance={1.4}
        maxDistance={9}
        maxPolarAngle={Math.PI / 2 - 0.06}
      />
      <Effects tier={tier} />
      <QualityMonitor tier={tier} onChange={setTier} />
      {fpsTarget && <FpsProbe target={fpsTarget} tier={tier} />}
    </ChizitoAssetsContext.Provider>
  );
}
