// Sleigh bells for the Christmas groove: one recorded shake (public/sounds/sleigh-bell.mp3, 0.33 s),
// played as a three-shake phrase every other bar (music.ts, BELL_STEPS).
//
// The shake swells: a quiet rattle for the first ~50 ms, the full jingle at ~0.1 s. START skips the
// quietest part so the jingle lands near the beat instead of trailing it. The three shakes swell
// (music.ts, BELL_GAINS), and a small random playback rate keeps them from sounding identical.
// GAIN sets the bells' level in the mix.
//
// Pure data, so it runs in tests too.

export const BELL_URL = "/sounds/sleigh-bell.mp3";
export const START = 0.04; // s into the recording
export const FADE_IN = 0.004; // s: no click at the cut
export const FADE_OUT = 0.06; // s: the recording ends while still ringing
export const GAIN = 1.2; // 60% of the first mix
