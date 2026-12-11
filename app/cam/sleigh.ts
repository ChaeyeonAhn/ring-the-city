// Sleigh bells for the Christmas groove, synthesized once into sample buffers (no recordings).
//
// A strap of small crotal bells: each bell is a few inharmonic sine partials (a small sphere rings
// at roughly 1 : 1.73 : 2.61 : 3.9) in the 2.8–7.5 kHz range, ringing for 0.1–0.2 s. Shaking the
// strap makes the ball inside each bell rattle: 3–5 strikes per bell over ~0.1 s, scattered across
// the bells, each with a tick of high-passed noise. That dense, slightly smeared shimmer is the
// "jingle"; too few bells or too short a ring and it turns into a dry tick. "shake" spreads the
// strikes wide (the steady ch-ch on the 8ths), "hit" bunches them tight and loud (2 and 4).
//
// Pure: a seeded RNG, plain Float32Array out, so it runs in tests too.

export type JingleKind = "shake" | "hit";

const PARTIALS = [1, 1.73, 2.61, 3.9];
const AMPS = [1, 0.5, 0.3, 0.15];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** one sleigh-bell shake, mono, peak-normalized to 0.8 */
export function jingle(sampleRate: number, seed: number, kind: JingleKind): Float32Array {
  const rand = rng(seed * 7919 + (kind === "hit" ? 17 : 3));
  const len = Math.round(sampleRate * 0.5);
  const out = new Float32Array(len);
  const hit = kind === "hit";
  const spread = hit ? 0.02 : 0.06; // s over which the first strikes scatter
  const bells = 24;

  for (let b = 0; b < bells; b++) {
    const f0 = 2800 + rand() * 4700;
    const tau = 0.08 + rand() * 0.14;
    // strike times and strengths: one main strike, then the rattle
    const strikes: [number, number][] = [];
    let t = spread * rand() ** 1.3;
    const n = (hit ? 2 : 3) + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      strikes.push([Math.round(t * sampleRate), (0.4 + 0.6 * rand()) * 0.65 ** k]);
      t += 0.012 + rand() * 0.02;
    }
    for (let p = 0; p < PARTIALS.length; p++) {
      const f = f0 * PARTIALS[p];
      if (f > sampleRate * 0.45) continue;
      const decay = Math.exp(-(1 + 0.6 * p) / (tau * sampleRate));
      // a rotating phasor instead of Math.sin per sample
      const w = (2 * Math.PI * f) / sampleRate;
      const cw = Math.cos(w), sw = Math.sin(w);
      let re = Math.cos(rand() * 6.283), im = Math.sin(rand() * 6.283);
      let env = 0, si = 0;
      for (let i = 0; i < len; i++) {
        while (si < strikes.length && strikes[si][0] === i) env += strikes[si++][1] * AMPS[p];
        out[i] += env * im;
        env *= decay;
        const r2 = re * cw - im * sw;
        im = re * sw + im * cw;
        re = r2;
      }
    }
    // the metal tick of each strike: a few ms of noise, high-passed by a first difference
    for (const [at, amp] of strikes) {
      let prev = 0;
      const ticks = Math.round(sampleRate * 0.012);
      for (let i = 0; i < ticks && at + i < len; i++) {
        const x = (rand() * 2 - 1) * amp * 0.5 * Math.exp(-i / (sampleRate * 0.003));
        out[at + i] += x - prev;
        prev = x;
      }
    }
  }

  // fade the tail to silence and normalize
  const fade = Math.round(sampleRate * 0.05);
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < len; i++) out[i] *= 0.8 / peak;
  return out;
}
