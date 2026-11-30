// The creatures' colours come from the camera: the scene's five dominant colours (k-means in
// OKLab over the analysis grid), each turned into its complement (hue + 180°), so every fish,
// ball and bubble stands out against what is behind it.
//
// Complements alone would all land on one hue in a single-coloured scene (a blue night street →
// five oranges), so the hues are also pushed apart to at least MIN_GAP, and chroma/lightness are
// held in a band that reads on a camera image. Spawning draws from a shuffled bag, so all five
// show up evenly.

/** sRGB, 0..1 */
export type RGB = [number, number, number];

const K = 5;
const SAMPLES = 2000; // cells sampled per update
const ITERS = 6;
const MIN_GAP = (40 * Math.PI) / 180;
const C_MIN = 0.12, C_MAX = 0.22;

type Lab = [number, number, number];

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linToLab(r: number, g: number, b: number): Lab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToLin(L: number, a: number, b: number): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const toSrgb = (c: number) => {
  c = Math.min(1, Math.max(0, c));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
};

/** OKLCh → sRGB, chroma reduced until it fits the gamut */
export function lch(L: number, C: number, h: number): RGB {
  const inGamut = (c: number) => labToLin(L, c * Math.cos(h), c * Math.sin(h)).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  if (!inGamut(C)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(mid)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const lin = labToLin(L, C * Math.cos(h), C * Math.sin(h));
  return [toSrgb(lin[0]), toSrgb(lin[1]), toSrgb(lin[2])];
}

export function hueOf(c: RGB): number {
  const [, a, b] = linToLab(LIN[Math.round(c[0] * 255)], LIN[Math.round(c[1] * 255)], LIN[Math.round(c[2] * 255)]);
  return Math.atan2(b, a);
}

/** push hues apart (in place, radians) so neighbours on the colour wheel are at least `gap` apart */
export function spreadHues(h: number[], gap = MIN_GAP) {
  const TAU = Math.PI * 2;
  if (h.length < 2 || gap * h.length > TAU) return;
  const order = h.map((_, i) => i);
  for (let it = 0; it < 24; it++) {
    order.sort((i, j) => h[i] - h[j]);
    let moved = false;
    for (let k = 0; k < order.length; k++) {
      const i = order[k], j = order[(k + 1) % order.length];
      let d = h[j] - h[i];
      if (d < 0) d += TAU;
      if (d >= gap - 1e-6) continue;
      const push = (gap - d) / 2 + 1e-4;
      h[i] = (((h[i] - push) % TAU) + TAU) % TAU;
      h[j] = (((h[j] + push) % TAU) + TAU) % TAU;
      moved = true;
    }
    if (!moved) break;
  }
}

export class Palette {
  /** the five complements, sRGB 0..1 */
  colors: RGB[] = Array.from({ length: K }, (_, i) => lch(0.75, 0.14, (i / K) * Math.PI * 2 + 0.4));
  /** the five scene colours they come from (for the debug view) */
  source: RGB[] = [];

  private centers: Lab[] = [];
  private bag: number[] = [];

  /** re-cluster from an RGBA frame; warm-started from the last centres so the palette drifts, not jumps */
  update(rgba: ArrayLike<number>, w: number, h: number) {
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / SAMPLES)));
    const pts: Lab[] = [];
    for (let y = step >> 1; y < h; y += step) {
      for (let x = step >> 1; x < w; x += step) {
        const o = (y * w + x) * 4;
        pts.push(linToLab(LIN[rgba[o]], LIN[rgba[o + 1]], LIN[rgba[o + 2]]));
      }
    }
    if (pts.length < K) return;

    let cs = this.centers;
    if (cs.length !== K) cs = seed(pts);
    const assign = new Int32Array(pts.length);
    for (let it = 0; it < ITERS; it++) {
      const sum = cs.map(() => [0, 0, 0, 0]);
      for (let p = 0; p < pts.length; p++) {
        const q = pts[p];
        let best = 0, bd = Infinity;
        for (let k = 0; k < K; k++) {
          const d = dist2(q, cs[k]);
          if (d < bd) { bd = d; best = k; }
        }
        assign[p] = best;
        const s = sum[best];
        s[0] += q[0]; s[1] += q[1]; s[2] += q[2]; s[3]++;
      }
      cs = cs.map((c, k) => {
        const s = sum[k];
        if (s[3] > 0) return [s[0] / s[3], s[1] / s[3], s[2] / s[3]] as Lab;
        // an empty cluster takes the point worst served by its centre
        let far = 0, fd = -1;
        for (let p = 0; p < pts.length; p++) {
          const d = dist2(pts[p], cs[assign[p]]);
          if (d > fd) { fd = d; far = p; }
        }
        return [...pts[far]] as Lab;
      });
    }
    this.centers = cs;
    this.source = cs.map(([L, a, b]) => {
      const lin = labToLin(L, a, b);
      return [toSrgb(lin[0]), toSrgb(lin[1]), toSrgb(lin[2])];
    });

    // complements: opposite hue, stronger chroma, lightness mirrored into a readable band
    const hues = cs.map(([, a, b]) => Math.atan2(b, a) + Math.PI);
    spreadHues(hues);
    this.colors = cs.map(([L, a, b], k) => {
      const C = Math.min(C_MAX, Math.max(C_MIN, Math.hypot(a, b) * 1.5));
      return lch(0.58 + 0.27 * (1 - L), C, hues[k]);
    });
  }

  /** the next colour for a new creature; each of the five once per round, in random order */
  pick(): RGB {
    if (!this.bag.length) {
      this.bag = Array.from({ length: K }, (_, i) => i);
      for (let i = K - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return [...this.colors[this.bag.pop()!]] as RGB;
  }
}

function dist2(a: Lab, b: Lab) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

// k-means++ seeding
function seed(pts: Lab[]): Lab[] {
  const cs: Lab[] = [pts[Math.floor(Math.random() * pts.length)]];
  const d = new Float64Array(pts.length).fill(Infinity);
  while (cs.length < K) {
    let total = 0;
    const last = cs[cs.length - 1];
    for (let p = 0; p < pts.length; p++) {
      d[p] = Math.min(d[p], dist2(pts[p], last));
      total += d[p];
    }
    let r = Math.random() * total, pick = pts.length - 1;
    for (let p = 0; p < pts.length; p++) {
      r -= d[p];
      if (r <= 0) { pick = p; break; }
    }
    cs.push([...pts[pick]] as Lab);
  }
  return cs.map((c) => [...c] as Lab);
}

export const css = (c: RGB, a = 1) =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
