// Sleigh bells for the Christmas groove, cut from one recording (public/sounds/sleigh-bells.mp3,
// "Christmas Bells Sound Effect": a strap of bells shaken eleven times, about an 8th apart).
//
// Each slice is one shake: it starts just before the shake's attack and lasts SLICE seconds, which
// is about an 8th at 100 BPM, so consecutive slices barely overlap. "shake" are the softer ones
// (the steady ch-ch on the 8ths), "hit" the three loudest (2 and 4). gain evens out their loudness
// (RMS over the slice, measured offline), so the groove's own accents decide what stands out.
//
// Pure data, so it runs in tests too.

export type JingleKind = "shake" | "hit";

export const BELL_URL = "/sounds/sleigh-bells.mp3";
export const SLICE = 0.3; // s
export const FADE_IN = 0.004; // s: no click at the cut
export const FADE_OUT = 0.06; // s: the tail into the next shake

export type Slice = { at: number; gain: number }; // start (s) in the recording, loudness match

export const SLICES: Record<JingleKind, Slice[]> = {
  shake: [
    { at: 0.493, gain: 1.98 },
    { at: 0.823, gain: 2.17 },
    { at: 1.121, gain: 1.33 },
    { at: 2.067, gain: 1.68 },
    { at: 2.755, gain: 1.15 },
    { at: 3.373, gain: 1.96 },
    { at: 3.683, gain: 1.83 },
  ],
  hit: [
    { at: 1.743, gain: 0.95 },
    { at: 2.439, gain: 0.72 },
    { at: 3.049, gain: 1.01 },
  ],
};

/** the n-th slice of a kind, cycling */
export function slice(kind: JingleKind, n: number): Slice {
  const list = SLICES[kind];
  return list[((n % list.length) + list.length) % list.length];
}
