"use client";

import { useEffect, useRef, useState } from "react";
import { BlobTracker } from "./blobs";
import { coverCrop } from "./camera";
import { ring, startChime } from "./chime";
import { MODES, School, drawCreature, type Mode } from "./creatures";
import { DEFAULT_EDGE, EdgeField, type EdgeParams } from "./edges";
import { Glows } from "./glow";
import { HitDetector } from "./hits";
import s from "./Stage.module.css";

const ANALYSIS_HZ = 30;
const LABEL: Record<Mode, string> = { swim: "Swim", rain: "Rain", float: "Float" };

type Props = { stream: MediaStream; debug: boolean };

export function Stage({ stream, debug }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const school = useRef(new School());
  const params = useRef<EdgeParams>({ ...DEFAULT_EDGE });
  const [mode, setMode] = useState<Mode>("swim");
  const [stats, setStats] = useState({ blobs: 0, fps: 0, ms: 0, hi: 0, rings: 0 });
  const tap = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const video = videoRef.current!, canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const small = document.createElement("canvas");
    const sctx = small.getContext("2d", { willReadFrequently: true })!;
    const debugCanvas = document.createElement("canvas");
    const field = new EdgeField(), tracker = new BlobTracker(), hits = new HitDetector(), glows = new Glows();

    video.srcObject = stream;
    void video.play().catch(() => {});

    let raf = 0, last = 0, lastAnalysis = -1, ready = false;
    let frames = 0, anaMs = 0, statsAt = 0, rings = 0;

    const loop = (tms: number) => {
      raf = requestAnimationFrame(loop);
      const now = tms / 1000;
      const dt = Math.min(0.05, last ? now - last : 0);
      last = now;

      const W = canvas.clientWidth, H = canvas.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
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
        ready = true;
        frames++;
        anaMs += performance.now() - t0;
      }

      school.current.step(dt, W, H);

      const gw = field.w, gh = field.h;
      if (ready) {
        const found = hits.check(school.current.creatures, { ids: tracker.ids, w: gw, h: gh, blobs: tracker.blobs }, W, H, now);
        for (const h of found) {
          ring(h.midi, h.velocity, h.voice);
          rings++;
          glows.add(h.blob, tracker.ids, field.edge, gw, now, h.creature);
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (ready && debug) drawDebug(ctx, debugCanvas, field, tracker, W, H);
      if (ready) glows.draw(ctx, now, W / gw, H / gh);
      for (const c of school.current.creatures) drawCreature(ctx, c);

      if (now - statsAt > 0.5) {
        const span = statsAt ? now - statsAt : 1;
        setStats({ blobs: tracker.blobs.size, fps: frames / span, ms: frames ? anaMs / frames : 0, hi: field.hi, rings });
        statsAt = now;
        frames = 0;
        anaMs = 0;
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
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
    const next = MODES[(MODES.indexOf(school.current.mode) + 1) % MODES.length];
    school.current.setMode(next);
    setMode(next);
  };

  return (
    <div className={s.stage} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
      <div className={`${s.view} grain grain--live`}>
        <video ref={videoRef} className={s.video} playsInline muted autoPlay />
        <canvas ref={canvasRef} className={s.canvas} />
      </div>

      <div className={`${s.top} label`}>
        <span>Ring the City</span>
        <span>{String(stats.blobs).padStart(3, "0")} edges</span>
      </div>

      <div className={s.bottom}>
        <div className={`${s.modes} label`}>
          {MODES.map((m) => (
            <span key={m} className={m === mode ? s.current : undefined}>
              {LABEL[m]}
            </span>
          ))}
        </div>
        <div className={`${s.hint} label`}>Tap to switch · 탭해서 바꾸기</div>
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

type Stats = { blobs: number; fps: number; ms: number; hi: number; rings: number };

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
      {slider("floor", 0.04, 0.5, 0.01)}
      {slider("keep", 0.02, 0.3, 0.01)}
      {slider("ratio", 0.2, 1, 0.05)}
      {slider("dilate", 0, 6, 1)}
      {slider("smooth", 0.1, 1, 0.05)}
      {slider("minArea", 1, 80, 1)}
    </div>
  );
}
