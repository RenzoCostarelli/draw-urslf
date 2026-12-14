import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import FightScene from "../fight/FightScene";
import { WALK_KEYS, type PlayerController } from "../fight/player";
import { FightSim } from "../fight/sim";
import { fightSound } from "../fight/sound";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign } from "../model/design";
import { PRESETS } from "../model/presets";
import { hashSeed } from "../model/rng";
import Doll from "../pieces/Doll";
import DropTest from "./DropTest";

interface MotionSandboxProps {
  design: DollDesign;
  anatomy: Anatomy;
  /** Quién lo maneja: teclado (E pega), joystick táctil, golpe elegido y toque. */
  player: PlayerController;
  /** Marcas de los pies: apoyados, en el aire y su lugar ideal. */
  debug: boolean;
}

/** Si el dedo se movió más que esto entre apoyar y soltar, fue para girar la cámara. */
const CLICK_SLOP = 6;
/** Altura extra desde la que cae al entrar (u): la prueba se ve aunque ya esté apoyado. */
const DROP_EXTRA = 0.25;

/**
 * Modo libre. Al entrar, la prueba: el muñeco cae al plato. Si no se para,
 * vuelca y queda tirado; si se para, rebota y queda en manos del jugador.
 */
export default function MotionSandbox(props: MotionSandboxProps) {
  if (props.anatomy.balance === "se cae") {
    return (
      <group position-y={PLATE_FLOOR_Y}>
        <DropTest anatomy={props.anatomy} design={props.design}>
          <Doll design={props.design} />
        </DropTest>
      </group>
    );
  }
  return <PlayableDoll {...props} />;
}

/** El muñeco de práctica del modo libre (la plantilla Sparring). */
const SPARRING = PRESETS.find((p) => p.name === "Sparring") ?? PRESETS[PRESETS.length - 1];

/**
 * El muñeco manejado por el jugador, con Sparring enfrente como saco de
 * boxeo: es la simulación de la pelea en modo sparring (ver `FightSim`), así
 * los golpes muerden, sacan migas y parten palitos igual que en una pelea. El
 * saco no se mueve ni pega; cuando lo desarman, vuelve a aparecer. Tu muñeco
 * no se lastima. Al entrar, la prueba: cae desde un poco más arriba.
 */
function PlayableDoll({ design, anatomy, player, debug }: MotionSandboxProps) {
  const sim = useMemo(
    () =>
      new FightSim({
        designs: [design, SPARRING],
        names: [design.name, SPARRING.name],
        seed: hashSeed("libre", design.parts.length),
        sparring: { player, drop: Math.max(anatomy.groundY, 0) + DROP_EXTRA },
      }),
    [design, anatomy, player],
  );
  const fighter = sim.fighters[0];

  const markers = useRef<THREE.Mesh[]>([]);
  const homes = useRef<THREE.Mesh[]>([]);

  // teclado: caminar y la E tira el golpe elegido (los números para elegirlo los maneja la página)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "e") {
        e.preventDefault();
        // mantenerla apretada no repite: un golpe por pulsación
        if (e.repeat) return;
        fightSound.unlock();
        player.strike();
      } else if (WALK_KEYS.has(key)) {
        player.keys.add(key);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => player.keys.delete(e.key.toLowerCase());
    const clear = () => player.release();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      player.release();
    };
  }, [player]);

  // En pantallas táctiles, un toque sin arrastrar tira el golpe elegido (con
  // mouse se pega con la E). Arrastrar gira la cámara.
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let tap = false;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // con dos dedos es para hacer zoom
      tap = pointers.size === 1;
    };
    const onUp = (e: PointerEvent) => {
      const start = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (!start || !tap) return;
      tap = false;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP) return;
      fightSound.unlock();
      player.strike();
    };
    const onCancel = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      tap = false;
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
    };
  }, [gl, player]);

  const materials = useMemo(
    () => ({
      planted: new THREE.MeshBasicMaterial({ color: "#2fbf5a", depthTest: false, transparent: true }),
      swinging: new THREE.MeshBasicMaterial({ color: "#ff8a1f", depthTest: false, transparent: true }),
      home: new THREE.MeshBasicMaterial({ color: "#3a2a14", depthTest: false, transparent: true, opacity: 0.45 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  // la simulación la avanza FightScene; acá, hacia dónde mira la cámara (el joystick
  // táctil es relativo a ella) y las marcas de los pies
  const view = useMemo(() => new THREE.Vector3(), []);
  useFrame((state) => {
    state.camera.getWorldDirection(view);
    player.setView(view.x, view.z);
    if (debug) {
      fighter.motor.legs.forEach((s, i) => {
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
    <>
      <FightScene sim={sim} />
      {debug && (
        <group position-y={PLATE_FLOOR_Y}>
          {fighter.rig.legs.map((_, i) => (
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
      )}
    </>
  );
}
