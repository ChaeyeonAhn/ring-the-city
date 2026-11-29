// The virtual things that pass over the camera image. Screen space, CSS pixels.
// Tapping the screen cycles the mode; the old creatures fade out while the new ones arrive.

export type Mode = "swim" | "rain" | "float";
export const MODES: Mode[] = ["swim", "rain", "float"];

export type Creature = {
  id: number;
  mode: Mode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
  /** 0..1 fade; leaving creatures fade to 0 and are removed */
  alpha: number;
  leaving: boolean;
  // hit bookkeeping (hits.ts)
  seen: Map<number, number>;
  primed: boolean;
  lastRing: number;
};

let nextId = 1;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function make(mode: Mode, x: number, y: number, vx: number, vy: number, r: number, alpha = 1): Creature {
  return {
    id: nextId++, mode, x, y, vx, vy, r, phase: Math.random() * Math.PI * 2, alpha, leaving: false,
    seen: new Map(), primed: false, lastRing: -1,
  };
}

export class School {
  creatures: Creature[] = [];
  mode: Mode = "swim";
  private spawnAcc = 0;
  private t = 0;

  setMode(mode: Mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    for (const c of this.creatures) c.leaving = true;
    this.spawnAcc = 0;
  }

  step(dt: number, W: number, H: number) {
    this.t += dt;
    const unit = Math.min(W, H) / 390; // sizes are designed on a 390px-wide phone
    this.spawn(dt, W, H, unit);

    for (const c of this.creatures) {
      c.phase += dt;
      if (c.leaving) c.alpha = Math.max(0, c.alpha - dt / 0.4);
      else if (c.alpha < 1) c.alpha = Math.min(1, c.alpha + dt / 0.6);

      if (c.mode === "swim") {
        c.x += c.vx * dt;
        c.y += Math.sin(c.phase * 1.7) * 14 * unit * dt;
      } else if (c.mode === "rain") {
        c.vy = Math.min(c.vy + 420 * unit * dt, 520 * unit);
        c.x += c.vx * dt;
        c.y += c.vy * dt;
      } else {
        // slow drift: velocity follows a smooth wandering direction, with a slight upward pull
        const ang = Math.sin(c.phase * 0.31 + c.id) * 2.4 + Math.cos(c.phase * 0.17 + c.id * 1.3) * 1.6;
        const sp = 22 * unit;
        c.vx += (Math.cos(ang) * sp - c.vx) * dt * 0.8;
        c.vy += (Math.sin(ang) * sp - 6 * unit - c.vy) * dt * 0.8;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        // wrap around softly
        const m = c.r * 2;
        if (c.x < -m) c.x = W + m;
        if (c.x > W + m) c.x = -m;
        if (c.y < -m) c.y = H + m;
        if (c.y > H + m) c.y = -m;
      }
    }

    this.creatures = this.creatures.filter((c) => {
      if (c.leaving && c.alpha <= 0) return false;
      const m = c.r * 4;
      if (c.mode === "swim") return c.vx > 0 ? c.x < W + m : c.x > -m;
      if (c.mode === "rain") return c.y < H + m;
      return true;
    });
  }

  private spawn(dt: number, W: number, H: number, unit: number) {
    const active = this.creatures.filter((c) => !c.leaving).length;
    if (this.mode === "swim") {
      if (active >= 7) return;
      this.spawnAcc += dt * 1.2;
      while (this.spawnAcc >= 1) {
        this.spawnAcc--;
        const dir = Math.random() < 0.5 ? 1 : -1;
        const r = rand(9, 16) * unit;
        this.creatures.push(
          make("swim", dir > 0 ? -r * 3 : W + r * 3, rand(0.08, 0.92) * H, dir * rand(40, 95) * unit, 0, r),
        );
      }
    } else if (this.mode === "rain") {
      this.spawnAcc += dt * 3.2;
      while (this.spawnAcc >= 1) {
        this.spawnAcc--;
        const r = rand(5, 11) * unit;
        this.creatures.push(make("rain", rand(0.04, 0.96) * W, -r * 2, rand(-8, 8) * unit, rand(0, 60) * unit, r));
      }
    } else {
      // all floating bubbles appear at once, fading in where they are
      for (let k = active; k < 10; k++) {
        const r = rand(10, 22) * unit;
        this.creatures.push(make("float", rand(0.1, 0.9) * W, rand(0.1, 0.9) * H, 0, 0, r, 0));
      }
    }
  }
}

// ---- drawing (black & white; a 1px dark rim keeps white shapes readable on bright camera images)

const WHITE = "#ffffff";
const INK = "rgba(10,10,10,0.85)";

export function drawCreature(ctx: CanvasRenderingContext2D, c: Creature) {
  if (c.alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = c.alpha;
  ctx.translate(c.x, c.y);
  if (c.mode === "swim") drawFish(ctx, c);
  else if (c.mode === "rain") {
    ctx.beginPath();
    ctx.arc(0, 0, c.r, 0, Math.PI * 2);
    ctx.fillStyle = WHITE;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, c.r + 1.25, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, c.r, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = WHITE;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-c.r * 0.38, -c.r * 0.38, c.r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = WHITE;
    ctx.fill();
  }
  ctx.restore();
}

function drawFish(ctx: CanvasRenderingContext2D, c: Creature) {
  const dir = c.vx >= 0 ? 1 : -1;
  ctx.scale(dir, 1);
  const L = c.r * 1.25, H = c.r * 0.62;
  const wag = Math.sin(c.phase * 9) * 0.35;
  ctx.beginPath();
  // body: two curves nose → tail root
  ctx.moveTo(L, 0);
  ctx.quadraticCurveTo(L * 0.2, -H * 1.5, -L * 0.75, 0);
  ctx.quadraticCurveTo(L * 0.2, H * 1.5, L, 0);
  // tail
  ctx.moveTo(-L * 0.7, 0);
  ctx.lineTo(-L * 1.35, -H * 0.9 + wag * H);
  ctx.lineTo(-L * 1.35, H * 0.9 + wag * H);
  ctx.closePath();
  ctx.fillStyle = WHITE;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(L * 0.55, -H * 0.18, Math.max(1.2, c.r * 0.09), 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
}
