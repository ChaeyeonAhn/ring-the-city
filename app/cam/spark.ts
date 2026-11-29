import type { EdgeField } from "./edges";

// When a creature rings an edge, only the spot it touched lights up: a short line laid along the
// real edge there, drawn as a vector (no upscaled grid cells), fading in half a second.
//
// Where and which way: the edge cells in a small window around the creature, weighted by edge
// magnitude. Their mean is the contact point; their principal axis (2×2 covariance) is the edge's
// direction. With no edge cells nearby (the creature only grazed the dilated halo), it's a dot.

const LIFE = 0.5;
const MAX = 24;
const INK = "rgba(10,10,10,0.55)";

type Spark = { x: number; y: number; dx: number; dy: number; len: number; t0: number; peak: number };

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

  add(c: Contact, r: number, strength: number, now: number) {
    const len = c.found ? Math.min(44, Math.max(14, r * 2.2)) : 0;
    this.list.push({ x: c.x, y: c.y, dx: c.dx, dy: c.dy, len, t0: now, peak: 0.55 + Math.min(1, strength / 0.6) * 0.45 });
    if (this.list.length > MAX) this.list.shift();
  }

  draw(ctx: CanvasRenderingContext2D, now: number) {
    this.list = this.list.filter((s) => now - s.t0 < LIFE);
    if (!this.list.length) return;
    ctx.save();
    ctx.lineCap = "round";
    for (const s of this.list) {
      const a = (now - s.t0) / LIFE;
      const fade = s.peak * (1 - a) * (1 - a);
      const half = (s.len / 2) * (0.55 + 0.45 * (1 - (1 - a) ** 3)); // grows a little along the edge
      const ax = s.x - s.dx * half, ay = s.y - s.dy * half;
      const bx = s.x + s.dx * half, by = s.y + s.dy * half;

      // soft halo: one two-stop radial gradient, white → clear
      const R = 6 + s.len * 0.3;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, R);
      g.addColorStop(0, "rgba(255,255,255,0.55)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = fade;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(s.x, s.y, R, 0, Math.PI * 2);
      ctx.fill();

      // the line: a faint ink under-stroke keeps it visible on bright surfaces
      ctx.globalCompositeOperation = "source-over";
      ctx.beginPath();
      if (s.len > 0) {
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      } else {
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + 0.01, s.y);
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = s.len > 0 ? 3.5 : 6;
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = s.len > 0 ? 1.5 : 4;
      ctx.stroke();
    }
    ctx.restore();
  }
}
