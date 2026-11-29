// Edge "blobs" from one camera frame.
//
//   rgba (low-res grid) → per-channel Sobel magnitude (max over R, G, B, so hue edges count too)
//   → EMA over frames (a hand-held phone makes single-frame edges flicker)
//   → adaptive hysteresis threshold → dilate → 4-connected components
//
// One blob ≈ one "thing" in the scene: a bottle's outline, highlights and refraction lines end up
// fused together by the dilation, so a creature entering a bottle rings once, not once per line.
// Everything here is plain typed-array work on a ~110×240 grid: a few ms on a phone.

export type Blob = {
  label: number; // frame-local, 1..n (0 = no blob in the label map)
  area: number; // cells, after dilation
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  strength: number; // mean edge magnitude on the blob's edge cells, 0..1
};

export type EdgeParams = {
  floor: number; // the strong threshold never goes below this (so flat scenes don't turn noise into edges)
  keep: number; // at most this fraction of cells may be strong (so busy scenes don't become one huge blob)
  ratio: number; // weak threshold = strong threshold × ratio (hysteresis)
  dilate: number; // radius in cells; 0 = every thin line is its own blob
  smooth: number; // EMA weight of the newest frame (1 = no smoothing)
  minArea: number; // blobs smaller than this (cells) are dropped
};

export const DEFAULT_EDGE: EdgeParams = {
  floor: 0.16,
  keep: 0.1,
  ratio: 0.5,
  dilate: 2,
  smooth: 0.55,
  minArea: 12,
};

export class EdgeField {
  w = 0;
  h = 0;
  /** smoothed edge magnitude, 0..1 */
  mag = new Float32Array(0);
  /** thresholded edges (before dilation) */
  edge = new Uint8Array(0);
  /** dilated edges */
  dil = new Uint8Array(0);
  /** frame-local blob label per cell: >0 blob, 0 none, -1 dropped (too small) */
  labels = new Int32Array(0);
  /** the strong threshold used on the last frame (for the debug view) */
  hi = 0;

  private raw = new Float32Array(0);
  private tmp = new Uint8Array(0);
  private queue = new Int32Array(0);
  private hist = new Uint32Array(256);
  private fresh = true;

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const n = w * h;
    this.w = w;
    this.h = h;
    this.mag = new Float32Array(n);
    this.raw = new Float32Array(n);
    this.edge = new Uint8Array(n);
    this.dil = new Uint8Array(n);
    this.tmp = new Uint8Array(n);
    this.labels = new Int32Array(n);
    this.queue = new Int32Array(n);
    this.fresh = true;
  }

  /** forget the temporal history (after the camera was paused, the grid changed, …) */
  reset() {
    this.fresh = true;
  }

  update(rgba: ArrayLike<number>, w: number, h: number, p: EdgeParams = DEFAULT_EDGE): Blob[] {
    this.resize(w, h);
    this.sobel(rgba);
    this.temporal(p.smooth);
    this.threshold(p);
    this.dilate(p.dilate);
    return this.label(p.minArea);
  }

  private sobel(px: ArrayLike<number>) {
    const { w, h, raw } = this;
    raw.fill(0);
    const norm = 1 / (4 * 255);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const a = (i - w - 1) << 2, b = (i - w) << 2, c = (i - w + 1) << 2;
        const d = (i - 1) << 2, f = (i + 1) << 2;
        const g = (i + w - 1) << 2, hh = (i + w) << 2, k = (i + w + 1) << 2;
        let best = 0;
        for (let ch = 0; ch < 3; ch++) {
          const gx = px[c + ch] + 2 * px[f + ch] + px[k + ch] - px[a + ch] - 2 * px[d + ch] - px[g + ch];
          const gy = px[g + ch] + 2 * px[hh + ch] + px[k + ch] - px[a + ch] - 2 * px[b + ch] - px[c + ch];
          const m = gx * gx + gy * gy;
          if (m > best) best = m;
        }
        raw[i] = Math.min(1, Math.sqrt(best) * norm);
      }
    }
  }

  private temporal(alpha: number) {
    const { mag, raw } = this;
    if (this.fresh) {
      mag.set(raw);
      this.fresh = false;
      return;
    }
    for (let i = 0; i < mag.length; i++) mag[i] += (raw[i] - mag[i]) * alpha;
  }

  private threshold(p: EdgeParams) {
    const { w, h, mag, edge, hist, queue } = this;
    const n = w * h;

    // adaptive ceiling: the magnitude above which only `keep` of the cells lie
    hist.fill(0);
    for (let i = 0; i < n; i++) hist[Math.min(255, (mag[i] * 255) | 0)]++;
    let above = 0, bin = 255;
    const limit = p.keep * n;
    while (bin > 0 && above + hist[bin] <= limit) above += hist[bin--];
    const hi = Math.max(p.floor, (bin + 1) / 255);
    const lo = hi * p.ratio;
    this.hi = hi;

    // hysteresis: strong cells seed, weak cells join when 8-connected to a seed
    edge.fill(0);
    let tail = 0;
    for (let i = 0; i < n; i++) {
      if (mag[i] >= hi) {
        edge[i] = 1;
        queue[tail++] = i;
      }
    }
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const x = i % w, y = (i / w) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (edge[j] || mag[j] < lo) continue;
          edge[j] = 1;
          queue[tail++] = j;
        }
      }
    }
  }

  // separable square max filter with running counts: O(n) for any radius
  private dilate(r: number) {
    const { w, h, edge, dil, tmp } = this;
    if (r <= 0) {
      dil.set(edge);
      return;
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let count = 0;
      for (let x = 0; x < Math.min(r, w); x++) count += edge[row + x];
      for (let x = 0; x < w; x++) {
        if (x + r < w) count += edge[row + x + r];
        if (x - r - 1 >= 0) count -= edge[row + x - r - 1];
        tmp[row + x] = count > 0 ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = 0; y < Math.min(r, h); y++) count += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + r < h) count += tmp[(y + r) * w + x];
        if (y - r - 1 >= 0) count -= tmp[(y - r - 1) * w + x];
        dil[y * w + x] = count > 0 ? 1 : 0;
      }
    }
  }

  private label(minArea: number): Blob[] {
    const { w, h, dil, edge, mag, labels, queue } = this;
    labels.fill(0);
    const blobs: Blob[] = [];
    let next = 1;
    for (let s = 0; s < w * h; s++) {
      if (!dil[s] || labels[s] !== 0) continue;
      // BFS; the queue keeps every visited cell so a too-small blob can be relabeled afterwards
      let tail = 0;
      queue[tail++] = s;
      labels[s] = next;
      let x0 = w, y0 = h, x1 = 0, y1 = 0, sx = 0, sy = 0, sm = 0, se = 0;
      for (let head = 0; head < tail; head++) {
        const i = queue[head];
        const x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        sx += x;
        sy += y;
        if (edge[i]) {
          sm += mag[i];
          se++;
        }
        if (x > 0 && dil[i - 1] && labels[i - 1] === 0) { labels[i - 1] = next; queue[tail++] = i - 1; }
        if (x < w - 1 && dil[i + 1] && labels[i + 1] === 0) { labels[i + 1] = next; queue[tail++] = i + 1; }
        if (y > 0 && dil[i - w] && labels[i - w] === 0) { labels[i - w] = next; queue[tail++] = i - w; }
        if (y < h - 1 && dil[i + w] && labels[i + w] === 0) { labels[i + w] = next; queue[tail++] = i + w; }
      }
      if (tail < minArea) {
        for (let q = 0; q < tail; q++) labels[queue[q]] = -1;
        continue;
      }
      blobs.push({
        label: next,
        area: tail,
        x0, y0, x1, y1,
        cx: sx / tail,
        cy: sy / tail,
        strength: se ? sm / se : 0,
      });
      next++;
    }
    return blobs;
  }
}
