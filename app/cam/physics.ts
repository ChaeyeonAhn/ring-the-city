import type { Creature } from "./creatures";
import type { EdgeField } from "./edges";

// Rain mode: the falling balls are rigid bodies. The city's edges are the walls they bounce off,
// and they bounce off each other too.
//
// The collision world is the edge cells (thin Sobel lines) that belong to a tracked blob, each
// treated as a small disc of half a cell. A ball overlaps some of them; the overlap-weighted sum of
// the directions from those cells to the ball center is the contact normal. If the overlapping
// cells surround the ball (the camera swung an edge right over it), the sum cancels out and the
// ball ghosts through instead of being flung somewhere arbitrary.
//
// Screen space, CSS px, y down.

export type World = {
  field: EdgeField;
  ids: Int32Array; // persistent blob id per cell (0 = none)
  W: number;
  H: number;
};

export type Bounce = {
  ball: Creature;
  blobId: number;
  impact: number; // normal speed into the wall, px/s
  x: number; // contact point
  y: number;
  nx: number; // contact normal, pointing out of the wall toward the ball
  ny: number;
};

const GRAVITY = 900; // px/s² on a 390px phone
const RESTITUTION = 0.78; // silicone ball on a hard surface
const SOFT = 0.25; // restitution for gentle contacts, so resting balls settle instead of buzzing
const FRICTION = 0.06; // tangential speed lost per contact
const BALL_E = 0.85;
const COHERENCE = 0.35; // |Σ n·w| / Σ w below this = surrounded by edges: no collision
const SETTLE = 2.5; // s of near-stillness before a ball fades away

type Hit = { nx: number; ny: number; pen: number; x: number; y: number; blobId: number };

/** where (and whether) ball c touches the edge world */
export function touch(c: { x: number; y: number; r: number }, world: World): Hit | null {
  const { field, ids, W, H } = world;
  const { w, h, edge } = field;
  if (!w || !h) return null;
  const cw = W / w, ch = H / h;
  const cr = 0.5 * Math.min(cw, ch);
  const reach = c.r + cr;
  const x0 = Math.max(0, Math.floor((c.x - reach) / cw)), x1 = Math.min(w - 1, Math.floor((c.x + reach) / cw));
  const y0 = Math.max(0, Math.floor((c.y - reach) / ch)), y1 = Math.min(h - 1, Math.floor((c.y + reach) / ch));
  let sx = 0, sy = 0, sw = 0, px = 0, py = 0, minD = Infinity, blobId = 0;
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const i = yy * w + xx;
      if (!edge[i] || ids[i] <= 0) continue;
      const ex = (xx + 0.5) * cw, ey = (yy + 0.5) * ch;
      const dx = c.x - ex, dy = c.y - ey;
      const d = Math.hypot(dx, dy);
      if (d >= reach) continue;
      const wt = reach - d;
      if (d > 1e-3) {
        sx += (dx / d) * wt;
        sy += (dy / d) * wt;
      }
      sw += wt;
      px += ex * wt;
      py += ey * wt;
      if (d < minD) {
        minD = d;
        blobId = ids[i];
      }
    }
  }
  if (sw <= 0) return null;
  const n = Math.hypot(sx, sy);
  if (n < COHERENCE * sw) return null;
  return { nx: sx / n, ny: sy / n, pen: reach - minD, x: px / sw, y: py / sw, blobId };
}

export class Bouncer {
  /** advance every rain ball by dt; returns the wall hits worth a sound */
  step(balls: Creature[], world: World | null, dt: number): Bounce[] {
    const unit = Math.min(world?.W ?? 390, world?.H ?? 390) / 390;
    const out: Bounce[] = [];
    if (dt <= 0) return out;
    const fastest = balls.reduce((m, b) => Math.max(m, Math.hypot(b.vx, b.vy) / b.r), 0);
    const n = Math.min(8, Math.max(1, Math.ceil(fastest * dt / 0.35)));
    const h = dt / n;
    const best = new Map<Creature, Bounce>();

    for (let s = 0; s < n; s++) {
      for (const b of balls) {
        b.vy += GRAVITY * unit * h;
        b.x += b.vx * h;
        b.y += b.vy * h;
        if (!world || b.leaving) continue;
        const t = touch(b, world);
        if (!t) continue;
        b.x += t.nx * Math.min(t.pen, b.r * 0.5);
        b.y += t.ny * Math.min(t.pen, b.r * 0.5);
        const vn = b.vx * t.nx + b.vy * t.ny;
        if (vn >= 0) continue;
        const e = -vn > 70 * unit ? RESTITUTION : SOFT;
        const tx = b.vx - vn * t.nx, ty = b.vy - vn * t.ny;
        b.vx = tx * (1 - FRICTION) - e * vn * t.nx;
        b.vy = ty * (1 - FRICTION) - e * vn * t.ny;
        const prev = best.get(b);
        if (!prev || -vn > prev.impact) best.set(b, { ball: b, blobId: t.blobId, impact: -vn, x: t.x, y: t.y, nx: t.nx, ny: t.ny });
      }
      collidePairs(balls);
    }

    for (const b of balls) {
      // roll: spin follows the speed along the screen, squash springs back
      b.spin += (b.vx / b.r) * dt;
      b.squash *= Math.exp(-dt * 22);
      if (Math.hypot(b.vx, b.vy) < 30 * unit) b.still += dt;
      else b.still = 0;
      if (b.still > SETTLE) b.leaving = true;
    }
    for (const hit of best.values()) {
      const sq = Math.min(1, hit.impact / (700 * unit));
      if (sq > hit.ball.squash) {
        hit.ball.squash = sq;
        hit.ball.squashAng = Math.atan2(hit.ny, hit.nx);
      }
      out.push(hit);
    }
    return out;
  }
}

function collidePairs(balls: Creature[]) {
  for (let i = 0; i < balls.length; i++) {
    const a = balls[i];
    for (let j = i + 1; j < balls.length; j++) {
      const b = balls[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const rr = a.r + b.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      const ma = a.r * a.r * a.r, mb = b.r * b.r * b.r;
      const ia = 1 / ma, ib = 1 / mb;
      const push = (rr - d) / (ia + ib);
      a.x -= nx * push * ia;
      a.y -= ny * push * ia;
      b.x += nx * push * ib;
      b.y += ny * push * ib;
      const vrel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vrel >= 0) continue;
      const j2 = (-(1 + BALL_E) * vrel) / (ia + ib);
      a.vx -= j2 * ia * nx;
      a.vy -= j2 * ia * ny;
      b.vx += j2 * ib * nx;
      b.vy += j2 * ib * ny;
    }
  }
}
