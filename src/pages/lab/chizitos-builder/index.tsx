import { Canvas } from "@react-three/fiber";
import { Perf } from "r3f-perf";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import AnatomyPanel from "../../../components/Chizitos/anatomy/AnatomyPanel";
import NameDialog from "../../../components/Chizitos/ui/NameDialog";
import type {
  BuilderStatus,
  BuilderTool,
} from "../../../components/Chizitos/builder/BuilderScene";
import {
  BuilderActions,
  BuilderPanel,
  BuilderRail,
  type BuilderToolsProps,
} from "../../../components/Chizitos/builder/BuilderToolbar";
import {
  displayName,
  emptyDesign,
  historyReducer,
  loadSavedDesign,
  randomName,
  saveDesign,
} from "../../../components/Chizitos/builder/history";
import {
  ORIENTATION_NAMES,
  type Orientation,
} from "../../../components/Chizitos/builder/placement";
import {
  removePart,
  rotatePart,
} from "../../../components/Chizitos/builder/selection";
import FightHud, {
  type Callout,
  type HudIntro,
} from "../../../components/Chizitos/fight/FightHud";
import { planMoves } from "../../../components/Chizitos/fight/moves";
import {
  moveLabels,
  PlayerController,
} from "../../../components/Chizitos/fight/player";
import { generateRival } from "../../../components/Chizitos/fight/rival";
import type {
  EndReason,
  FightEvent,
  FightSetup,
} from "../../../components/Chizitos/fight/sim";
import { fightSound } from "../../../components/Chizitos/fight/sound";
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
import {
  reseed,
  type DollDesign,
} from "../../../components/Chizitos/model/design";
import { PRESETS } from "../../../components/Chizitos/model/presets";
import { hashSeed } from "../../../components/Chizitos/model/rng";
import { buildRig } from "../../../components/Chizitos/rig/buildRig";
import { FALL_TIME, TIP_TIME } from "../../../components/Chizitos/rig/fall";
import { BACKGROUND } from "../../../components/Chizitos/scene/lighting";
import {
  Button,
  Divider,
  Hint,
  IconButton,
  Section,
} from "../../../components/Chizitos/ui/controls";
import {
  IconDesign,
  IconClose,
  IconDice,
  IconHelp,
  IconSoundOff,
  IconSoundOn,
  IconStats,
  IconWalk,
} from "../../../components/Chizitos/ui/icons";
import {
  SMALL_QUERY,
  TOUCH_QUERY,
  useMediaQuery,
} from "../../../components/Chizitos/ui/media";
import Sidebar, {
  ModeSelector,
  type Mode,
} from "../../../components/Chizitos/ui/Sidebar";
import TouchStick from "../../../components/Chizitos/ui/TouchStick";

const DEV = import.meta.env.DEV;

/**
 * El panel de r3f-perf cuesta (en una gráfica integrada, ~12 ms por cuadro):
 * solo en desarrollo y pidiéndolo con `?perf` en la URL.
 */
const SHOW_PERF =
  DEV && new URLSearchParams(window.location.search).has("perf");

/** Medidor de fps liviano: siempre en desarrollo; publicado, con `?fps`. */
const SHOW_FPS = DEV || new URLSearchParams(window.location.search).has("fps");

const DESCRIPTION =
  "Muñecos de chizitos y palitos que pelean. Texturas, luz y animación procedurales.";

/** Nombre corto de cada golpe para el riel (44 px de ancho). */
const SHORT_MOVE: Record<AttackKind, string> = {
  piña: "piña",
  mazazo: "maza",
  cabezazo: "cabeza",
  coletazo: "cola",
  patada: "patada",
  embestida: "carga",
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

/** Cómo anda, solo si se distingue: caminar es lo de todos y no se menciona. */
const STANCE_HINT = {
  camina: null,
  salta: "Salta en una pata",
  rueda: "Se arrastra",
};

/** Cartel de la presentación: cómo anda (si no camina) y qué golpes tiene. */
function describeFighter(a: Anatomy) {
  const kinds = [...new Set(a.attacks.map((x) => x.kind))];
  return [STANCE_HINT[a.stance], kinds.join(", ")].filter(Boolean).join(" · ");
}

const randomSeed = () => Math.floor(Math.random() * 1e9);

/** `?rival=123` en la URL repite un rival. */
function initialRivalSeed() {
  const param = Number(
    new URLSearchParams(window.location.search).get("rival"),
  );
  return Number.isFinite(param) && param > 0 ? param : randomSeed();
}

/** Herramientas en el orden de las teclas 1–9. */
const TOOLS: BuilderTool[] = [
  ...CHIZITO_ORDER.map((type): BuilderTool => ({ kind: "chizito", type })),
  ...PALITO_ORDER.map((type): BuilderTool => ({ kind: "palito", type })),
  { kind: "borrar" },
];

/** Muestra lo de adentro recién después de `ms` (se reinicia cada vez que se monta). */
function Delayed({ ms, children }: { ms: number; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(id);
  }, [ms]);
  return shown ? children : null;
}

/** Aviso en el medio de la escena (no hay muñeco para mover o pelear). */
function Notice({
  children,
  onDesign,
}: {
  children: ReactNode;
  onDesign: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pr-3 pl-[4.5rem] md:px-4">
      <div className="pointer-events-auto flex max-w-xs flex-col items-center gap-3 rounded-2xl bg-white/85 p-4 text-center text-sm text-neutral-800 shadow-lg backdrop-blur-md">
        {children}
        <Button primary icon={<IconDesign />} onClick={onDesign}>
          Ir a Diseño
        </Button>
      </div>
    </div>
  );
}

/**
 * Ayuda de los controles del modo libre: un "?" arriba a la derecha que abre
 * una tarjeta con las teclas (o los gestos, en pantallas táctiles). Se cierra
 * con otro click, tocando afuera o con Esc.
 */
function ControlsHelp({ touch, moves }: { touch: boolean; moves: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const keys = moves > 1 ? `1–${moves}` : "1";
  const rows: [string, string][] = touch
    ? [
        ["Joystick", "caminar hacia ese lado"],
        ["¡Pegar! o tocar la escena", "tirar el golpe elegido"],
        ["Arrastrar", "girar la cámara"],
        ["Pellizcar", "acercar o alejar"],
      ]
    : [
        ["WASD o flechas", "caminar"],
        ...(moves > 0
          ? ([
              [keys, "elegir el golpe"],
              ["E", "pegar"],
            ] as [string, string][])
          : []),
        ["Arrastrar", "girar la cámara"],
        ["Rueda", "acercar o alejar"],
      ];
  return (
    <div ref={ref} className="relative">
      <div className="rounded-2xl bg-white/60 p-1 shadow-sm backdrop-blur-md">
        <IconButton label="Controles" active={open} onClick={() => setOpen((o) => !o)}>
          <IconHelp />
        </IconButton>
      </div>
      {open && (
        <div
          role="dialog"
          aria-label="Controles"
          className="absolute top-full right-0 mt-2 w-64 rounded-2xl bg-white/85 p-3 text-sm text-neutral-800 shadow-lg backdrop-blur-md"
        >
          <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-neutral-500 uppercase">Controles</h3>
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5">
            {rows.map(([key, what]) => (
              <Fragment key={key}>
                <dt>
                  <kbd className="rounded-md bg-white px-1.5 py-0.5 font-sans text-xs font-semibold whitespace-nowrap ring-1 ring-neutral-900/10">
                    {key}
                  </kbd>
                </dt>
                <dd className="text-neutral-700">{what}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

export default function ChizitosBuilder() {
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("diseno");
  const [batch, setBatch] = useState(1);
  const [labels, setLabels] = useState(true);
  const [presetIndex, setPresetIndex] = useState(-1);
  const [overlay, setOverlay] = useState(true);
  const handleReady = useCallback(() => setReady(true), []);
  const fpsRef = useRef<HTMLParagraphElement>(null);

  // ---------- Barra de la izquierda ----------
  const small = useMediaQuery(SMALL_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  // en celulares arranca cerrada (riel de íconos) para dejar la escena libre
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !window.matchMedia(SMALL_QUERY).matches,
  );
  const [statsOpen, setStatsOpen] = useState(false);
  /** En pantallas chicas la barra abierta tapa la escena: se cierra al elegir algo. */
  const closeIfSmall = useCallback(() => {
    if (small) setSidebarOpen(false);
  }, [small]);
  const toggleStats = useCallback(() => {
    setStatsOpen((s) => !s);
    closeIfSmall();
  }, [closeIfSmall]);

  // ---------- Diseño (constructor) ----------
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({
    past: [],
    present: loadSavedDesign(),
    future: [],
  }));
  const built = history.present;
  const builtParts = built.parts;
  // el nombre no cambia la anatomía: escribirlo no vuelve a analizar el muñeco
  const builtAnatomy = useMemo(
    () => analyze({ version: 1, name: "", parts: builtParts }),
    [builtParts],
  );
  useEffect(() => saveDesign(built), [built]);

  const [tool, setTool] = useState<BuilderTool>({
    kind: "chizito",
    type: CHIZITO_ORDER[0],
  });
  // la R de cada herramienta por separado: acostar el cuerpo no deja al palito en "pata"
  const [orientations, setOrientations] = useState<
    Record<keyof typeof ORIENTATION_NAMES, Orientation>
  >({
    torso: 0,
    palito: 0,
    ensartado: 0,
  });
  const [symmetry, setSymmetry] = useState(true);
  const [status, setStatus] = useState<BuilderStatus | null>(null);

  const handleChange = useCallback(
    (design: DollDesign) => dispatch({ type: "set", design }),
    [],
  );
  // qué está girando la R: el cuerpo (primer chizito), el palito o el chizito ensartado
  const orientationKey: keyof typeof ORIENTATION_NAMES | null =
    tool.kind === "palito"
      ? "palito"
      : tool.kind === "chizito"
        ? builtParts.length === 0
          ? "torso"
          : "ensartado"
        : null;
  const orientation = orientationKey ? orientations[orientationKey] : 0;
  // ---------- Seleccionar: una pieza puesta, para sacarla o girarla ----------
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // por qué no se pudo girar (se borra al elegir otra cosa)
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const selecting = tool.kind === "seleccionar";
  const selectedPart = selecting && selectedId ? builtParts.find((p) => p.id === selectedId) : undefined;
  const select = useCallback((partId: string | null) => {
    setSelectedId(partId);
    setSelectionNotice(null);
  }, []);
  const chooseTool = useCallback((t: BuilderTool) => {
    setTool(t);
    if (t.kind !== "seleccionar") setSelectedId(null);
    setSelectionNotice(null);
  }, []);
  const removeSelected = useCallback(() => {
    if (!selectedPart) return false;
    dispatch({ type: "set", design: removePart(built, selectedPart.id, symmetry) });
    select(null);
    return true;
  }, [selectedPart, built, symmetry, select]);

  const rotate = useCallback(() => {
    if (selecting) {
      if (!selectedPart) return setSelectionNotice("Elegí una pieza para girarla.");
      const result = rotatePart(built, builtAnatomy, selectedPart.id, symmetry);
      if ("design" in result) {
        dispatch({ type: "set", design: result.design });
        setSelectionNotice(null);
      } else setSelectionNotice(result.problem);
      return;
    }
    if (!orientationKey) return;
    setOrientations((o) => ({
      ...o,
      [orientationKey]: ((o[orientationKey] + 1) % 3) as Orientation,
    }));
  }, [selecting, selectedPart, built, builtAnatomy, symmetry, orientationKey]);
  const builtName = built.name;
  const loadTemplate = useCallback(
    (i: number) => {
      const design = reseed(PRESETS[i], randomSeed());
      // la plantilla es un punto de partida: el nombre sigue siendo el del usuario
      dispatch({ type: "set", design: { ...design, name: builtName } });
      closeIfSmall();
    },
    [builtName, closeIfSmall],
  );
  // el nombre se pone en un diálogo: al crear un muñeco nuevo o con click en el título de la barra
  const [nameDialog, setNameDialog] = useState<"nuevo" | "renombrar" | null>(null);
  const startNew = useCallback(() => {
    dispatch({ type: "set", design: emptyDesign(randomName(builtName)) });
    setStatsOpen(false);
    chooseTool({ kind: "chizito", type: CHIZITO_ORDER[0] });
    setNameDialog("nuevo");
  }, [builtName, chooseTool]);
  const rename = useCallback((name: string) => dispatch({ type: "rename", name }), []);

  // ---------- Modo libre ----------
  const player = useMemo(() => new PlayerController(), []);
  const [autoWalk, setAutoWalk] = useState(false);
  const [feetDebug, setFeetDebug] = useState(false);
  const [selectedMove, setSelectedMove] = useState(0);
  const canMoveBuilt = builtAnatomy.torso !== null;
  const standsBuilt = canMoveBuilt && builtAnatomy.balance !== "se cae";
  // los mismos golpes que arma el Fighter (sin las piezas sueltas, como él)
  const freeMoves = useMemo(() => {
    if (mode !== "libre" || !standsBuilt) return [];
    const loose = new Set(builtAnatomy.loose);
    const design = loose.size
      ? { ...built, parts: built.parts.filter((p) => !loose.has(p.id)) }
      : built;
    const anatomy = loose.size ? analyze(design) : builtAnatomy;
    const rig = buildRig(design, anatomy);
    const moves = planMoves(rig, design);
    const names = moveLabels(moves, rig.center);
    return moves.map((m, i) => ({ kind: m.kind, label: names[i] }));
  }, [mode, standsBuilt, built, builtAnatomy]);
  const selected = Math.min(selectedMove, Math.max(0, freeMoves.length - 1));
  useEffect(() => player.select(selected), [player, selected]);
  useEffect(() => player.setAutoWalk(autoWalk), [player, autoWalk]);
  const strike = useCallback(() => {
    fightSound.unlock();
    player.strike();
  }, [player]);

  // ---------- Pelear ----------
  // tu muñeco (si se para) contra un rival generado con seed
  const canFightBuilt = standsBuilt && builtAnatomy.loose.length === 0;
  const [rivalSeed, setRivalSeed] = useState(initialRivalSeed);
  const [fightRound, setFightRound] = useState(0);
  const [fightHud, setFightHud] = useState<FightHudState>(FRESH_FIGHT);
  // presentación completa al entrar o con otro rival; corta en la revancha
  const [introKind, setIntroKind] = useState<"completa" | "corta">("completa");
  const [soundOn, setSoundOn] = useState(() => !fightSound.muted);
  // el rival depende del presupuesto del jugador: se genera solo al pelear
  const rival = useMemo(
    () =>
      mode === "pelear" && canFightBuilt
        ? generateRival(rivalSeed, builtAnatomy)
        : null,
    [mode, canFightBuilt, rivalSeed, builtAnatomy],
  );
  const fightSetup = useMemo<FightSetup | null>(
    () =>
      rival
        ? {
            designs: [built, rival.design],
            names: [displayName(built), rival.design.name],
            seed: hashSeed(rivalSeed, fightRound),
            intro: introKind,
          }
        : null,
    [rival, built, rivalSeed, fightRound, introKind],
  );
  const fightSubtitles = useMemo<[string, string]>(
    () => [
      describeFighter(builtAnatomy),
      rival ? describeFighter(rival.anatomy) : "",
    ],
    [builtAnatomy, rival],
  );
  const restartFight = useCallback(
    (change?: { rival?: boolean; full?: boolean }) => {
      if (change?.rival) setRivalSeed(randomSeed());
      setIntroKind(change?.rival || change?.full ? "completa" : "corta");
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
      setFightHud((h) => ({
        ...h,
        intro: "go",
        callout: callout("¡A pelear!", true),
      }));
    } else if (e.type === "hit") {
      // sin el nombre del golpe (el daño sale en el lugar del golpe, ver DamagePopups):
      // solo los avisos de algo que se rompió
      const text = e.crumbled ? "¡Se desmigajó!" : e.broke ? "¡Se partió!" : null;
      const next = text ? callout(text) : null;
      setFightHud((h) => ({ ...h, health: e.health, callout: next ?? h.callout }));
    } else if (e.type === "end") {
      setFightHud((h) => ({
        ...h,
        health: e.health,
        callout: callout(END_TEXT[e.reason], true),
        result: { winner: e.winner, reason: e.reason },
      }));
    }
  }, []);
  const toggleSound = useCallback(() => {
    fightSound.setMuted(soundOn);
    setSoundOn(!soundOn);
  }, [soundOn]);

  // a dónde vuelve "Terminar pelea": el modo desde el que se entró a pelear
  const beforeFight = useRef<Mode>("diseno");
  const changeMode = useCallback(
    (next: Mode) => {
      // si no se para, no pelea (el selector ya lo tiene deshabilitado)
      if (next === "pelear" && !canFightBuilt) return;
      // siempre desde un click: el navegador deja arrancar el audio (la caída del modo libre suena)
      fightSound.unlock();
      if (next === "pelear" && mode !== "pelear") beforeFight.current = mode;
      setMode(next);
      if (next === "pelear") restartFight({ full: true });
      closeIfSmall();
    },
    [canFightBuilt, restartFight, closeIfSmall, mode],
  );
  const goDesign = useCallback(() => changeMode("diseno"), [changeMode]);
  // durante la pelea no hay menú (no se cambia nada a mitad): se sale con este botón o con Esc
  const endFight = useCallback(() => changeMode(beforeFight.current), [changeMode]);
  useEffect(() => {
    if (mode !== "pelear") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") endFight();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, endFight]);

  // ---------- Anatomía (solo en desarrollo): qué deduce el análisis de tu muñeco o de una muestra ----------
  // presetIndex −1: tu muñeco (si está vacío, la primera muestra)
  const anatomyOwn = presetIndex < 0 && built.parts.length > 0;
  const sample = Math.max(presetIndex, 0);
  // El análisis depende solo de la forma: las seeds cambian los grumos, no la anatomía
  const anatomy = useMemo(
    () => (anatomyOwn ? builtAnatomy : analyze(PRESETS[sample])),
    [anatomyOwn, builtAnatomy, sample],
  );
  const design = useMemo(
    () => (anatomyOwn ? built : reseed(PRESETS[sample], batch)),
    [anatomyOwn, built, sample, batch],
  );

  // ---------- Teclado ----------
  useEffect(() => {
    if (mode !== "diseno" && mode !== "libre") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))
        return;
      const key = e.key.toLowerCase();
      if (mode === "libre") {
        // 1 a n eligen el golpe (la E lo tira, ver MotionSandbox)
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^[1-9]$/.test(key) && Number(key) <= freeMoves.length)
          setSelectedMove(Number(key) - 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      } else if (key === "r") {
        rotate();
      } else if (key === "delete" || key === "backspace") {
        // con una pieza elegida la saca; si no, pasa a la herramienta de sacar
        if (!removeSelected()) chooseTool({ kind: "borrar" });
      } else if (key === "v") {
        chooseTool({ kind: "seleccionar" });
      } else if (key === "escape") {
        select(null);
      } else if (/^[1-9]$/.test(key)) {
        chooseTool(TOOLS[Number(key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, rotate, removeSelected, chooseTool, select, freeMoves.length]);

  // ---------- Escena ----------
  const view: LabView =
    mode === "diseno"
      ? {
          kind: "armar",
          builder: {
            design: built,
            anatomy: builtAnatomy,
            tool,
            orientation,
            symmetry,
            onChange: handleChange,
            onStatus: setStatus,
            selectedId: selectedPart?.id ?? null,
            onSelect: select,
            notice: selectionNotice,
          },
        }
      : mode === "libre"
        ? canMoveBuilt
          ? {
              kind: "libre",
              design: built,
              anatomy: builtAnatomy,
              player,
              debug: feetDebug,
            }
          : { kind: "vacio" }
        : mode === "pelear"
          ? fightSetup
            ? { kind: "pelear", setup: fightSetup, onEvent: handleFightEvent }
            : { kind: "vacio" }
          : mode === "piezas"
            ? { kind: "piezas" }
            : { kind: "anatomia", design, anatomy, overlay };

  // ---------- Barra de la izquierda: lo de cada modo ----------
  const builderTools: BuilderToolsProps = {
    design: built,
    tool,
    onTool: (t) => {
      chooseTool(t);
      closeIfSmall();
    },
    // el tacho: con una pieza elegida la saca; si no, es la herramienta de sacar
    onRemove: () => {
      if (!removeSelected()) chooseTool({ kind: "borrar" });
    },
    symmetry,
    onSymmetry: () => setSymmetry((s) => !s),
    onRotate: rotate,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    onUndo: () => dispatch({ type: "undo" }),
    onRedo: () => dispatch({ type: "redo" }),
    onNew: startNew,
  };

  // sonido: en desktop es un ícono arriba a la derecha; en celulares va en el menú y en el riel
  const hasSound = mode === "libre" || mode === "pelear";
  // ayuda de los controles: un "?" arriba a la derecha, cuando el muñeco se puede manejar
  const showHelp = mode === "libre" && standsBuilt;
  const soundButton = (
    <Button
      icon={soundOn ? <IconSoundOn /> : <IconSoundOff />}
      active={soundOn}
      onClick={toggleSound}
      className="md:hidden"
    >
      {soundOn ? "Sonido" : "Sin sonido"}
    </Button>
  );
  const soundIcon = (
    <div className="md:hidden">
      <IconButton label="Sonido" toggle active={soundOn} onClick={toggleSound}>
        {soundOn ? <IconSoundOn /> : <IconSoundOff />}
      </IconButton>
    </div>
  );
  const notStanding = !canMoveBuilt
    ? "Todavía no armaste un muñeco."
    : builtAnatomy.balance === "se cae"
      ? "Tu muñeco es inestable: se cae."
      : builtAnatomy.loose.length > 0
        ? "Tu muñeco tiene piezas sueltas."
        : null;

  let panel: ReactNode;
  let rail: ReactNode = null;
  if (mode === "diseno") {
    panel = (
      <BuilderPanel
        {...builderTools}
        onTemplate={loadTemplate}
        statsOpen={statsOpen}
        onStats={toggleStats}
      />
    );
    rail = <BuilderRail {...builderTools} />;
  } else if (mode === "libre") {
    const n = freeMoves.length;
    panel = (
      <>
        <Section
          title="Golpes"
          aside={n > 1 ? `teclas 1–${n}` : n === 1 ? "tecla 1" : undefined}
        >
          {!canMoveBuilt ? (
            <Hint>Todavía no armaste un muñeco.</Hint>
          ) : !standsBuilt ? (
            <Hint>
              Tu muñeco es inestable: se cae y no puede pegar. Arreglalo en
              Diseño.
            </Hint>
          ) : n === 0 ? (
            <Hint>No tiene con qué pegar.</Hint>
          ) : (
            <>
              <ol className="grid gap-1">
                {freeMoves.map((m, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => setSelectedMove(i)}
                      aria-pressed={i === selected}
                      className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm font-medium transition-colors ${
                        i === selected
                          ? "bg-neutral-900 text-white shadow"
                          : "text-neutral-800 hover:bg-white/80"
                      }`}
                    >
                      <kbd
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-md font-sans text-xs font-bold ${
                          i === selected
                            ? "bg-white/20"
                            : "bg-white ring-1 ring-neutral-900/10"
                        }`}
                      >
                        {i + 1}
                      </kbd>
                      {m.label}
                    </button>
                  </li>
                ))}
              </ol>
              <div className="mt-2">
                <Hint>
                  {touch
                    ? "Tocá la escena o «¡Pegar!» para tirar el golpe elegido."
                    : `Elegí el golpe con ${n > 1 ? `1–${n}` : "1"} y apretá E para pegar.`}
                </Hint>
              </div>
            </>
          )}
        </Section>
        {standsBuilt && (
          <Section title="Caminar">
            <Hint>
              {touch ? "Con el joystick de abajo." : "Con WASD o las flechas."}
            </Hint>
            {/* herramientas para revisar la marcha: publicadas no aparecen */}
            {DEV && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-2xl border border-dashed border-neutral-900/20 p-1">
                <Button
                  icon={<IconWalk />}
                  active={autoWalk}
                  onClick={() => setAutoWalk((a) => !a)}
                >
                  Paseo solo
                </Button>
                <Button
                  active={feetDebug}
                  onClick={() => setFeetDebug((d) => !d)}
                >
                  Pies
                </Button>
                <span className="px-1 text-[10px] leading-tight text-neutral-500">
                  solo en desarrollo
                </span>
              </div>
            )}
          </Section>
        )}
        <div className="grid gap-1.5">
          {canMoveBuilt && (
            <Button
              icon={<IconStats />}
              active={statsOpen}
              onClick={toggleStats}
            >
              Estadísticas
            </Button>
          )}
          {soundButton}
          {!standsBuilt && (
            <Button primary icon={<IconDesign />} onClick={goDesign}>
              Ir a Diseño
            </Button>
          )}
        </div>
      </>
    );
    rail = (
      <>
        {freeMoves.map((m, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setSelectedMove(i)}
            aria-pressed={i === selected}
            aria-label={`${m.label} (${i + 1})`}
            title={`${m.label} (${i + 1})`}
            className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl leading-none transition-colors ${
              i === selected
                ? "bg-neutral-900 text-white shadow"
                : "text-neutral-800 hover:bg-white/80"
            }`}
          >
            <span className="text-base font-bold">{i + 1}</span>
            <span className="text-[9px]">{SHORT_MOVE[m.kind]}</span>
          </button>
        ))}
        {n > 0 && <Divider />}
        {DEV && standsBuilt && (
          <IconButton
            label="Paseo solo"
            toggle
            active={autoWalk}
            onClick={() => setAutoWalk((a) => !a)}
          >
            <IconWalk />
          </IconButton>
        )}
        {soundIcon}
      </>
    );
  } else if (mode === "anatomia") {
    // (Pelear no tiene panel: durante la pelea no hay menú, solo "Terminar pelea")
    panel = (
      <>
        <Hint>
          Lo que el análisis deduce de la forma: miembros por color, rodillas,
          huesos, torso, cabeza, centro de masa y apoyos. Sirve para revisar por
          qué un muñeco camina, salta o se cae, y qué golpes tiene.
        </Hint>
        <Section title="Muñeco">
          <div className="grid gap-1">
            <Button
              active={anatomyOwn}
              disabled={built.parts.length === 0}
              onClick={() => setPresetIndex(-1)}
              className="justify-start"
            >
              {displayName(built)} (el tuyo)
            </Button>
            {PRESETS.map((preset, i) => (
              <Button
                key={preset.name}
                active={!anatomyOwn && i === sample}
                onClick={() => setPresetIndex(i)}
                className="justify-start"
              >
                {preset.name}
              </Button>
            ))}
          </div>
        </Section>
        <div className="grid gap-1.5">
          {!anatomyOwn && (
            <Button onClick={() => setBatch((b) => b + 1)}>Otra tanda</Button>
          )}
          <Button active={overlay} onClick={() => setOverlay((o) => !o)}>
            Esqueleto
          </Button>
        </div>
      </>
    );
  } else {
    panel = (
      <div className="grid gap-1.5">
        <Button onClick={() => setBatch((b) => b + 1)}>Otra tanda</Button>
        <Button active={labels} onClick={() => setLabels((l) => !l)}>
          Nombres
        </Button>
      </div>
    );
  }

  // estadísticas a pedido (en Anatomía, siempre: es la vista para revisarlas)
  const stats =
    mode === "anatomia"
      ? { design, anatomy, closable: false }
      : statsOpen &&
          ((mode === "diseno" && built.parts.length > 0) ||
            (mode === "libre" && canMoveBuilt))
        ? { design: built, anatomy: builtAnatomy, closable: true }
        : null;

  return (
    <div
      className="relative h-full w-full flex-1"
      style={{ background: BACKGROUND }}
    >
      <title>chizitos-builder | *.lab /rnz0_</title>
      <meta name="description" content={DESCRIPTION} />
      <meta property="og:title" content="*.lab /rnz0_" />
      <meta property="og:description" content={DESCRIPTION} />
      <meta property="og:type" content="website" />

      {/* debajo de la franja de la navegación (el py-10 de LabLayout) hasta el borde de abajo, sin desbordar */}
      <div className="fixed inset-x-0 top-10 bottom-0 overflow-hidden">
        <Canvas
          shadows="percentage"
          dpr={[1, 1.5]}
          camera={{ position: [1.9, 1.5, 4.7], fov: 28, near: 0.05, far: 60 }}
          gl={{ antialias: false, powerPreference: "high-performance" }}
          className="h-full w-full"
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
            className="pointer-events-none absolute right-2 bottom-2 z-20 rounded-lg bg-white/70 px-2 py-1 font-mono text-[11px] leading-tight whitespace-pre-line text-neutral-700 tabular-nums backdrop-blur-sm data-[level=bien]:text-emerald-800 data-[level=mal]:text-red-700 data-[level=regular]:text-amber-800"
          />
        )}

        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="animate-pulse text-sm font-medium tracking-wide text-neutral-200">
              Cargando…
            </span>
          </div>
        )}

        {ready && (
          <>
            {mode === "pelear" && fightSetup && (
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
            )}

            {mode === "pelear" && notStanding && (
              <Notice onDesign={goDesign}>
                <p>{notStanding} Para pelear tiene que ser estable.</p>
              </Notice>
            )}
            {mode === "libre" && !canMoveBuilt && (
              <Notice onDesign={goDesign}>
                <p>Todavía no armaste un muñeco.</p>
              </Notice>
            )}

            {/* Diseño: sacar, girar, simetría, deshacer y rehacer, arriba al centro */}
            {mode === "diseno" && (
              <BuilderActions {...builderTools} sidebarOpen={sidebarOpen && !small} />
            )}

            {/* Diseño: ayuda o por qué no se puede poner la pieza */}
            {mode === "diseno" && status && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center pr-3 pl-[4.5rem] md:bottom-5 md:px-4">
                <p
                  className={`max-w-xl rounded-2xl px-3 py-1.5 text-center text-xs backdrop-blur-sm md:text-sm ${
                    status.error
                      ? "bg-red-600/90 text-white"
                      : "bg-white/75 text-neutral-800"
                  }`}
                >
                  {status.text}
                </p>
              </div>
            )}

            {/* el resultado de la prueba, después de ver cómo cae y vuelca */}
            {mode === "libre" && canMoveBuilt && !standsBuilt && (
              <Delayed ms={(FALL_TIME + TIP_TIME) * 1000 + 250}>
                <div className="absolute inset-x-0 bottom-3 z-10 flex justify-center pr-3 pl-[4.5rem] md:bottom-5 md:px-4">
                  <div className="flex flex-col items-center gap-2 rounded-2xl bg-white/85 p-3 text-center text-sm text-neutral-800 shadow-lg backdrop-blur-md sm:flex-row sm:gap-3 sm:py-2 sm:pr-2 sm:pl-4">
                    <p>
                      <span className="font-semibold">
                        Tu muñeco es inestable.
                      </span>{" "}
                      Para moverlo y pelear tiene que mantener el equilibrio.
                    </p>
                    <Button primary icon={<IconDesign />} onClick={goDesign}>
                      Ir a Diseño
                    </Button>
                  </div>
                </div>
              </Delayed>
            )}

            {/* Modo libre en pantallas táctiles: joystick y botón de pegar (la ayuda de los controles, arriba a la derecha) */}
            {mode === "libre" && standsBuilt && touch && (
              <>
                <div className="absolute bottom-6 left-4 z-10">
                  <TouchStick
                    onChange={(x, y) => player.setStick(x, y)}
                  />
                </div>
                {freeMoves.length > 0 && (
                  <button
                    type="button"
                    onPointerDown={strike}
                    className="absolute right-5 bottom-8 z-10 flex h-20 w-20 touch-none flex-col items-center justify-center rounded-full bg-neutral-900/85 text-white shadow-lg transition-transform select-none active:scale-95"
                  >
                    <span className="text-sm font-bold">¡Pegar!</span>
                    <span className="max-w-16 truncate text-[10px] opacity-80">
                      {freeMoves[selected].label}
                    </span>
                  </button>
                )}
              </>
            )}

            {/* arriba a la derecha: la ayuda de los controles (modo libre) y el sonido (desktop) */}
            {(showHelp || hasSound) && (
              <div className="absolute top-2 right-2 z-20 flex items-start gap-1.5 md:top-3 md:right-3">
                {showHelp && <ControlsHelp touch={touch} moves={freeMoves.length} />}
                {hasSound && (
                  <div className="hidden rounded-2xl bg-white/60 p-1 shadow-sm backdrop-blur-md md:block">
                    <IconButton
                      label={soundOn ? "Silenciar" : "Activar el sonido"}
                      onClick={toggleSound}
                    >
                      {soundOn ? <IconSoundOn /> : <IconSoundOff />}
                    </IconButton>
                  </div>
                )}
              </div>
            )}

            {stats && (
              // celulares: abajo, al lado del riel; desktop: arriba a la derecha (debajo del sonido si está)
              <div
                className={`absolute right-2 bottom-2 left-[4.5rem] z-20 flex max-h-[55%] md:right-3 md:bottom-auto md:left-auto md:w-72 ${
                  hasSound
                    ? "md:top-[4.5rem] md:max-h-[calc(100%-5.5rem)]"
                    : "md:top-3 md:max-h-[calc(100%-1.5rem)]"
                }`}
              >
                <AnatomyPanel
                  design={stats.design}
                  anatomy={stats.anatomy}
                  onClose={
                    stats.closable ? () => setStatsOpen(false) : undefined
                  }
                />
              </div>
            )}

            {/* Pelear: sin menú; arriba a la izquierda, terminar (y el sonido en celulares) */}
            {mode === "pelear" && (
              <div className="absolute top-2 left-2 z-30 flex gap-1 rounded-2xl bg-white/60 p-1 shadow-sm backdrop-blur-md md:top-3 md:left-3">
                <button
                  type="button"
                  onClick={endFight}
                  title="Terminar la pelea (Esc)"
                  aria-label="Terminar la pelea"
                  className="flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-neutral-800 transition-colors hover:bg-white/80 lg:pr-3.5"
                >
                  <IconClose />
                  <span className="hidden lg:inline">Terminar pelea</span>
                </button>
                {soundIcon}
              </div>
            )}

            {mode !== "pelear" && (
            <Sidebar
              open={sidebarOpen}
              onOpenChange={setSidebarOpen}
              overlay={small}
              header={
                <div className="space-y-1.5">
                  <ModeSelector
                    mode={mode}
                    onMode={changeMode}
                    disabled={
                      canFightBuilt
                        ? undefined
                        : {
                            pelear: `${notStanding} Para pelear tiene que ser estable.`,
                          }
                    }
                  />
                  {!canFightBuilt && (
                    <Hint>Pelear se habilita cuando tu muñeco es estable.</Hint>
                  )}
                </div>
              }
              rail={rail}
              title={displayName(built)}
              onRename={() => setNameDialog("renombrar")}
            >
              {panel}
            </Sidebar>
            )}

            {nameDialog && (
              <NameDialog
                key={nameDialog}
                kind={nameDialog}
                name={built.name}
                onSave={rename}
                onClose={() => setNameDialog(null)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
