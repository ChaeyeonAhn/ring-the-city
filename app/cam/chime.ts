// Chimes with Tone.js — ported from glass-projection (celesta / marimba / kalimba / bloop).
//
// Tone is imported in the browser only, and preloaded on mount, so that Tone.start() can run
// synchronously inside the tap that unlocks audio (iOS Safari ignores a start() after an await).

type ToneModule = typeof import("tone");
type Poly = InstanceType<ToneModule["PolySynth"]>;

export type Voice = "celesta" | "marimba" | "kalimba" | "bloop" | "glock";

let loaded: ToneModule | null = null;
let loading: Promise<ToneModule> | null = null;
let starting: Promise<void> | null = null;

let tone: ToneModule | null = null;
let celesta: Poly | null = null;
let shimmer: Poly | null = null;
let marimba: Poly | null = null;
let kalimba: Poly | null = null;
let glock: Poly | null = null;
let glint: Poly | null = null;
let bloops: InstanceType<ToneModule["Synth"]>[] = [];
let bloopNext = 0;
let lastAt = 0;
let bus: { out: InstanceType<ToneModule["Volume"]>; reverb: InstanceType<ToneModule["Reverb"]>; delay: InstanceType<ToneModule["FeedbackDelay"]> } | null = null;

export function preloadChime() {
  loading ??= import("tone").then((m) => (loaded = m));
  return loading;
}

export function chimeReady() {
  return tone !== null;
}

export function audioState(): string {
  return loaded ? loaded.getContext().state : "loading";
}

// iOS: play through the silent switch (Safari 17+). Must be set before audio starts.
function preferPlayback() {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (s) {
    try {
      s.type = "playback";
    } catch {
      // older WebKit: not settable
    }
  }
}

/** call from inside a user gesture; safe to call on every tap (it also resumes a suspended context) */
export function startChime(): Promise<void> {
  preferPlayback();
  if (loaded && loaded.getContext().state !== "running") void loaded.start();
  if (starting) return starting;
  starting = (async () => {
    const T = loaded ?? (await preloadChime());
    void T.start();
    T.getContext().lookAhead = 0.05; // notes are scheduled on the beat grid; keep them close to the picture
    const out = new T.Volume(-8).toDestination();
    const reverb = new T.Reverb({ decay: 4.5, preDelay: 0.01, wet: 0.38 }).connect(out);
    const delay = new T.FeedbackDelay({ delayTime: 0.28, feedback: 0.18, wet: 0.12 }).connect(reverb);

    // celesta: struck metal bar — FM with a fast-decaying modulation envelope, then a near-sine tail
    celesta = new T.PolySynth(T.FMSynth, {
      harmonicity: 4,
      modulationIndex: 3.2,
      oscillator: { type: "sine" },
      modulation: { type: "sine" },
      envelope: { attack: 0.001, decay: 1.8, sustain: 0, release: 1.6 },
      modulationEnvelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1 },
    }).connect(delay);
    celesta.maxPolyphony = 24;

    // a quiet inharmonic partial (≈2.76×, like struck glass)
    shimmer = new T.PolySynth(T.Synth, {
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.4 },
      volume: -18,
    }).connect(delay);
    shimmer.maxPolyphony = 24;

    // marimba: wooden bar — near-harmonic FM, very short knock, quick decay
    marimba = new T.PolySynth(T.FMSynth, {
      harmonicity: 1,
      modulationIndex: 1.4,
      oscillator: { type: "sine" },
      modulation: { type: "triangle" },
      envelope: { attack: 0.001, decay: 0.55, sustain: 0, release: 0.3 },
      modulationEnvelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.05 },
    }).connect(delay);
    marimba.maxPolyphony = 16;

    // kalimba: plucked tine — inharmonic partial (~5.4×) that dies almost immediately
    kalimba = new T.PolySynth(T.FMSynth, {
      harmonicity: 5.4,
      modulationIndex: 1.6,
      oscillator: { type: "sine" },
      modulation: { type: "sine" },
      envelope: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.8 },
      modulationEnvelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.05 },
    }).connect(delay);
    kalimba.maxPolyphony = 16;

    // glockenspiel: a small steel bar, struck hard — FM at the bar's first overtone ratio (≈2.76) for
    // the clang, which dies in a few tens of ms and leaves a long, nearly pure ring; plus the bright
    // 5.4× partial that gives the "ting"
    glock = new T.PolySynth(T.FMSynth, {
      harmonicity: 2.76,
      modulationIndex: 2.2,
      oscillator: { type: "sine" },
      modulation: { type: "sine" },
      envelope: { attack: 0.001, decay: 2.6, sustain: 0, release: 2 },
      modulationEnvelope: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.05 },
    }).connect(delay);
    glock.maxPolyphony = 24;
    glint = new T.PolySynth(T.Synth, {
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1 },
      volume: -20,
    }).connect(delay);
    glint.maxPolyphony = 24;

    // bloop: an air bubble — a sine whose pitch jumps upward; round-robin pool of mono synths
    bloops = Array.from({ length: 6 }, () =>
      new T.Synth({
        oscillator: { type: "sine" },
        envelope: { attack: 0.003, decay: 0.16, sustain: 0, release: 0.08 },
      }).connect(reverb),
    );

    bus = { out, reverb, delay };
    tone = T;
  })().catch((e) => {
    starting = null; // allow a retry on the next gesture
    throw e;
  });
  return starting;
}

/** midi note, velocity 0..1 — plays now, dropping hits that come too close together */
export function ring(midi: number, velocity: number, voice: Voice = "celesta") {
  if (!tone) return;
  const now = tone.now();
  if (now - lastAt < 0.03) return; // keep bursts from turning into noise
  lastAt = now;
  playVoice(voice, midi, velocity, now);
}

/** one note of `voice` at audio-context time `time` (music.ts schedules these on the beat grid) */
export function playVoice(voice: Voice, midi: number, velocity: number, time: number) {
  if (!tone || !celesta || !shimmer || !marimba || !kalimba || !glock || !glint) return;
  const hz = (m: number) => tone!.Frequency(m, "midi").toFrequency();
  if (voice === "celesta") {
    const f = hz(midi);
    celesta.triggerAttackRelease(f, 1.6, time, velocity);
    shimmer.triggerAttackRelease(f * 2.76, 0.4, time, velocity * 0.8);
  } else if (voice === "marimba") {
    marimba.triggerAttackRelease(hz(midi - 12), 0.5, time, velocity);
  } else if (voice === "glock") {
    const f = hz(midi + 12); // glockenspiel sounds an octave above the melody line
    glock.triggerAttackRelease(f, 2.4, time, velocity * 0.8);
    glint.triggerAttackRelease(f * 5.4, 0.15, time, velocity * 0.6);
  } else if (voice === "kalimba") {
    kalimba.triggerAttackRelease(hz(midi - 12), 1.0, time, velocity * 0.9);
  } else {
    const b = bloops[bloopNext++ % bloops.length];
    const f = hz(midi - 12);
    b.frequency.cancelScheduledValues(time);
    b.triggerAttackRelease(f * 0.7, 0.12, time, velocity * 0.9); // sets the start pitch at `time`
    b.frequency.exponentialRampToValueAtTime(f * 1.9, time + 0.09); // then the upward "bloop"
  }
}

/** the Tone module and the effect buses, for music.ts to hang its own instruments on */
export function audioGraph() {
  if (!tone || !bus) return null;
  return { T: tone, ...bus };
}

// E harmonic minor — the slightly "magical" scale
const SCALE = [0, 2, 3, 5, 7, 8, 11];
const ROOT = 64; // E4

/** snap a midi number to the scale, then move `steps` scale degrees up */
export function scaleNote(midi: number, steps = 0) {
  let bestD = Infinity, bestIdx = 0;
  for (let o = -3; o <= 4; o++) {
    SCALE.forEach((s, i) => {
      const d = Math.abs(ROOT + o * 12 + s - midi);
      if (d < bestD) {
        bestD = d;
        bestIdx = (o + 3) * SCALE.length + i;
      }
    });
  }
  const idx = Math.max(0, bestIdx + steps);
  const o = Math.floor(idx / SCALE.length) - 3;
  return ROOT + o * 12 + SCALE[idx % SCALE.length];
}
