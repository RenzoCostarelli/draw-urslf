import type { FightEvent } from "./sim";

/**
 * Sonido de la pelea, procedural (WebAudio, sin archivos de audio). Todo sale
 * de un buffer de ruido blanco cortado en granos y filtrado, más algún
 * oscilador:
 *
 * - Espuma (chizito mordido): una nube de granos cortos y agudos con un golpe
 *   sordo debajo; más fuerte el golpe, más granos y más largo.
 * - Palito partido: chasquido seco (ruido muy corto y agudo), un "toc" de tono
 *   que cae (el palito es duro) y unas astillas.
 * - Palito golpeado sin romperse: el "toc" solo, más apagado.
 * - Chizito desmigajado: un crujido largo.
 * - Golpe que sale: un zumbido de ruido que sube de tono.
 * - Pedazos que caen: toquecitos (con un mínimo de separación).
 * - KO: crujido largo y un golpe grave; el VS de la presentación, un golpe seco.
 *
 * Cada sonido va paneado según dónde pasa respecto de la cámara, y la cámara
 * lenta (`rate` < 1) lo hace más grave y más lento.
 *
 * Los navegadores no dejan sonar sin un gesto del usuario: `unlock()` se llama
 * desde los clicks (entrar a Pelear, Revancha, Otro rival, el botón de sonido).
 */

const STORAGE_KEY = "chizitos-builder:sonido";
const VOLUME = 0.8;

interface GrainOptions {
  dur: number;
  freq: number;
  q: number;
  gain: number;
  pan: number;
  type?: BiquadFilterType;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

class FightSound {
  muted: boolean;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastImpact = 0;

  constructor() {
    let saved: string | null;
    try {
      saved = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    } catch {
      saved = null;
    }
    this.muted = saved === "0";
  }

  /** Crea o reanuda el audio. Llamarlo dentro de un click. */
  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      // el compresor evita que una lluvia de migas sature
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      comp.attack.value = 0.002;
      comp.release.value = 0.15;
      const out = ctx.createGain();
      out.gain.value = this.muted ? 0 : VOLUME;
      out.connect(comp).connect(ctx.destination);
      // 2 s de ruido blanco: todos los granos salen de acá
      const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.ctx = ctx;
      this.out = out;
      this.noise = noise;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    try {
      localStorage.setItem(STORAGE_KEY, muted ? "0" : "1");
    } catch {
      // sin espacio o en modo privado: no se recuerda, nada más
    }
    if (!muted) this.unlock();
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.02);
  }

  /** Reproduce lo que corresponde a un evento de la pelea. */
  play(e: FightEvent, rate: number, panOf: (at: [number, number, number]) => number) {
    if (!this.running()) return;
    const r = clamp(rate, 0.25, 1);
    switch (e.type) {
      case "hit": {
        const pan = panOf(e.at);
        const amount = clamp(e.damage / 1.5, 0.2, 1.5);
        if (e.crumbled) this.crumble(pan, r);
        else if (e.material === "espuma") this.crunch(amount, pan, r);
        else if (e.broke) this.snap(pan, r);
        else this.knock(amount, pan, r);
        break;
      }
      case "strike":
        this.whoosh(clamp(e.mass / 0.8, 0.4, 1.4), panOf(e.at), r);
        break;
      case "impact": {
        const now = performance.now();
        if (now - this.lastImpact < 35) return;
        this.lastImpact = now;
        this.tap(clamp((e.speed * Math.sqrt(e.mass)) / 2.5, 0.1, 1), panOf(e.at), r);
        break;
      }
      case "intro":
        if (e.step === "vs") this.thump(0.5, 0, 1);
        break;
      case "end":
        if (e.reason === "ko") this.thump(1, 0, r);
        break;
    }
  }

  // ---------- Sonidos ----------

  /** Espuma mordida: nube de granos agudos con un golpe sordo debajo. */
  private crunch(amount: number, pan: number, rate: number, spread = 0.06 + 0.08 * Math.min(amount, 1.5)) {
    const t0 = this.ctx!.currentTime + 0.005;
    const n = Math.round(10 + 28 * Math.min(amount, 1.5));
    for (let i = 0; i < n; i++) {
      const u = Math.random();
      // más granos al principio, y se van apagando
      this.grain(t0 + (spread * u * u) / rate, {
        dur: rand(0.004, 0.014) / rate,
        freq: rand(1500, 5000) * rate,
        q: rand(0.7, 2.2),
        // el pasabanda se come casi toda la energía del ruido: los granos van fuertes
        gain: 0.9 * (1 - 0.7 * u) * rand(0.5, 1) * (0.5 + 0.5 * Math.min(amount, 1)),
        pan: clamp(pan + rand(-0.12, 0.12), -1, 1),
      });
    }
    this.grain(t0, { dur: 0.05 / rate, freq: 380 * rate, q: 0.7, gain: 0.45 * Math.min(amount, 1), pan, type: "lowpass" });
  }

  /** Chizito desmigajado: un crujido largo. */
  private crumble(pan: number, rate: number) {
    this.crunch(1.5, pan, rate, 0.35);
    this.crunch(0.8, pan, rate, 0.6);
  }

  /** Palito partido: chasquido, "toc" que cae y astillas. */
  private snap(pan: number, rate: number) {
    const t0 = this.ctx!.currentTime + 0.005;
    this.grain(t0, { dur: 0.025 / rate, freq: 2600 * rate, q: 0.5, gain: 0.4, pan, type: "highpass" });
    this.tone(t0, { from: 950 * rate, to: 300 * rate, dur: 0.07 / rate, gain: 0.32, pan });
    for (let i = 0; i < 7; i++) {
      this.grain(t0 + rand(0.008, 0.07) / rate, { dur: 0.006 / rate, freq: rand(3000, 6500) * rate, q: 1.3, gain: rand(0.06, 0.14), pan });
    }
  }

  /** Palito golpeado sin romperse: un "toc" apagado. */
  private knock(amount: number, pan: number, rate: number) {
    const t0 = this.ctx!.currentTime + 0.005;
    const k = Math.min(amount, 1);
    this.tone(t0, { from: 560 * rate, to: 250 * rate, dur: 0.06 / rate, gain: 0.16 + 0.14 * k, pan });
    this.grain(t0, { dur: 0.03 / rate, freq: 900 * rate, q: 0.7, gain: 0.2 * k, pan, type: "lowpass" });
  }

  /** Sale un golpe: zumbido de ruido que sube de tono. */
  private whoosh(weight: number, pan: number, rate: number) {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + 0.005;
    const dur = (0.16 + 0.06 * weight) / rate;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(450 * rate, t0);
    filter.frequency.exponentialRampToValueAtTime(1700 * rate, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.2 * weight, t0 + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    this.route(src, filter, g, pan);
    src.start(t0, rand(0, 1.5), dur + 0.02);
  }

  /** Un pedazo cae: toquecito. */
  private tap(strength: number, pan: number, rate: number) {
    const t0 = this.ctx!.currentTime + 0.003;
    this.grain(t0, { dur: 0.02 / rate, freq: 1300 * rate, q: 0.7, gain: 0.6 * strength, pan, type: "lowpass" });
    this.grain(t0, { dur: 0.005 / rate, freq: 3200 * rate, q: 1.5, gain: 0.2 * strength, pan });
  }

  /** Golpe grave (VS, KO). */
  private thump(strength: number, pan: number, rate: number) {
    const t0 = this.ctx!.currentTime + 0.005;
    this.tone(t0, { from: 120 * rate, to: 45 * rate, dur: 0.35 / rate, gain: 0.45 * strength, pan, type: "sine" });
    this.grain(t0, { dur: 0.08 / rate, freq: 300 * rate, q: 0.7, gain: 0.3 * strength, pan, type: "lowpass" });
  }

  // ---------- Piezas ----------

  private running() {
    return this.ctx !== null && this.ctx.state === "running" && !this.muted;
  }

  /** Grano de ruido filtrado con ataque de 1 ms y caída exponencial. */
  private grain(at: number, o: GrainOptions) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type ?? "bandpass";
    filter.frequency.value = o.freq;
    filter.Q.value = o.q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(o.gain, 0.0002), at + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);
    this.route(src, filter, g, o.pan);
    src.start(at, rand(0, 1.8), o.dur + 0.01);
  }

  /** Tono que cae de `from` a `to` Hz. */
  private tone(at: number, o: { from: number; to: number; dur: number; gain: number; pan: number; type?: OscillatorType }) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? "triangle";
    osc.frequency.setValueAtTime(o.from, at);
    osc.frequency.exponentialRampToValueAtTime(o.to, at + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(o.gain, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);
    this.route(osc, null, g, o.pan);
    osc.start(at);
    osc.stop(at + o.dur + 0.02);
  }

  private route(src: AudioScheduledSourceNode, filter: BiquadFilterNode | null, gain: GainNode, pan: number) {
    const panner = this.ctx!.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    if (filter) src.connect(filter).connect(gain);
    else src.connect(gain);
    gain.connect(panner).connect(this.out!);
  }
}

/** El sonido de la pelea (uno solo para toda la página). */
export const fightSound = new FightSound();
