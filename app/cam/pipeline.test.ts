import { describe, expect, it } from "vitest";
import { BlobTracker } from "./blobs";
import { DEFAULT_EDGE, EdgeField } from "./edges";
import { pitch } from "./hits";
import { contact } from "./spark";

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
