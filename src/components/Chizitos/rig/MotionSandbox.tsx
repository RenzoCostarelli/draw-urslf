import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Fighter } from "../fight/fighter";
import { WALK_KEYS, type PlayerController } from "../fight/player";
import { fightSound } from "../fight/sound";
import { PLATE_FLOOR_Y } from "../geometry/plateGeometry";
import type { Anatomy } from "../model/anatomy";
import type { DollDesign, Vec3 } from "../model/design";
import { hashSeed, mulberry32 } from "../model/rng";
import Doll, { Piece } from "../pieces/Doll";
import DropTest from "./DropTest";
import { easeOutBounce, FALL_TIME } from "./fall";

interface MotionSandboxProps {
  design: DollDesign;
  anatomy: Anatomy;
  /** Quién lo maneja: teclado, joystick táctil, golpe elegido y click. */
  player: PlayerController;
  /** Marcas de los pies: apoyados, en el aire y su lugar ideal. */
  debug: boolean;
}

/** Si el puntero se movió más que esto entre apretar y soltar, fue para girar la cámara. */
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

/**
 * El muñeco manejado por el jugador. Es el mismo `Fighter` de la pelea
 * (marcha, golpes, resortes) sin rival: los golpes apuntan al frente. Las
 * piezas se ponen por matriz en cada frame, sin re-render.
 */
function PlayableDoll({ design, anatomy, player, debug }: MotionSandboxProps) {
  const fighter = useMemo(() => {
    const rng = mulberry32(hashSeed("libre", design.parts.length));
    const f = new Fighter(0, design.name, design, { x: 0, z: 0, yaw: 0 }, player, rng);
    // el primer click ya pega
    f.cooldown = 0;
    f.onStrike = (move) =>
      fightSound.play(
        { type: "strike", attacker: 0, kind: move.kind, mass: move.mass, at: f.torsoCenter().toArray() as Vec3 },
        1,
        () => 0,
      );
    return f;
  }, [design, player]);

  const groups = useRef(new Map<string, THREE.Group>());
  const hinges = useRef(new Map<string, THREE.Group>());
  const markers = useRef<THREE.Mesh[]>([]);
  const homes = useRef<THREE.Mesh[]>([]);

  // teclado: caminar (los números para elegir el golpe los maneja la página)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (WALK_KEYS.has(key)) {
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

  // click (o toque) sin arrastrar: tira el golpe elegido. Arrastrar gira la cámara.
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let tap = false;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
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

  // la prueba al entrar: cae desde donde estaba en el constructor (un poco más arriba) y rebota
  const drop = useRef({ fighter, t: 0, from: Math.max(anatomy.groundY, 0) + DROP_EXTRA, landed: false });

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 1 / 20);
    const d = drop.current;
    if (d.fighter !== fighter) Object.assign(d, { fighter, t: 0, from: Math.max(anatomy.groundY, 0) + DROP_EXTRA, landed: false });
    let lift = 0;
    if (d.t < FALL_TIME) {
      // cayendo: el jugador todavía no lo maneja
      d.t += dt;
      const k = Math.min(d.t / FALL_TIME, 1);
      lift = d.from * (1 - easeOutBounce(k));
      if (!d.landed && k >= 1 / 2.75) {
        d.landed = true;
        fightSound.play(
          { type: "impact", speed: 2 + 4 * d.from, mass: anatomy.mass, at: fighter.torsoCenter().toArray() as Vec3 },
          1,
          () => 0,
        );
      }
    } else fighter.update(dt, null, true);

    for (const part of fighter.design.parts) {
      const g = groups.current.get(part.id);
      if (g) {
        g.matrix.copy(fighter.matrixOf(part.id));
        // la traslación en Y de la matriz (columna 4): todo el muñeco más arriba
        g.matrix.elements[13] += lift;
        g.matrixWorldNeedsUpdate = true;
      }
      if (part.kind === "palito" && part.hinge !== undefined) {
        const h = hinges.current.get(part.id);
        if (h) h.rotation.z = fighter.hingeAngle(part.id) ?? part.hinge;
      }
    }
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
      {fighter.design.parts.map((part) => (
        <group
          key={part.id}
          matrixAutoUpdate={false}
          ref={(g) => {
            if (!g) {
              groups.current.delete(part.id);
              return;
            }
            groups.current.set(part.id, g);
            g.matrix.copy(fighter.matrixOf(part.id));
            g.matrixWorldNeedsUpdate = true;
          }}
        >
          <Piece
            part={part}
            hingeRef={
              part.kind === "palito" && part.hinge !== undefined
                ? (h: THREE.Group | null) => {
                    if (h) hinges.current.set(part.id, h);
                    else hinges.current.delete(part.id);
                  }
                : undefined
            }
          />
        </group>
      ))}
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
