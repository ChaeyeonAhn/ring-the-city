import { css, type RGB } from "./palette";

// The virtual things that pass over the camera image. Screen space, CSS pixels.
// Tapping the screen cycles the mode; the old creatures fade out while the new ones arrive.

// "snow" is the Christmas mode: the last stop of the tap cycle, and where /christmas starts.
export type Mode = "swim" | "rain" | "float" | "snow";
export const MODES: Mode[] = ["swim", "rain", "float", "snow"];

// Snow: soft white flakes falling straight through the city (no bouncing), swaying a little.
// Each has a depth z (0 far … 1 near): near ones are bigger, faster, sway wider. Only the near
// ones ring, so the twinkle stays a tune and not a wash.
// hardness: like a brush's, the solid fraction of the radius before the soft falloff begins.
export const SNOW = { count: 44, ringDepth: 0.62, r: [2.5, 12], hardness: 0.35, fall: [20, 68], sway: [5, 18] } as const;

// Fish species: each has its own silhouette and markings (render.ts) and its own way of swimming.
//   r       body radius range, px on a 390px phone
//   speed   px/s range
//   bob     up-and-down amplitude (px) and rate (rad/s)
//   quad    half size of the drawing quad in units of r (tall angelfish, long-tailed goldfish …)
//   tall    2D fallback: body height relative to the sardine
type Species = { r: [number, number]; speed: [number, number]; bob: [number, number]; quad: [number, number]; tall: number };
export const SPECIES: Species[] = [
  { r: [10, 15], speed: [60, 100], bob: [12, 1.9], quad: [2.0, 0.85], tall: 1 }, // sardine: slim, quick
  { r: [13, 18], speed: [26, 42], bob: [8, 0.9], quad: [1.35, 1.58], tall: 1.9 }, // angelfish: tall sails, glides
  { r: [12, 16], speed: [34, 58], bob: [14, 1.3], quad: [1.95, 0.9], tall: 1.2 }, // goldfish: chubby, veil tail
  { r: [10, 14], speed: [18, 32], bob: [18, 1.1], quad: [1.25, 0.78], tall: 1.5 }, // puffer: round, bobs slowly
];

export type Creature = {
  id: number;
  mode: Mode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
  /** fish species, index into SPECIES (0 for balls and bubbles) */
  kind: number;
  /** snow: depth, 0 far … 1 near (0 for the others) */
  z: number;
  /** 0..1 fade; leaving creatures fade to 0 and are removed */
  alpha: number;
  leaving: boolean;
  // hit bookkeeping (hits.ts)
  seen: Map<number, number>;
  primed: boolean;
  lastRing: number;
  // rain balls (physics.ts)
  squash: number; // 0..1 impact flattening, springs back
  squashAng: number; // direction of the last impact normal (screen, y down)
  still: number; // seconds spent nearly motionless
  /** body colour, sRGB 0..1: a complement of the camera's palette (palette.ts), fixed at spawn */
  color: RGB;
};

let nextId = 1;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function make(mode: Mode, color: RGB, x: number, y: number, vx: number, vy: number, r: number, alpha = 1, kind = 0): Creature {
  return {
    id: nextId++, mode, kind, z: 0, x, y, vx, vy, r, phase: Math.random() * Math.PI * 2, alpha, leaving: false,
    seen: new Map(), primed: false, lastRing: -1,
    squash: 0, squashAng: 0, still: 0, color,
  };
}

export class School {
  creatures: Creature[] = [];
  constructor(public mode: Mode = "swim") {}
  /** the colour of the next creature (Stage hooks this up to the camera palette) */
  paint: () => RGB = () => [1, 1, 1];
  private spawnAcc = 0;
  private t = 0;
  private kinds: number[] = [];

  /** species come from a shuffled bag too, so every kind shows up */
  private nextKind() {
    if (!this.kinds.length) {
      this.kinds = SPECIES.map((_, i) => i);
      for (let i = this.kinds.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.kinds[i], this.kinds[j]] = [this.kinds[j], this.kinds[i]];
      }
    }
    return this.kinds.pop()!;
  }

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
        const [amp, rate] = SPECIES[c.kind].bob;
        c.vy = Math.sin(c.phase * rate) * amp * unit; // a gentle up-and-down; the fish tilts with it
        c.x += c.vx * dt;
        c.y += c.vy * dt;
      } else if (c.mode === "rain") {
        // moved by physics.ts (gravity, edges, each other)
      } else if (c.mode === "snow") {
        const amp = (SNOW.sway[0] + (SNOW.sway[1] - SNOW.sway[0]) * c.z) * unit;
        const rate = 0.5 + 0.4 * ((c.id * 0.618) % 1);
        c.vx = Math.cos(c.phase * rate + c.id) * amp * rate;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        const m = c.r * 2;
        if (c.x < -m) c.x = W + m;
        if (c.x > W + m) c.x = -m;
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
      if (c.mode === "rain") return c.y < H + m && c.x > -m && c.x < W + m;
      if (c.mode === "snow") return c.y < H + m;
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
        const kind = this.nextKind();
        const sp = SPECIES[kind];
        const r = rand(...sp.r) * unit;
        const vx = dir * rand(...sp.speed) * unit;
        this.creatures.push(make("swim", this.paint(), dir > 0 ? -r * 3 : W + r * 3, rand(0.08, 0.92) * H, vx, 0, r, 1, kind));
      }
    } else if (this.mode === "rain") {
      if (active >= 16) return;
      this.spawnAcc += dt * 2.4;
      while (this.spawnAcc >= 1) {
        this.spawnAcc--;
        const r = rand(7, 13) * unit;
        this.creatures.push(make("rain", this.paint(), rand(0.06, 0.94) * W, -r * 2, rand(-30, 30) * unit, rand(0, 80) * unit, r));
      }
    } else if (this.mode === "snow") {
      // the first fall fills the whole screen (fading in where they are); after that each flake
      // that drops out the bottom is replaced by one just above the top
      const fill = active === 0;
      for (let k = active; k < SNOW.count; k++) {
        const z = Math.random();
        const r = (SNOW.r[0] + (SNOW.r[1] - SNOW.r[0]) * z ** 1.5) * unit;
        const vy = (SNOW.fall[0] + (SNOW.fall[1] - SNOW.fall[0]) * z) * rand(0.85, 1.15) * unit;
        const y = fill ? rand(0, 1) * H : -r * 2 - rand(0, 0.08) * H;
        const c = make("snow", [1, 1, 1], rand(0, 1) * W, y, 0, vy, r, fill ? 0 : 1);
        c.z = z;
        this.creatures.push(c);
      }
    } else {
      // all floating bubbles appear at once, fading in where they are
      for (let k = active; k < 10; k++) {
        const r = rand(10, 22) * unit;
        this.creatures.push(make("float", this.paint(), rand(0.1, 0.9) * W, rand(0.1, 0.9) * H, 0, 0, r, 0));
      }
    }
  }
}

/** peak opacity of a flake: far ones are fainter */
export const snowOpacity = (c: Creature) => 0.5 + 0.45 * c.z;

// ---- 2D fallback drawing (a 1px dark rim keeps the shapes readable on bright camera images)

const INK = "rgba(10,10,10,0.85)";

export function drawCreature(ctx: CanvasRenderingContext2D, c: Creature) {
  if (c.alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = c.alpha;
  ctx.translate(c.x, c.y);
  const fill = css(c.color);
  if (c.mode === "swim") drawFish(ctx, c, fill);
  else if (c.mode === "snow") {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c.r);
    g.addColorStop(0, `rgba(255,255,255,${snowOpacity(c)})`);
    g.addColorStop(SNOW.hardness, `rgba(255,255,255,${snowOpacity(c)})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, c.r, 0, Math.PI * 2);
    ctx.fill();
  } else if (c.mode === "rain") {
    ctx.beginPath();
    ctx.arc(0, 0, c.r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, c.r + 1.25, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, c.r, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = fill;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-c.r * 0.38, -c.r * 0.38, c.r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  ctx.restore();
}

function drawFish(ctx: CanvasRenderingContext2D, c: Creature, fill: string) {
  const dir = c.vx >= 0 ? 1 : -1;
  ctx.scale(dir, 1);
  const L = c.r * 1.25, H = c.r * 0.62 * SPECIES[c.kind].tall;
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
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(L * 0.55, -H * 0.18, Math.max(1.2, c.r * 0.09), 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
}
