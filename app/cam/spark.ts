import type { EdgeField } from "./edges";
import { css, type RGB } from "./palette";

// When a creature rings an edge, only the spot it touched lights up: a soft white glow, fading in
// half a second, white at the heart and the creature's colour around it.
//
// Where: the edge cells in a small window around the creature, weighted by edge magnitude; their
// mean is the contact point (their principal axis, the edge's direction, is kept for callers).

const LIFE = 0.5;
const MAX = 24;
type Spark = { x: number; y: number; r: number; t0: number; peak: number; color: RGB };

export type Contact = { x: number; y: number; dx: number; dy: number; found: boolean };

/** contact point (screen px) and edge direction near a creature at (x, y) with radius r */
export function contact(field: EdgeField, x: number, y: number, r: number, W: number, H: number): Contact {
  const { w, h, edge, mag } = field;
  const cw = W / w, ch = H / h;
  const gx = x / cw, gy = y / ch;
  const R = Math.ceil(r / Math.min(cw, ch)) + 2;
  let sw = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  const x0 = Math.max(0, Math.floor(gx - R)), x1 = Math.min(w - 1, Math.ceil(gx + R));
  const y0 = Math.max(0, Math.floor(gy - R)), y1 = Math.min(h - 1, Math.ceil(gy + R));
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = yy * w + xx;
      if (!edge[i]) continue;
      const px = (xx + 0.5) * cw, py = (yy + 0.5) * ch;
      const d2 = (px - x) ** 2 + (py - y) ** 2;
      const wt = mag[i] / (1 + d2 / (r * r)); // closer and crisper counts more
      sw += wt;
      sx += wt * px;
      sy += wt * py;
      sxx += wt * px * px;
      syy += wt * py * py;
      sxy += wt * px * py;
    }
  }
  if (sw <= 0) return { x, y, dx: 1, dy: 0, found: false };
  const mx = sx / sw, my = sy / sw;
  const cxx = sxx / sw - mx * mx, cyy = syy / sw - my * my, cxy = sxy / sw - mx * my;
  const a = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  return { x: mx, y: my, dx: Math.cos(a), dy: Math.sin(a), found: true };
}

export class Sparks {
  private list: Spark[] = [];

  /** a soft glow at (x, y) that lights up at time t0 (when its note sounds) */
  add(x: number, y: number, r: number, strength: number, t0: number, color: RGB = [1, 1, 1]) {
    this.list.push({ x, y, r: Math.min(30, Math.max(12, r * 1.5)), t0, peak: 0.5 + Math.min(1, strength / 0.6) * 0.4, color });
    if (this.list.length > MAX) this.list.shift();
  }

  draw(ctx: CanvasRenderingContext2D, now: number) {
    this.list = this.list.filter((s) => now - s.t0 < LIFE);
    if (!this.list.length) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const s of this.list) {
      const a = (now - s.t0) / LIFE;
      if (a < 0) continue; // its note hasn't sounded yet
      const fade = s.peak * (1 - a) * (1 - a);
      const R = s.r * (0.8 + 0.4 * (1 - (1 - a) ** 3)); // blooms a little as it fades
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, R);
      g.addColorStop(0, "rgba(255,255,255,0.85)");
      g.addColorStop(0.4, css(s.color, 0.6));
      g.addColorStop(1, css(s.color, 0));
      ctx.globalAlpha = fade;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(s.x, s.y, R, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
