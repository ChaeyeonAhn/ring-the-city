import type { Tracked } from "./blobs";
import { SNOW, type Creature, type Mode } from "./creatures";
import { scaleNote, type Voice } from "./chime";

export type Hit = {
  blob: Tracked;
  creature: Creature;
  midi: number;
  velocity: number;
  voice: Voice;
};

export type Grid = {
  ids: Int32Array; // persistent blob id per cell
  w: number;
  h: number;
  blobs: Map<number, Tracked>;
};

const REARM = 0.15; // a creature must be out of a blob this long (s) before it can ring it again
const CREATURE_GAP = 0.18; // one creature rings at most this often
const BLOB_GAP = 0.12; // one blob rings at most this often (several creatures entering together)

const SNOW_GAP = 0.6; // a flake rings at most this often

const VOICE: Record<Mode, Voice> = { swim: "celesta", rain: "marimba", float: "bloop", snow: "glock" };

// 9 sample points over the creature's disc, as offsets in units of r
const RING = [[0, 0], ...Array.from({ length: 8 }, (_, k) => {
  const a = (k / 8) * Math.PI * 2;
  return [Math.cos(a) * 0.75, Math.sin(a) * 0.75];
})];

export class HitDetector {
  private blobRing = new Map<number, number>();

  /** screen size in CSS px; `now` in seconds */
  check(creatures: Creature[], grid: Grid, W: number, H: number, now: number): Hit[] {
    const hits: Hit[] = [];
    const sx = grid.w / W, sy = grid.h / H;
    const here = new Set<number>();
    for (const c of creatures) {
      if (c.mode === "rain") continue; // balls ring when they bounce (physics.ts)
      if (c.mode === "snow" && c.z < SNOW.ringDepth) continue; // far flakes are only scenery
      if (c.alpha < 0.5 || c.leaving) {
        c.primed = false; // fading in/out: track, but never ring
      }
      here.clear();
      for (const [ox, oy] of RING) {
        const gx = Math.floor((c.x + ox * c.r) * sx), gy = Math.floor((c.y + oy * c.r) * sy);
        if (gx < 0 || gy < 0 || gx >= grid.w || gy >= grid.h) continue;
        const id = grid.ids[gy * grid.w + gx];
        if (id > 0) here.add(id);
      }
      let entered: Tracked | null = null;
      for (const id of here) {
        const last = c.seen.get(id);
        c.seen.set(id, now);
        if (last !== undefined && now - last < REARM) continue;
        const b = grid.blobs.get(id);
        if (b && (!entered || b.area > entered.area)) entered = b;
      }
      for (const [id, t] of c.seen) if (now - t > 1) c.seen.delete(id);

      const canRing = c.primed && now - c.lastRing >= (c.mode === "snow" ? SNOW_GAP : CREATURE_GAP);
      if (!c.primed && c.alpha >= 0.5 && !c.leaving) c.primed = true;
      if (!entered || !canRing) continue;
      if (now - (this.blobRing.get(entered.id) ?? -1) < BLOB_GAP) continue;
      c.lastRing = now;
      this.blobRing.set(entered.id, now);
      hits.push({ blob: entered, creature: c, ...pitch(entered, grid, c.y * sy, c.mode), voice: VOICE[c.mode] });
    }
    return hits;
  }

  reset() {
    this.blobRing.clear();
  }
}

// Same rules as glass-projection: a bigger blob (a bigger vessel) rings lower; touching it higher up
// raises the note a few scale degrees; a crisper edge rings louder.
export function pitch(b: Tracked, grid: { w: number; h: number }, hitGy: number, mode: Mode) {
  const frac = b.area / (grid.w * grid.h);
  const t = Math.min(1, Math.max(0, Math.log(frac / 0.002) / Math.log(0.35 / 0.002)));
  const base = 86 - t * 34; // ≈ D6 for a speck … ≈ C4 for a third of the screen
  const span = Math.max(1, b.y1 - b.y0);
  const height = Math.min(1, Math.max(0, (b.y1 - hitGy) / span));
  const steps = Math.round(height * 3) + (mode === "float" ? 4 : 0);
  const velocity = Math.min(1, 0.3 + Math.min(1, b.strength / 0.6) * 0.6) * (mode === "float" ? 0.7 : mode === "snow" ? 0.75 : 1);
  return { midi: scaleNote(base, steps), velocity };
}
