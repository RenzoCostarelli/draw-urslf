import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { createCrumbGeometry } from "../geometry/chizitoGeometry";
import { Piece } from "../pieces/Doll";
import { useChizitoAssets } from "../useChizitoAssets";
import DamagePopups from "./DamagePopups";
import { introShot, type CameraShot } from "./introCamera";
import { fightSound } from "./sound";
import { FightSim, type FightEvent, type FightSetup, type Slot } from "./sim";

type FightSceneProps = (
  | { setup: FightSetup; sim?: undefined }
  /** Una simulación ya armada (el sparring del modo libre, que la usa también afuera). */
  | { sim: FightSim; setup?: undefined }
) & {
  onEvent?: (e: FightEvent) => void;
  /** A dónde vuelve la cámara al salir de la pelea (sin esto, queda donde está). */
  home?: [number, number, number];
};

type GroupMap = RefObject<Map<string, THREE.Group>>;

/** Una pieza: su grupo recibe la matriz del diseño al mundo en cada frame. */
function SlotPiece({ slot, groups, hinges }: { slot: Slot; groups: GroupMap; hinges: GroupMap }) {
  const { part } = slot;
  const hinged = part.kind === "palito" && part.hinge !== undefined;
  return (
    <group
      matrixAutoUpdate={false}
      ref={(g) => {
        if (!g) {
          groups.current.delete(slot.key);
          return;
        }
        groups.current.set(slot.key, g);
        g.matrix.copy(slot.matrix);
        g.matrixWorldNeedsUpdate = true;
      }}
    >
      <Piece
        part={part}
        hingeRef={
          hinged
            ? (h: THREE.Group | null) => {
                if (h) hinges.current.set(slot.key, h);
                else hinges.current.delete(slot.key);
              }
            : undefined
        }
      />
    </group>
  );
}

/**
 * La pelea en la escena: avanza la simulación, pone cada pieza en su lugar
 * (sin re-render: solo cuando algo se rompe o se suelta), dibuja las migas y
 * mueve la cámara para que entren los dos, con temblor en los golpes.
 */
export default function FightScene({ setup, sim: given, onEvent, home }: FightSceneProps) {
  const sim = useMemo(() => given ?? new FightSim(setup!), [given, setup]);
  // piezas a dibujar: cambian solo cuando algo se rompe o se suelta
  const [changed, setChanged] = useState<{ sim: FightSim; slots: Slot[] } | null>(null);
  const slots = changed?.sim === sim ? changed.slots : sim.slotList();
  const groups = useRef(new Map<string, THREE.Group>());
  const hinges = useRef(new Map<string, THREE.Group>());
  const foam = useRef<THREE.InstancedMesh>(null);
  const miga = useRef<THREE.InstancedMesh>(null);
  const { chizito, crumb } = useChizitoAssets();


  const geometries = useMemo(() => ({ foam: createCrumbGeometry(33), miga: createCrumbGeometry(77, true) }), []);
  useEffect(() => () => Object.values(geometries).forEach((g) => g.dispose()), [geometries]);

  // ---------- Cámara ----------
  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);

  // eventos: piezas que cambian, la interfaz y el sonido (paneado según la cámara)
  useEffect(() => {
    const panOf = (at: [number, number, number]) => {
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const d = new THREE.Vector3(...at).sub(camera.position);
      return THREE.MathUtils.clamp((d.dot(right) / Math.max(d.length(), 0.5)) * 1.3, -1, 1) * 0.8;
    };
    return sim.subscribe((e) => {
      if (e.type === "pieces") setChanged({ sim, slots: sim.slotList() });
      else onEvent?.(e);
      fightSound.play(e, sim.timeScale, panOf);
    });
  }, [sim, onEvent, camera]);
  const userUntil = useRef(0);
  useEffect(() => {
    if (!controls) return;
    const start = () => (userUntil.current = Infinity);
    const end = () => (userUntil.current = performance.now() + 2500);
    controls.addEventListener("start", start);
    controls.addEventListener("end", end);
    return () => {
      controls.removeEventListener("start", start);
      controls.removeEventListener("end", end);
      // la cámara vuelve a mirar donde miran las otras pestañas (y se puede mover de nuevo)
      controls.enabled = true;
      if (!home) return;
      const delta = new THREE.Vector3(...home).sub(controls.target);
      controls.target.add(delta);
      controls.object.position.add(delta);
    };
  }, [controls, home]);
  useEffect(() => () => camera.clearViewOffset(), [camera]);
  // depuración: la pelea y la cámara a mano desde la consola
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as Record<string, unknown>;
    w.__fight = sim;
    w.__fightView = { camera, controls };
    return () => {
      if (w.__fight === sim) delete w.__fight;
    };
  }, [sim, camera, controls]);
  const tmp = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), sph: new THREE.Spherical() }), []);
  // presentación: de dónde arranca la cámara y el ángulo del usuario al que vuelve
  const intro = useRef<{ sim: FightSim; start: CameraShot } | null>(null);

  useFrame((state, dt) => {
    sim.step(dt);
    for (const slot of sim.slotsIter()) {
      const g = groups.current.get(slot.key);
      if (g) {
        g.matrix.copy(slot.matrix);
        g.matrixWorldNeedsUpdate = true;
      }
      if (slot.hinge !== undefined) {
        const h = hinges.current.get(slot.key);
        if (h) h.rotation.z = slot.hinge;
      }
    }
    if (foam.current) sim.crumbs.foam.writeTo(foam.current);
    if (miga.current) sim.crumbs.miga.writeTo(miga.current);

    // dentro del cuadro, la cámara y los controles salen del estado (no de los hooks)
    const ctl = state.controls as unknown as OrbitControlsImpl | null;
    const cam = state.camera;
    const presenting = sim.followCamera && sim.phase === "intro" && sim.intro.a >= 0;
    if (ctl && presenting) {
      if (intro.current?.sim !== sim) {
        tmp.sph.setFromVector3(tmp.a.copy(cam.position).sub(ctl.target));
        intro.current = {
          sim,
          start: { target: ctl.target.clone(), distance: tmp.sph.radius, theta: tmp.sph.theta, phi: tmp.sph.phi },
        };
      }
      const { start } = intro.current;
      const wide: CameraShot = { target: sim.focus, distance: sim.frameDistance, theta: start.theta, phi: start.phi };
      const shot = introShot(sim, start, wide);
      ctl.enabled = false;
      ctl.target.copy(shot.target);
      cam.position.setFromSpherical(tmp.sph.set(shot.distance, shot.phi, shot.theta)).add(shot.target);
      cam.lookAt(shot.target);
    } else if (ctl && sim.followCamera) {
      ctl.enabled = true;
      const delta = tmp.a.copy(sim.focus).sub(ctl.target).multiplyScalar(1 - Math.exp(-2.5 * dt));
      ctl.target.add(delta);
      cam.position.add(delta);
      if (performance.now() > userUntil.current) {
        const off = tmp.b.copy(cam.position).sub(ctl.target);
        const len = off.length();
        const next = len + (sim.frameDistance - len) * (1 - Math.exp(-1.2 * dt));
        if (len > 1e-6) cam.position.copy(ctl.target).addScaledVector(off, next / len);
      }
    }
    // temblor en píxeles: corre la imagen sin mover la cámara (no pelea con OrbitControls)
    const amp = sim.shake * 10;
    if (amp > 0.3) {
      const t = state.clock.elapsedTime;
      camera.setViewOffset(
        size.width,
        size.height,
        amp * (0.6 * Math.sin(t * 73) + 0.4 * Math.sin(t * 131)),
        amp * (0.6 * Math.sin(t * 89 + 1) + 0.4 * Math.sin(t * 157)),
        size.width,
        size.height,
      );
    } else if (camera.view?.enabled) camera.clearViewOffset();
  });

  return (
    <>
      {slots.map((slot) => (
        <SlotPiece key={slot.key} slot={slot} groups={groups} hinges={hinges} />
      ))}
      <instancedMesh
        ref={foam}
        args={[geometries.foam, chizito, sim.crumbs.foam.capacity]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={miga}
        args={[geometries.miga, crumb, sim.crumbs.miga.capacity]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <DamagePopups sim={sim} />
    </>
  );
}
