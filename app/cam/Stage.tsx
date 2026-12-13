"use client";

import { useEffect, useRef, useState } from "react";
import { BlobTracker } from "./blobs";
import { coverCrop } from "./camera";
import { chimeReady, startChime } from "./chime";
import { MODES, School, drawCreature } from "./creatures";
import { DEFAULT_EDGE, EdgeField, type EdgeParams } from "./edges";
import { HitDetector, pitch } from "./hits";
import { Palette, css, type RGB } from "./palette";
import { musicRunning, playNote, setMusicStyle, startMusic, stopMusic } from "./music";
import { Bouncer } from "./physics";
import { CreatureRenderer } from "./render";
import { Sparks, contact } from "./spark";
import s from "./Stage.module.css";
import { count, screen, track } from "../track";

const ANALYSIS_HZ = 30;

// xmas: the Christmas page — starts on snow and the Christmas groove. Snow is also the last stop of
// the tap cycle (swim → rain → float → snow); leaving it switches back to the city groove, and
// onLeaveXmas lets the page drop the /christmas address.
type Props = { stream: MediaStream; debug: boolean; xmas?: boolean; onLeaveXmas?: () => void };

export function Stage({ stream, debug, xmas = false, onLeaveXmas }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<HTMLCanvasElement>(null);
  const school = useRef(new School(xmas ? "snow" : "swim"));
  const params = useRef<EdgeParams>({ ...DEFAULT_EDGE });
  const [stats, setStats] = useState<Stats>({ blobs: 0, fps: 0, ms: 0, hi: 0, rings: 0, src: [], out: [] });
  const tap = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const video = videoRef.current!, canvas = canvasRef.current!, glCanvas = glRef.current!;
    const ctx = canvas.getContext("2d")!;
    const gl = CreatureRenderer.create(glCanvas); // null → plain 2D creatures
    const small = document.createElement("canvas");
    const sctx = small.getContext("2d", { willReadFrequently: true })!;
    const debugCanvas = document.createElement("canvas");
    const field = new EdgeField(), tracker = new BlobTracker(), hits = new HitDetector(), sparks = new Sparks();
    const bouncer = new Bouncer();
    const palette = new Palette();
    school.current.paint = () => palette.pick();
    const ballRing = new Map<number, number>(); // ball id → last ring time

    setMusicStyle(school.current.mode === "snow" ? "xmas" : "city"); // before the beat starts
    video.srcObject = stream;
    void video.play().catch(() => {});

    screen(`camera:${school.current.mode}`);
    const openedAt = performance.now();
    let chimed = false;
    const rang = () => {
      count("chimes");
      if (chimed) return;
      chimed = true;
      track("first_chime", { seconds: Math.round((performance.now() - openedAt) / 100) / 10 });
    };

    let raf = 0, last = 0, lastAnalysis = -1, ready = false;
    let frames = 0, anaMs = 0, statsAt = 0, rings = 0, paletteAt = -1;

    const loop = (tms: number) => {
      raf = requestAnimationFrame(loop);
      const now = tms / 1000;
      const dt = Math.min(0.05, last ? now - last : 0);
      last = now;

      const W = canvas.clientWidth, H = canvas.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const cv of [canvas, glCanvas]) {
        if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
          cv.width = Math.round(W * dpr);
          cv.height = Math.round(H * dpr);
        }
      }

      if (video.readyState >= 2 && video.videoWidth > 0 && now - lastAnalysis >= 1 / ANALYSIS_HZ - 0.002) {
        lastAnalysis = now;
        const t0 = performance.now();
        const c = coverCrop(video.videoWidth, video.videoHeight, W, H);
        if (small.width !== c.gw || small.height !== c.gh) {
          small.width = c.gw;
          small.height = c.gh;
          field.reset();
          tracker.reset();
        }
        sctx.drawImage(video, c.sx, c.sy, c.sw, c.sh, 0, 0, c.gw, c.gh);
        const px = sctx.getImageData(0, 0, c.gw, c.gh).data;
        tracker.update(field, field.update(px, c.gw, c.gh, params.current));
        if (now - paletteAt > 0.25) {
          paletteAt = now;
          palette.update(px, c.gw, c.gh);
        }
        gl?.setEnv(small);
        ready = true;
        frames++;
        anaMs += performance.now() - t0;
      }

      if (chimeReady() && !musicRunning()) startMusic(); // the beat comes in once audio is unlocked
      school.current.step(dt, W, H);
      const creatures = school.current.creatures;

      const gw = field.w, gh = field.h;
      const grid = { ids: tracker.ids, w: gw, h: gh, blobs: tracker.blobs };
      const balls = creatures.filter((c) => c.mode === "rain");
      const bounces = bouncer.step(balls, ready ? { field, ids: tracker.ids, W, H } : null, dt);
      for (const b of bounces) {
        const blob = tracker.blobs.get(b.blobId);
        const unit = Math.min(W, H) / 390;
        if (!blob || b.impact < 90 * unit || now - (ballRing.get(b.ball.id) ?? -1) < 0.08) continue;
        ballRing.set(b.ball.id, now);
        const p = pitch(blob, grid, (b.y / H) * gh, "rain");
        const wait = playNote(p.midi, Math.min(1, b.impact / (650 * unit)) * (0.4 + 0.6 * p.velocity), "marimba", "16n");
        if (wait === null) continue;
        rings++;
        rang();
        sparks.add(b.x, b.y, b.ball.r, blob.strength, now + wait, b.ball.color); // glows when its note sounds
      }
      if (ballRing.size > 64) for (const [id, t] of ballRing) if (now - t > 2) ballRing.delete(id);

      if (ready) {
        const found = hits.check(creatures, grid, W, H, now);
        for (const h of found) {
          const wait = playNote(h.midi, h.velocity, h.voice, "8n", h.creature.mode === "snow" ? 2 : undefined);
          if (wait === null) continue;
          rings++;
          rang();
          const c = h.creature;
          const at = contact(field, c.x, c.y, c.r, W, H);
          sparks.add(at.x, at.y, c.r, h.blob.strength, now + wait, c.color);
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (ready && debug) drawDebug(ctx, debugCanvas, field, tracker, W, H);
      sparks.draw(ctx, now);
      if (gl) gl.draw(creatures, W, H, now);
      else for (const c of creatures) drawCreature(ctx, c);

      if (debug && now - statsAt > 0.5) {
        const span = statsAt ? now - statsAt : 1;
        setStats({
          blobs: tracker.blobs.size, fps: frames / span, ms: frames ? anaMs / frames : 0, hi: field.hi, rings,
          src: palette.source, out: palette.colors,
        });
        statsAt = now;
        frames = 0;
        anaMs = 0;
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      stopMusic();
      video.srcObject = null;
    };
  }, [stream, debug]);

  const onPointerDown = (e: React.PointerEvent) => {
    void startChime().catch(() => {}); // resumes audio if the OS suspended it
    tap.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const t = tap.current;
    tap.current = null;
    if (!t || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12) return;
    const from = school.current.mode;
    const next = MODES[(MODES.indexOf(from) + 1) % MODES.length];
    school.current.setMode(next);
    if (next === "snow") setMusicStyle("xmas");
    if (from === "snow") {
      setMusicStyle("city");
      onLeaveXmas?.();
    }
    track("mode_switch", { from, to: next });
    screen(`camera:${next}`);
  };

  return (
    <div className={s.stage} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
      <div className={s.view}>
        <video ref={videoRef} className={s.video} playsInline muted autoPlay />
        <canvas ref={canvasRef} className={s.canvas} />
        <canvas ref={glRef} className={s.canvas} />
      </div>

      <div className={s.bottom}>
        <span className={`${s.hint} label`}>탭해서 바꾸기</span>
      </div>

      {debug && (
        <DebugPanel
          params={params}
          stats={stats}
        />
      )}
    </div>
  );
}

function drawDebug(
  ctx: CanvasRenderingContext2D,
  buf: HTMLCanvasElement,
  field: EdgeField,
  tracker: BlobTracker,
  W: number,
  H: number,
) {
  const { w, h } = field;
  if (buf.width !== w || buf.height !== h) {
    buf.width = w;
    buf.height = h;
  }
  const bctx = buf.getContext("2d")!;
  const img = bctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
    img.data[o + 3] = field.edge[i] ? 200 : tracker.ids[i] ? 50 : 0;
  }
  bctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(buf, 0, 0, W, H);
  const cw = W / w, ch = H / h;
  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.font = "10px ui-monospace, monospace";
  for (const b of tracker.blobs.values()) {
    ctx.strokeRect(b.x0 * cw, b.y0 * ch, (b.x1 - b.x0 + 1) * cw, (b.y1 - b.y0 + 1) * ch);
    ctx.fillText(String(b.id), b.x0 * cw + 2, b.y0 * ch + 10);
  }
  ctx.restore();
}

type Stats = { blobs: number; fps: number; ms: number; hi: number; rings: number; src: RGB[]; out: RGB[] };

const Swatches = ({ colors }: { colors: RGB[] }) => (
  <div style={{ display: "flex", gap: 4 }}>
    {colors.map((c, i) => (
      <span key={i} style={{ width: 16, height: 16, background: css(c), outline: "1px solid rgba(255,255,255,0.4)" }} />
    ))}
  </div>
);

function DebugPanel({ params, stats }: { params: React.RefObject<EdgeParams>; stats: Stats }) {
  const [, force] = useState(0);
  const p = params.current;
  const slider = (key: keyof EdgeParams, min: number, max: number, step: number) => (
    <label className={s.row} key={key}>
      <span>{key}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={p[key]}
        onChange={(e) => {
          params.current = { ...params.current, [key]: Number(e.target.value) };
          force((n) => n + 1);
        }}
      />
      <span>{p[key]}</span>
    </label>
  );
  return (
    <div className={`${s.debug} label`} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <div>
        {stats.fps.toFixed(0)} hz · {stats.ms.toFixed(1)} ms · hi {stats.hi.toFixed(2)} · {stats.rings} rings
      </div>
      <Swatches colors={stats.src} />
      <Swatches colors={stats.out} />
      {slider("floor", 0.04, 0.5, 0.01)}
      {slider("keep", 0.02, 0.3, 0.01)}
      {slider("ratio", 0.2, 1, 0.05)}
      {slider("dilate", 0, 6, 1)}
      {slider("smooth", 0.1, 1, 0.05)}
      {slider("minArea", 1, 80, 1)}
    </div>
  );
}
