// Sleigh bells for the Christmas groove: one recorded shake (public/sounds/sleigh-bell.mp3, 0.33 s),
// played with the snare on 2 and 4 of every bar (music.ts).
//
// The shake swells: a quiet rattle first, the full jingle at ~0.1 s into the file. START skips the
// quietest part, and the shake is started LEAD early, so its loudest moment falls on the beat
// instead of trailing it. A small random playback rate keeps repeats from sounding identical.
// GAIN sets the bells' level in the mix.
//
// Pure data, so it runs in tests too.

export const BELL_URL = "/sounds/sleigh-bell.mp3";
export const START = 0.06; // s into the recording
export const LEAD = 0.04; // s: the peak sits ~0.04 s after START
export const FADE_IN = 0.004; // s: no click at the cut
export const FADE_OUT = 0.06; // s: the recording ends while still ringing
export const GAIN = 0.6; // 30% of the first mix
