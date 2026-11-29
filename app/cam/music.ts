// The beat under the city, and the rings turned into a tune on top of it (after glass-projection's
// music mode, but the groove always runs here).
//
// A transport loops a 4-bar progression in E minor (harmonic-minor B7 at the end, like the chime
// scale): kick, snare, hats, a bass line and a soft pad. A hit no longer plays the moment it
// happens: it waits for the next grid step (8th or 16th) and its pitch snaps to a tone of the chord
// playing then, near where the old rule (blob size, touch height) put it, and not too far from the
// previous note, so consecutive hits move like a melody instead of jumping around.

import { audioGraph, playVoice, ring, type Voice } from "./chime";

const BPM = 92;

export const PROGRESSION = [
  { name: "Em9", root: 40, pcs: [4, 7, 11, 2, 6], pad: [52, 55, 59, 62] },
  { name: "Cmaj7", root: 36, pcs: [0, 4, 7, 11, 2], pad: [48, 52, 55, 59] },
  { name: "Am7", root: 33, pcs: [9, 0, 4, 7, 11], pad: [52, 55, 57, 60] },
  { name: "B7", root: 35, pcs: [11, 3, 6, 9], pad: [51, 54, 57, 59] },
];

const BASS_STEPS: [number, number][] = [ // [16th step, semitones above the root]
  [0, 0], [3, 0], [6, 12], [8, 0], [10, 7], [14, 12],
];

const LOW = 57, HIGH = 91; // melody range (midi, before each voice's own octave shift)
const LEAP = 5; // semitones a melody may move freely; beyond that it costs
const SLOT_MAX = 3; // notes that may land on one grid step

type T = typeof import("tone");
type Instruments = {
  kick: InstanceType<T["MembraneSynth"]>;
  snare: InstanceType<T["NoiseSynth"]>;
  hat: InstanceType<T["MetalSynth"]>;
  bass: InstanceType<T["MonoSynth"]>;
  pad: InstanceType<T["PolySynth"]>;
  level: InstanceType<T["Volume"]>;
};

let inst: Instruments | null = null;
let loop: InstanceType<T["Loop"]> | null = null;
let running = false;
let last = { midi: 76, at: -10 };
const slots = new Map<number, number[]>(); // grid time (ms) → notes already there

function build() {
  const g = audioGraph();
  if (!g) return null;
  const { T, out, reverb } = g;
  const level = new T.Volume(-60).connect(out);
  const snareFilter = new T.Filter(1800, "highpass").connect(level);
  inst = {
    level,
    kick: new T.MembraneSynth({
      pitchDecay: 0.04,
      octaves: 6,
      envelope: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.1 },
      volume: -8,
    }).connect(level),
    snare: new T.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.14, sustain: 0 },
      volume: -19,
    }).connect(snareFilter),
    hat: new T.MetalSynth({
      envelope: { attack: 0.001, decay: 0.05, release: 0.01 },
      harmonicity: 5.1,
      modulationIndex: 32,
      resonance: 5000,
      octaves: 1.5,
      volume: -32,
    }).connect(level),
    bass: new T.MonoSynth({
      oscillator: { type: "triangle" },
      envelope: { attack: 0.005, decay: 0.25, sustain: 0.5, release: 0.2 },
      filterEnvelope: { attack: 0.005, decay: 0.15, sustain: 0.3, release: 0.2, baseFrequency: 180, octaves: 2.5 },
      volume: -11,
    }).connect(level),
    pad: new T.PolySynth(T.AMSynth, {
      harmonicity: 2,
      envelope: { attack: 0.6, decay: 0.5, sustain: 0.6, release: 2 },
      volume: -26,
    }).connect(reverb),
  };

  const tr = T.getTransport();
  loop = new T.Loop((time) => {
    if (!inst) return;
    const ticks = tr.getTicksAtTime(time);
    const step = Math.floor(ticks / (tr.PPQ / 4)) % 16;
    const bar = Math.floor(ticks / (tr.PPQ * 4));
    const chord = PROGRESSION[bar % PROGRESSION.length];
    const hz = (m: number) => T.Frequency(m, "midi").toFrequency();

    if (step === 0 || step === 8 || (step === 6 && bar % 2 === 1) || (step === 10 && bar % 4 === 3)) {
      inst.kick.triggerAttackRelease("C1", "8n", time, step === 0 ? 1 : 0.8);
    }
    if (step === 4 || step === 12) inst.snare.triggerAttackRelease("16n", time, 0.8);
    if (step % 2 === 0) inst.hat.triggerAttackRelease(400, "32n", time, step % 4 === 2 ? 0.9 : 0.45);
    const b = BASS_STEPS.find(([s]) => s === step);
    if (b) inst.bass.triggerAttackRelease(hz(chord.root + b[1]), "16n", time, step === 0 ? 1 : 0.75);
    if (step === 0) inst.pad.triggerAttackRelease(chord.pad.map(hz), "1m", time, 0.5);
  }, "16n");
  return g;
}

export function musicRunning() {
  return running;
}

/** start the groove (audio must already be unlocked); it fades in over a couple of seconds */
export function startMusic() {
  const g = inst ? audioGraph() : build();
  if (!g || !loop || !inst || running) return;
  const tr = g.T.getTransport();
  tr.bpm.value = BPM;
  loop.start(0);
  tr.start("+0.05");
  inst.level.volume.cancelScheduledValues(g.T.now());
  inst.level.volume.rampTo(0, 2.5);
  running = true;
}

export function stopMusic() {
  const g = audioGraph();
  if (!g || !running) return;
  const tr = g.T.getTransport();
  tr.stop();
  tr.position = 0;
  loop?.stop();
  inst?.pad.releaseAll();
  inst?.level.volume.setValueAtTime(-60, g.T.now());
  slots.clear();
  running = false;
}

/** the chord tone nearest to `target`, kept within a singable step of the previous note */
export function pickNote(target: number, pcs: number[], prev: number | null) {
  let best = target, bestCost = Infinity;
  for (let m = LOW; m <= HIGH; m++) {
    if (!pcs.includes(((m % 12) + 12) % 12)) continue;
    const leap = prev === null ? 0 : Math.max(0, Math.abs(m - prev) - LEAP);
    const cost = Math.abs(m - target) + 1.2 * leap; // the line still heads toward the target, in smaller steps
    if (cost < bestCost) {
      bestCost = cost;
      best = m;
    }
  }
  return best;
}

/**
 * Play a hit as part of the tune: on the next `grid` step, snapped to the chord there.
 * Returns how many seconds from now it will sound, or null if it was dropped (the step is full or
 * already has this note). Without the groove running it just rings now.
 */
export function playNote(target: number, velocity: number, voice: Voice, grid: "8n" | "16n"): number | null {
  const g = audioGraph();
  if (!g || !running) {
    ring(target, velocity, voice);
    return 0;
  }
  const { T } = g;
  const tr = T.getTransport();
  const at = tr.nextSubdivision(grid);
  const bar = Math.floor(tr.getTicksAtTime(at) / (tr.PPQ * 4));
  const chord = PROGRESSION[bar % PROGRESSION.length];
  const prev = at - last.at < 1.5 ? last.midi : null;
  const midi = pickNote(target, chord.pcs, prev);

  const key = Math.round(at * 1000);
  const here = slots.get(key) ?? [];
  if (here.length >= SLOT_MAX || here.includes(midi)) return null;
  here.push(midi);
  slots.set(key, here);
  if (slots.size > 64) for (const k of slots.keys()) if (k < key - 4000) slots.delete(k);

  last = { midi, at };
  playVoice(voice, midi, velocity, at);
  return Math.max(0, at - T.immediate());
}
