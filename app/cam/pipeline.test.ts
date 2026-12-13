import { describe, expect, it } from "vitest";
import { BlobTracker } from "./blobs";
import { DEFAULT_EDGE, EdgeField } from "./edges";
import { pitch } from "./hits";
import { Bouncer, touch } from "./physics";
import { SNOW, School } from "./creatures";
import { SLICE, SLICES, slice } from "./sleigh";
import { contact } from "./spark";
import { PROGRESSION, XMAS_PROGRESSION, pickNote } from "./music";
import { Palette, hueOf, spreadHues } from "./palette";

const W = 100, H = 160;

// a dark scene with bright rectangles ("bottles"); optional per-pixel noise
function scene(rects: [number, number, number, number][], noise = 0) {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inside = rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      const v = (inside ? 220 : 30) + (Math.random() - 0.5) * noise;
      const o = (y * W + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = v;
      px[o + 3] = 255;
    }
  }
  return px;
}

const run = (px: Uint8ClampedArray, field = new EdgeField()) => field.update(px, W, H, { ...DEFAULT_EDGE, smooth: 1 });

describe("EdgeField", () => {
  it("turns one bright rectangle into one blob around it", () => {
    const blobs = run(scene([[30, 40, 60, 110]]));
    expect(blobs).toHaveLength(1);
    const b = blobs[0];
    expect(b.x0).toBeLessThanOrEqual(30);
    expect(b.x1).toBeGreaterThanOrEqual(60);
    expect(b.y0).toBeLessThanOrEqual(40);
    expect(b.y1).toBeGreaterThanOrEqual(110);
    expect(b.strength).toBeGreaterThan(0.3);
  });

  it("keeps two separate rectangles apart", () => {
    expect(run(scene([[10, 10, 30, 50], [60, 90, 85, 140]]))).toHaveLength(2);
  });

  it("finds nothing in a flat, slightly noisy scene", () => {
    expect(run(scene([], 12))).toHaveLength(0);
  });

  it("sees an edge between colors of equal brightness", () => {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const left = i % W < W / 2;
      px.set(left ? [200, 40, 40, 255] : [40, 40, 200, 255], i * 4); // red | blue, same luminance-ish
    }
    expect(run(px)).toHaveLength(1);
  });

  it("dilation fuses lines that are close together into one blob", () => {
    const px = scene([[20, 10, 22, 150], [28, 10, 30, 150]]);
    const apart = new EdgeField().update(px, W, H, { ...DEFAULT_EDGE, smooth: 1, dilate: 0 });
    const fused = new EdgeField().update(px, W, H, { ...DEFAULT_EDGE, smooth: 1, dilate: 2 });
    expect(apart).toHaveLength(2);
    expect(fused).toHaveLength(1);
  });
});

describe("BlobTracker", () => {
  it("keeps the id when the scene shifts a little (hand shake)", () => {
    const field = new EdgeField(), tracker = new BlobTracker();
    const a = tracker.update(field, run(scene([[30, 40, 60, 110]]), field));
    const b = tracker.update(field, run(scene([[32, 43, 62, 113]]), field));
    expect([...a.keys()]).toEqual([...b.keys()]);
  });

  it("gives a new id to a blob that appears elsewhere", () => {
    const field = new EdgeField(), tracker = new BlobTracker();
    const a = tracker.update(field, run(scene([[10, 10, 30, 40]]), field));
    const b = tracker.update(field, run(scene([[60, 110, 85, 150]]), field));
    expect([...b.keys()][0]).not.toBe([...a.keys()][0]);
  });

  it("writes the persistent id into the cell map", () => {
    const field = new EdgeField(), tracker = new BlobTracker();
    const m = tracker.update(field, run(scene([[30, 40, 60, 110]]), field));
    const id = [...m.keys()][0];
    expect(tracker.ids[40 * W + 30]).toBe(id);
    expect(tracker.ids[5 * W + 5]).toBe(0);
  });
});

describe("pitch", () => {
  const blob = (area: number) => ({ id: 1, label: 1, area, x0: 0, y0: 0, x1: 10, y1: 100, cx: 5, cy: 50, strength: 0.5 });
  it("rings bigger blobs lower", () => {
    const small = pitch(blob(40), { w: W, h: H }, 50, "swim");
    const big = pitch(blob(5000), { w: W, h: H }, 50, "swim");
    expect(big.midi).toBeLessThan(small.midi);
  });
  it("rings higher when touched near the top", () => {
    const top = pitch(blob(800), { w: W, h: H }, 2, "swim");
    const bottom = pitch(blob(800), { w: W, h: H }, 98, "swim");
    expect(top.midi).toBeGreaterThan(bottom.midi);
  });
});

describe("contact", () => {
  it("lands on the edge the creature touches and follows its direction", () => {
    const field = new EdgeField();
    run(scene([[30, 20, 70, 140]]), field); // grid = screen 1:1 below
    const left = contact(field, 27, 80, 5, W, H); // touching the left (vertical) side
    expect(left.found).toBe(true);
    expect(Math.abs(left.x - 30)).toBeLessThan(2.5);
    expect(Math.abs(left.dy)).toBeGreaterThan(0.95);
    const top = contact(field, 50, 18, 5, W, H); // touching the top (horizontal) side
    expect(Math.abs(top.dx)).toBeGreaterThan(0.95);
  });

  it("is a dot when there is no edge nearby", () => {
    const field = new EdgeField();
    run(scene([[30, 20, 70, 140]]), field);
    expect(contact(field, 50, 80, 5, W, H).found).toBe(false);
  });
});

describe("physics", () => {
  const world = () => {
    const field = new EdgeField(), tracker = new BlobTracker();
    tracker.update(field, run(scene([[10, 80, 90, 150]]), field)); // a ledge: top edge at y = 80
    return { field, ids: tracker.ids, W, H };
  };
  const ballAt = (x: number, y: number, r = 4) => {
    const school = new School();
    school.setMode("rain");
    school.step(1, W, H);
    const b = school.creatures.find((c) => c.mode === "rain")!;
    Object.assign(b, { x, y, vx: 0, vy: 0, r });
    return b;
  };

  it("a falling ball bounces off an edge instead of passing through, and bounces again", () => {
    const w = world(), b = ballAt(50, 20), bouncer = new Bouncer();
    let bounces = 0, lowest = 0, rising = false;
    for (let f = 0; f < 240; f++) {
      const hits = bouncer.step([b], w, 1 / 60);
      if (hits.some((h) => h.impact > 20)) bounces++;
      lowest = Math.max(lowest, b.y);
      if (b.vy < -10) rising = true;
    }
    expect(bounces).toBeGreaterThanOrEqual(2);
    expect(rising).toBe(true);
    expect(lowest).toBeLessThan(80); // never sank through the ledge
  });

  it("normals point out of the wall toward the ball", () => {
    const t = touch({ x: 50, y: 76, r: 4 }, world());
    expect(t).not.toBeNull();
    expect(t!.ny).toBeLessThan(-0.9);
  });

  it("ghosts through when the edge runs right through the ball", () => {
    const t = touch({ x: 10, y: 115, r: 4 }, world()); // centered on the ledge's left side
    expect(t).toBeNull();
  });

  it("balls knock each other apart", () => {
    const a = ballAt(40, 40), b = ballAt(47, 40);
    a.vx = 60;
    new Bouncer().step([a, b], null, 1 / 60);
    expect(b.vx).toBeGreaterThan(0);
    expect(b.x - a.x).toBeGreaterThanOrEqual(8 - 1e-6);
  });
});

describe("melody", () => {
  const em = PROGRESSION[0].pcs;
  it("snaps a hit to a tone of the current chord", () => {
    const m = pickNote(73, em, null); // C#5 is not in Em9
    expect(em).toContain(m % 12);
    expect(Math.abs(m - 73)).toBeLessThanOrEqual(2);
  });
  it("prefers a small step from the previous note over a big leap", () => {
    const free = pickNote(88, em, null);
    const sung = pickNote(88, em, 71);
    expect(sung).toBeLessThan(free);
    expect(em).toContain(sung % 12);
  });
});

describe("Palette", () => {
  const TAU = Math.PI * 2;
  const gap = (a: number, b: number) => {
    const d = Math.abs(a - b) % TAU;
    return Math.min(d, TAU - d);
  };
  // left half saturated red, right half saturated blue
  function twoTone() {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const red = i % W < W / 2;
      px.set(red ? [220, 30, 30, 255] : [30, 40, 220, 255], i * 4);
    }
    return px;
  }

  it("turns the scene's colours into their complements", () => {
    const p = new Palette();
    p.update(twoTone(), W, H);
    const red = hueOf([220 / 255, 30 / 255, 30 / 255]), blue = hueOf([30 / 255, 40 / 255, 220 / 255]);
    const hues = p.colors.map(hueOf);
    // some colour sits near red's complement (cyan-ish) and some near blue's (yellow-ish)
    expect(Math.min(...hues.map((h) => gap(h, red + Math.PI)))).toBeLessThan(0.6);
    expect(Math.min(...hues.map((h) => gap(h, blue + Math.PI)))).toBeLessThan(0.6);
  });

  it("keeps the five hues apart even in a one-colour scene, and in gamut", () => {
    const px = scene([], 40); // grey noise
    const p = new Palette();
    p.update(px, W, H);
    expect(p.colors).toHaveLength(5);
    const hues = p.colors.map(hueOf);
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) expect(gap(hues[i], hues[j])).toBeGreaterThan(0.6);
    for (const c of p.colors) for (const v of c) expect(v >= 0 && v <= 1).toBe(true);
  });

  it("deals all five colours before repeating", () => {
    const p = new Palette();
    const key = (c: number[]) => c.join();
    expect(new Set(Array.from({ length: 5 }, () => key(p.pick()))).size).toBe(5);
  });

  it("spreadHues pushes crowded hues apart", () => {
    const h = [1, 1.05, 1.1, 1.12, 1.2];
    spreadHues(h, 0.7);
    const s = [...h].sort((a, b) => a - b);
    for (let i = 0; i < s.length; i++) expect(gap(s[i], s[(i + 1) % s.length])).toBeGreaterThan(0.69);
  });
});

describe("snow", () => {
  it("falls straight down, sways a little, and keeps the screen full", () => {
    const school = new School("snow");
    school.step(0.016, 390, 800);
    expect(school.creatures.length).toBe(SNOW.count);
    const c = school.creatures[0];
    const y0 = c.y;
    let xMin = c.x, xMax = c.x;
    for (let i = 0; i < 120; i++) {
      school.step(1 / 60, 390, 800);
      xMin = Math.min(xMin, c.x);
      xMax = Math.max(xMax, c.x);
    }
    expect(c.y).toBeGreaterThan(y0 + 15); // two seconds of falling, never back up
    expect(xMax - xMin).toBeLessThan(60);
    for (let i = 0; i < 60 * 60; i++) school.step(1 / 60, 390, 800);
    expect(school.creatures.filter((f) => f.mode === "snow").length).toBe(SNOW.count);
  });

  it("leaves the snow for the city's first mode", () => {
    const school = new School("snow");
    school.step(0.016, 390, 800);
    school.setMode("swim");
    expect(school.creatures.every((c) => c.leaving)).toBe(true);
  });
});

describe("sleigh bells", () => {
  it("cuts slices that stay inside the recording, in order, without overlapping much", () => {
    for (const kind of ["shake", "hit"] as const) {
      for (const { at, gain } of SLICES[kind]) {
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at + SLICE).toBeLessThan(4.5);
        expect(gain).toBeGreaterThan(0);
      }
    }
    const all = [...SLICES.shake, ...SLICES.hit].map((s) => s.at).sort((x, y) => x - y);
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThan(SLICE - 0.01);
  });

  it("cycles through the slices of a kind", () => {
    expect(slice("hit", 0)).toBe(SLICES.hit[0]);
    expect(slice("hit", SLICES.hit.length)).toBe(SLICES.hit[0]);
    expect(slice("shake", -1)).toBe(SLICES.shake[SLICES.shake.length - 1]);
  });
});

describe("christmas melody", () => {
  it("snaps to the A7's C sharp, outside the city's key", () => {
    const a7 = XMAS_PROGRESSION[1];
    expect(pickNote(73, a7.pcs, null) % 12).toBe(1);
  });
});
