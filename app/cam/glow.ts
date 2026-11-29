import type { Tracked } from "./blobs";

// When a blob rings, its shape lights up and spreads out for a moment.
// The blob's cells are snapshotted at hit time into a tiny canvas (edge lines bright, the dilated
// halo dimmer); drawing that low-res mask scaled up with smoothing gives the soft glow for free.
// Plus a thin ripple from the point the creature touched.

const LIFE = 0.7;
const RIPPLE_LIFE = 0.6;
const MAX = 14;

type Glow = { img: HTMLCanvasElement; x0: number; y0: number; cx: number; cy: number; t0: number; peak: number };
type Ripple = { x: number; y: number; r: number; t0: number };

export class Glows {
  private glows: Glow[] = [];
  private ripples: Ripple[] = [];

  add(b: Tracked, ids: Int32Array, edge: Uint8Array, gw: number, now: number, at: { x: number; y: number; r: number }) {
    const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
    const img = document.createElement("canvas");
    img.width = w;
    img.height = h;
    const ctx = img.getContext("2d")!;
    const data = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (b.y0 + y) * gw + b.x0 + x;
        if (ids[i] !== b.id) continue;
        const o = (y * w + x) * 4;
        data.data[o] = data.data[o + 1] = data.data[o + 2] = 255;
        data.data[o + 3] = edge[i] ? 255 : 90;
      }
    }
    ctx.putImageData(data, 0, 0);
    this.glows.push({ img, x0: b.x0, y0: b.y0, cx: b.cx, cy: b.cy, t0: now, peak: 0.35 + b.strength * 0.5 });
    if (this.glows.length > MAX) this.glows.shift();
    this.ripples.push({ ...at, t0: now });
    if (this.ripples.length > MAX) this.ripples.shift();
  }

  /** cw, ch = screen size of one grid cell */
  draw(ctx: CanvasRenderingContext2D, now: number, cw: number, ch: number) {
    this.glows = this.glows.filter((g) => now - g.t0 < LIFE);
    this.ripples = this.ripples.filter((r) => now - r.t0 < RIPPLE_LIFE);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    for (const g of this.glows) {
      const a = (now - g.t0) / LIFE;
      const s = 1 + 0.12 * a; // spread out around the blob's centroid
      const cx = (g.cx + 0.5) * cw, cy = (g.cy + 0.5) * ch;
      ctx.save();
      ctx.globalAlpha = g.peak * (1 - a) * (1 - a);
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      ctx.translate(-cx, -cy);
      ctx.drawImage(g.img, g.x0 * cw, g.y0 * ch, g.img.width * cw, g.img.height * ch);
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    for (const r of this.ripples) {
      const a = (now - r.t0) / RIPPLE_LIFE;
      ctx.globalAlpha = 0.8 * (1 - a);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r + a * 36 * Math.max(1, r.r / 12), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
