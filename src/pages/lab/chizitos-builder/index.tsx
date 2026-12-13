import { Canvas } from "@react-three/fiber";
import { Perf } from "r3f-perf";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import AnatomyPanel from "../../../components/Chizitos/anatomy/AnatomyPanel";
import type {
  BuilderStatus,
  BuilderTool,
} from "../../../components/Chizitos/builder/BuilderScene";
import BuilderToolbar from "../../../components/Chizitos/builder/BuilderToolbar";
import {
  EMPTY_DESIGN,
  historyReducer,
  loadSavedDesign,
  saveDesign,
} from "../../../components/Chizitos/builder/history";
import type { Orientation } from "../../../components/Chizitos/builder/placement";
import FightHud, {
  type Callout,
  type HudIntro,
} from "../../../components/Chizitos/fight/FightHud";
import { generateRival } from "../../../components/Chizitos/fight/rival";
import { fightSound } from "../../../components/Chizitos/fight/sound";
import type {
  EndReason,
  FightEvent,
  FightSetup,
} from "../../../components/Chizitos/fight/sim";
import LookDevStage, {
  type LabView,
} from "../../../components/Chizitos/lookdev/LookDevStage";
import {
  analyze,
  type Anatomy,
  type AttackKind,
} from "../../../components/Chizitos/model/anatomy";
import {
  CHIZITO_ORDER,
  PALITO_ORDER,
} from "../../../components/Chizitos/model/catalog";
import { reseed } from "../../../components/Chizitos/model/design";
import { PRESETS } from "../../../components/Chizitos/model/presets";
import { hashSeed } from "../../../components/Chizitos/model/rng";
import { BACKGROUND } from "../../../components/Chizitos/scene/lighting";

/**
 * El panel de r3f-perf cuesta (en una gráfica integrada, ~12 ms por cuadro):
 * solo en desarrollo y pidiéndolo con `?perf` en la URL.
 */
const SHOW_PERF =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has("perf");

/** Medidor de fps liviano: siempre en desarrollo; publicado, con `?fps`. */
const SHOW_FPS =
  import.meta.env.DEV || new URLSearchParams(window.location.search).has("fps");

const DESCRIPTION =
  "Muñecos de chizitos y palitos que pelean. Texturas, luz y animación procedurales.";

type Mode = "armar" | "mover" | "pelear" | "anatomia" | "piezas";

const MODES: { id: Mode; label: string }[] = [
  { id: "armar", label: "Armar" },
  { id: "mover", label: "Mover" },
  { id: "pelear", label: "Pelear" },
  { id: "anatomia", label: "Anatomía" },
  { id: "piezas", label: "Piezas" },
];

const HIT_TEXT: Record<AttackKind, string> = {
  piña: "¡Piña!",
  mazazo: "¡Mazazo!",
  cabezazo: "¡Cabezazo!",
  coletazo: "¡Coletazo!",
  patada: "¡Patada!",
  embestida: "¡Embestida!",
};

const END_TEXT: Record<EndReason, string> = {
  ko: "¡KO!",
  afuera: "¡Afuera!",
  puntos: "¡Tiempo!",
};

interface FightHudState {
  health: [number, number];
  callout: Callout | null;
  result: { winner: 0 | 1 | null; reason: EndReason } | null;
  intro: HudIntro;
}

const FRESH_FIGHT: FightHudState = {
  health: [1, 1],
  callout: null,
  result: null,
  intro: null,
};

/** Cartel de la presentación: cómo anda y qué golpes tiene. */
function describeFighter(a: Anatomy) {
  const kinds = [...new Set(a.attacks.map((x) => x.kind))];
  return `${STANCE_HINT[a.stance]} · ${kinds.join(", ")}`;
}

const randomSeed = () => Math.floor(Math.random() * 1e9);

/** `?rival=123` en la URL repite un rival. */
function initialRivalSeed() {
  const param = Number(new URLSearchParams(window.location.search).get("rival"));
  return Number.isFinite(param) && param > 0 ? param : randomSeed();
}

const STANCE_HINT = {
  camina: "Camina",
  salta: "Salta en una pata",
  rueda: "Se arrastra",
};

/** Herramientas en el orden de las teclas 1–9. */
const TOOLS: BuilderTool[] = [
  ...CHIZITO_ORDER.map((type): BuilderTool => ({ kind: "chizito", type })),
  ...PALITO_ORDER.map((type): BuilderTool => ({ kind: "palito", type })),
  { kind: "borrar" },
];

function Toggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
        active
          ? "bg-white text-neutral-900"
          : "bg-white/40 text-neutral-800 hover:bg-white/60"
      }`}
    >
      {children}
    </button>
  );
}

export default function ChizitosBuilder() {
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("armar");
  const [batch, setBatch] = useState(1);
  const [labels, setLabels] = useState(true);
  const [presetIndex, setPresetIndex] = useState(0);
  const [overlay, setOverlay] = useState(true);
  const handleReady = useCallback(() => setReady(true), []);
  const fpsRef = useRef<HTMLParagraphElement>(null);

  // ---------- Constructor ----------
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({
    past: [],
    present: loadSavedDesign(),
    future: [],
  }));
  const built = history.present;
  const builtAnatomy = useMemo(() => analyze(built), [built]);
  useEffect(() => saveDesign(built), [built]);

  const [tool, setTool] = useState<BuilderTool>({
    kind: "chizito",
    type: CHIZITO_ORDER[0],
  });
  const [orientation, setOrientation] = useState<Orientation>(0);
  const [symmetry, setSymmetry] = useState(true);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<BuilderStatus | null>(null);

  const handleChange = useCallback(
    (design: typeof built) => dispatch({ type: "set", design }),
    [],
  );
  const rotate = useCallback(
    () => setOrientation((o) => ((o + 1) % 3) as Orientation),
    [],
  );
  const loadPreset = useCallback((i: number) => {
    const design = reseed(PRESETS[i], Math.floor(Math.random() * 1e9));
    dispatch({ type: "set", design: { ...design, name: "Mi muñeco" } });
    setTesting(false);
  }, []);

  const counts = useMemo(
    () => ({
      chizito: built.parts.filter((p) => p.kind === "chizito").length,
      palito: built.parts.filter((p) => p.kind === "palito").length,
    }),
    [built],
  );

  // Atajos de teclado del constructor
  useEffect(() => {
    if (mode !== "armar") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))
        return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      } else if (key === "escape") {
        setTesting(false);
      } else if (testing) {
        return;
      } else if (key === "r") {
        rotate();
      } else if (key === "delete" || key === "backspace") {
        setTool({ kind: "borrar" });
      } else if (/^[1-9]$/.test(key)) {
        setTool(TOOLS[Number(key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, testing, rotate]);

  // ---------- Muestras (pestaña Anatomía) ----------
  // El análisis depende solo de la forma: las seeds cambian los grumos, no la anatomía
  const anatomy = useMemo(() => analyze(PRESETS[presetIndex]), [presetIndex]);
  const design = useMemo(
    () => reseed(PRESETS[presetIndex], batch),
    [presetIndex, batch],
  );

  // ---------- Mover (sandbox de animación) ----------
  // el muñeco armado, o la muestra elegida (comparte la elección con Anatomía)
  const [moverSource, setMoverSource] = useState<"armado" | "muestra">(
    "armado",
  );
  const [autoWalk, setAutoWalk] = useState(true);
  const [feetDebug, setFeetDebug] = useState(false);
  const canMoveBuilt = builtAnatomy.torso !== null;
  const movingBuilt = moverSource === "armado" && canMoveBuilt;
  const moverDesign = movingBuilt ? built : design;
  const moverAnatomy = movingBuilt ? builtAnatomy : anatomy;

  // ---------- Pelear ----------
  // el muñeco armado (si se para) o una muestra, contra un rival generado con seed
  const canFightBuilt =
    builtAnatomy.torso !== null &&
    builtAnatomy.balance !== "se cae" &&
    builtAnatomy.loose.length === 0;
  const [fighterChoice, setFighterChoice] = useState<"armado" | number>(
    "armado",
  );
  const [rivalSeed, setRivalSeed] = useState(initialRivalSeed);
  const [fightRound, setFightRound] = useState(0);
  const [fightHud, setFightHud] = useState<FightHudState>(FRESH_FIGHT);
  // presentación completa al entrar o con otro luchador; corta en la revancha
  const [introKind, setIntroKind] = useState<"completa" | "corta">("completa");
  const [soundOn, setSoundOn] = useState(() => !fightSound.muted);
  const fightingBuilt = fighterChoice === "armado" && canFightBuilt;
  const playerDesign = fightingBuilt
    ? built
    : PRESETS[typeof fighterChoice === "number" ? fighterChoice : 0];
  const playerAnatomy = useMemo(
    () => (fightingBuilt ? builtAnatomy : analyze(playerDesign)),
    [fightingBuilt, builtAnatomy, playerDesign],
  );
  // el rival depende del presupuesto del jugador: se genera solo al pelear
  const rival = useMemo(
    () => (mode === "pelear" ? generateRival(rivalSeed, playerAnatomy) : null),
    [mode, rivalSeed, playerAnatomy],
  );
  const fightSetup = useMemo<FightSetup | null>(
    () =>
      rival
        ? {
            designs: [playerDesign, rival.design],
            names: [playerDesign.name, rival.design.name],
            seed: hashSeed(rivalSeed, fightRound),
            intro: introKind,
          }
        : null,
    [rival, playerDesign, rivalSeed, fightRound, introKind],
  );
  const fightSubtitles = useMemo<[string, string]>(
    () => [describeFighter(playerAnatomy), rival ? describeFighter(rival.anatomy) : ""],
    [playerAnatomy, rival],
  );
  const restartFight = useCallback(
    (change?: { rival?: boolean; fighter?: "armado" | number; full?: boolean }) => {
      if (change?.rival) setRivalSeed(randomSeed());
      if (change?.fighter !== undefined) setFighterChoice(change.fighter);
      setIntroKind(change?.rival || change?.fighter !== undefined || change?.full ? "completa" : "corta");
      // siempre desde un click: el navegador deja arrancar el audio
      fightSound.unlock();
      setFightRound((r) => r + 1);
      setFightHud(FRESH_FIGHT);
    },
    [],
  );
  const calloutKey = useRef(0);
  const handleFightEvent = useCallback((e: FightEvent) => {
    const callout = (text: string, big = false): Callout => ({
      text,
      big,
      key: ++calloutKey.current,
    });
    if (e.type === "intro") {
      setFightHud((h) => ({ ...h, intro: e.step }));
    } else if (e.type === "phase" && e.phase === "pelea") {
      setFightHud((h) => ({ ...h, intro: "go", callout: callout("¡A pelear!", true) }));
    } else if (e.type === "hit") {
      const text = e.crumbled
        ? "¡Se desmigajó!"
        : e.broke
          ? "¡Se partió!"
          : HIT_TEXT[e.kind];
      setFightHud((h) => ({ ...h, health: e.health, callout: callout(text) }));
    } else if (e.type === "end") {
      setFightHud((h) => ({
        ...h,
        health: e.health,
        callout: callout(END_TEXT[e.reason], true),
        result: { winner: e.winner, reason: e.reason },
      }));
    }
  }, []);

  const view: LabView =
    mode === "mover"
      ? {
          kind: "mover",
          design: moverDesign,
          anatomy: moverAnatomy,
          autoWalk,
          debug: feetDebug,
        }
      : mode === "pelear" && fightSetup
      ? { kind: "pelear", setup: fightSetup, onEvent: handleFightEvent }
      : mode === "armar"
      ? {
          kind: "armar",
          builder: {
            design: built,
            anatomy: builtAnatomy,
            tool,
            orientation,
            symmetry,
            testing,
            onChange: handleChange,
            onStatus: setStatus,
          },
        }
      : mode === "piezas"
        ? { kind: "piezas" }
        : { kind: "anatomia", design, anatomy, overlay };

  return (
    <div
      className="relative w-full h-full flex-1"
      style={{ background: BACKGROUND }}
    >
      <title>chizitos-builder | *.lab /rnz0_</title>
      <meta name="description" content={DESCRIPTION} />
      <meta property="og:title" content="*.lab /rnz0_" />
      <meta property="og:description" content={DESCRIPTION} />
      <meta property="og:type" content="website" />

      <div className="absolute h-svh w-svw">
        <Canvas
          shadows="percentage"
          dpr={[1, 1.5]}
          camera={{ position: [1.9, 1.5, 4.7], fov: 28, near: 0.05, far: 60 }}
          gl={{ antialias: false, powerPreference: "high-performance" }}
          className="w-full h-full"
          style={{ touchAction: "none" }}
        >
          <LookDevStage
            view={view}
            batch={batch}
            labels={labels}
            onReady={handleReady}
            fpsTarget={SHOW_FPS ? fpsRef : undefined}
          />
          {SHOW_PERF && <Perf position="top-left" />}
        </Canvas>

        {/* Viñeta: gratis y sin postproceso */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at center, transparent 50%, rgba(40,25,10,0.14) 100%)",
          }}
        />

        {SHOW_FPS && (
          <p
            ref={fpsRef}
            className="pointer-events-none absolute top-3 left-3 z-20 rounded-lg bg-white/70 px-2 py-1 font-mono text-[11px] leading-tight whitespace-pre-line text-neutral-700 tabular-nums backdrop-blur-sm data-[level=bien]:text-emerald-800 data-[level=mal]:text-red-700 data-[level=regular]:text-amber-800"
          />
        )}

        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="animate-pulse text-sm font-medium tracking-wide text-neutral-700">
              Abriendo la bolsa…
            </span>
          </div>
        )}

        {ready && (
          <div className="absolute top-16 left-1/2 z-10 flex -translate-x-1/2 gap-1 rounded-full bg-white/40 p-1 backdrop-blur-sm">
            {MODES.map((m) => (
              <Toggle
                key={m.id}
                active={mode === m.id}
                onClick={() => {
                  setMode(m.id);
                  setTesting(false);
                  if (m.id === "pelear") restartFight({ full: true });
                }}
              >
                {m.label}
              </Toggle>
            ))}
          </div>
        )}

        {ready && mode === "pelear" && fightSetup && (
          <>
            <FightHud
              names={fightSetup.names}
              subtitles={fightSubtitles}
              intro={fightHud.intro}
              health={fightHud.health}
              callout={fightHud.callout}
              result={fightHud.result}
              onRematch={() => restartFight()}
              onNewRival={() => restartFight({ rival: true })}
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex flex-col items-center gap-2 [&>*]:pointer-events-auto">
              <div className="flex flex-wrap justify-center gap-2">
                <Toggle
                  active={fightingBuilt}
                  onClick={() => restartFight({ fighter: "armado" })}
                >
                  {canFightBuilt
                    ? "Mi muñeco"
                    : built.parts.length === 0
                      ? "Mi muñeco (vacío)"
                      : "Mi muñeco (no se para)"}
                </Toggle>
                {PRESETS.map((preset, i) => (
                  <Toggle
                    key={preset.name}
                    active={!fightingBuilt && i === (typeof fighterChoice === "number" ? fighterChoice : 0)}
                    onClick={() => restartFight({ fighter: i })}
                  >
                    {preset.name}
                  </Toggle>
                ))}
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Toggle active onClick={() => restartFight({ rival: true })}>
                  Otro rival
                </Toggle>
                <Toggle
                  active={soundOn}
                  onClick={() => {
                    fightSound.setMuted(soundOn);
                    setSoundOn(!soundOn);
                  }}
                >
                  {soundOn ? "Sonido" : "Sin sonido"}
                </Toggle>
              </div>
            </div>
          </>
        )}

        {ready && mode !== "piezas" && mode !== "pelear" && (
          <div className="absolute top-16 right-4 z-10">
            {mode === "armar" ? (
              built.parts.length > 0 && (
                <AnatomyPanel design={built} anatomy={builtAnatomy} />
              )
            ) : mode === "mover" ? (
              <AnatomyPanel design={moverDesign} anatomy={moverAnatomy} />
            ) : (
              <AnatomyPanel design={design} anatomy={anatomy} />
            )}
          </div>
        )}

        {ready && mode === "armar" && (
          // el contenedor del Canvas empieza debajo de la barra de navegación: margen extra abajo
          <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex justify-center [&>*]:pointer-events-auto">
            <BuilderToolbar
              tool={tool}
              onTool={setTool}
              symmetry={symmetry}
              onSymmetry={() => setSymmetry((s) => !s)}
              onRotate={rotate}
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onUndo={() => dispatch({ type: "undo" })}
              onRedo={() => dispatch({ type: "redo" })}
              onClear={() => {
                dispatch({ type: "set", design: EMPTY_DESIGN });
                setTesting(false);
              }}
              onPreset={loadPreset}
              testing={testing}
              canTest={builtAnatomy.torso !== null}
              onTest={() => setTesting((t) => !t)}
              counts={counts}
              status={status}
            />
          </div>
        )}

        {ready && mode === "mover" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex flex-col items-center gap-2 [&>*]:pointer-events-auto">
            <p className="rounded-full bg-white/70 px-3 py-1 text-sm text-neutral-800 backdrop-blur-sm">
              {moverAnatomy.balance === "se cae"
                ? "Este muñeco no se para: armalo de nuevo."
                : `${STANCE_HINT[moverAnatomy.stance]} · WASD o flechas para moverlo`}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Toggle
                active={movingBuilt}
                onClick={() => setMoverSource("armado")}
              >
                {canMoveBuilt ? "Mi muñeco" : "Mi muñeco (vacío)"}
              </Toggle>
              {PRESETS.map((preset, i) => (
                <Toggle
                  key={preset.name}
                  active={!movingBuilt && i === presetIndex}
                  onClick={() => {
                    setMoverSource("muestra");
                    setPresetIndex(i);
                  }}
                >
                  {preset.name}
                </Toggle>
              ))}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Toggle active={autoWalk} onClick={() => setAutoWalk((a) => !a)}>
                Paseo
              </Toggle>
              <Toggle
                active={feetDebug}
                onClick={() => setFeetDebug((d) => !d)}
              >
                Pies
              </Toggle>
            </div>
          </div>
        )}

        {ready && (mode === "anatomia" || mode === "piezas") && (
          <div className="absolute bottom-12 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-2">
            {mode === "anatomia" && (
              <div className="flex flex-wrap justify-center gap-2">
                {PRESETS.map((preset, i) => (
                  <Toggle
                    key={preset.name}
                    active={i === presetIndex}
                    onClick={() => setPresetIndex(i)}
                  >
                    {preset.name}
                  </Toggle>
                ))}
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Toggle active onClick={() => setBatch((b) => b + 1)}>
                Otra tanda
              </Toggle>
              {mode === "piezas" ? (
                <Toggle active={labels} onClick={() => setLabels((l) => !l)}>
                  Nombres
                </Toggle>
              ) : (
                <Toggle active={overlay} onClick={() => setOverlay((o) => !o)}>
                  Esqueleto
                </Toggle>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
