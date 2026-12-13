// Sleigh bells for the Christmas groove: one recorded shake (public/sounds/sleigh-bell.mp3, 0.33 s),
// played on every bell step of the groove.
//
// The shake swells: a quiet rattle for the first ~50 ms, the full jingle at ~0.1 s. START skips the
// quietest part so the jingle lands near the beat instead of trailing it. The 8ths and the 2 and 4
// use the same sample; the groove's own gains make the accents, and a small random playback rate
// keeps repeats from sounding identical. GAIN brings the recording up to the level the groove was
// mixed for.
//
// Pure data, so it runs in tests too.

export const BELL_URL = "/sounds/sleigh-bell.mp3";
export const START = 0.04; // s into the recording
export const FADE_IN = 0.004; // s: no click at the cut
export const FADE_OUT = 0.06; // s: the recording ends while still ringing
export const GAIN = 2;
