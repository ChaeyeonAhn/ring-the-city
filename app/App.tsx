"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { keepAwake, openCamera, stopStream } from "./cam/camera";
import { preloadChime, startChime } from "./cam/chime";
import { Stage } from "./cam/Stage";
import s from "./page.module.css";
import { screen, track } from "./track";

type Phase = "boot" | "desktop" | "gate" | "running";
const T = {
  allow: "카메라 허용",
  volume: "볼륨 키우기",
  resume: "다시 시작",
  insecure: "카메라는 HTTPS 페이지에서만 열 수 있어요.",
  denied: "카메라 권한이 막혀 있어요. 브라우저 설정에서 허용한 뒤 다시 시도해 주세요.",
  failed: "카메라를 열 수 없어요.",
  phone: "모바일로 열어주세요.",
} as const;

// The whole app, on two addresses: "/" (the city: fish, balls, bubbles) and "/christmas" (an
// easter egg: snow and a Christmas groove). Tapping the snow returns to the city in place — the
// address becomes "/" without reloading, so the camera and the sound carry on.
export function App({ xmas: startXmas = false }: { xmas?: boolean }) {
  const [xmas, setXmas] = useState(startXmas);
  const [phase, setPhase] = useState<Phase>("boot");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [resumed, setResumed] = useState(false);
  const [error, setError] = useState<"insecure" | "denied" | "failed" | null>(null);
  const [debug, setDebug] = useState(false);
  const [starting, setStarting] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    void preloadChime();
    const q = new URLSearchParams(location.search);
    setDebug(q.has("debug"));
    const mobile = matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0;
    setPhase(mobile || q.has("desktop") ? "gate" : "desktop");
  }, []);

  // leaving the page (lock screen, app switch) releases the camera; coming back asks for one tap,
  // which also wakes the audio context the OS suspended
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "hidden" || !streamRef.current) return;
      stopStream(streamRef.current);
      streamRef.current = null;
      setStream(null);
      setResumed(true);
      setPhase("gate");
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // the camera screen is named by Stage (it knows the mode)
  useEffect(() => {
    if (phase === "gate") screen(xmas ? "landing:xmas" : "landing");
    else if (phase === "desktop") screen("desktop_qr");
  }, [phase, xmas]);

  const start = () => {
    setError(null);
    setStarting(true);
    // both must begin inside this tap (iOS)
    void startChime().catch(() => {});
    openCamera()
      .then((st) => {
        streamRef.current = st;
        setStream(st);
        setPhase("running");
        track("camera_result", { result: "granted", resumed });
        void keepAwake();
      })
      .catch((e: unknown) => {
        const why =
          e instanceof Error && e.message === "insecure" ? "insecure"
          : e instanceof Error && e.name === "NotAllowedError" ? "denied"
          : "failed";
        setError(why);
        track("camera_result", { result: why, resumed });
      })
      .finally(() => setStarting(false));
  };

  const leaveXmas = () => {
    setXmas(false);
    window.history.replaceState(null, "", "/" + location.search);
  };

  if (phase === "running" && stream) return <Stage stream={stream} debug={debug} xmas={xmas} onLeaveXmas={leaveXmas} />;
  if (phase === "boot") return <main className={s.page} />;

  return (
    <main className={s.page}>
      <section className={s.center}>
        <div className={s.column}>
          <h1 className={phase === "desktop" ? `${s.title} ${s.quiet}` : s.title}>도시의 소리</h1>
          {phase === "gate" ? (
            <>
              <ol className={s.steps}>
                <Step n={1} label={T.volume} />
                <Step n={2}>
                  <button className={s.go} onClick={start} disabled={starting}>
                    {resumed ? T.resume : T.allow}
                  </button>
                </Step>
              </ol>
              {error && <p className={s.error}>{T[error]}</p>}
            </>
          ) : (
            <Desktop phone={T.phone} />
          )}
        </div>
      </section>
    </main>
  );
}

// 1 ---------- label [control]
function Step({ n, label, children }: { n: number; label?: string; children?: React.ReactNode }) {
  return (
    <li className={s.step}>
      <span className={s.num}>{n}</span>
      <span className={s.leader} aria-hidden />
      {label && <span>{label}</span>}
      {children}
    </li>
  );
}

function Desktop({ phone }: { phone: string }) {
  const [qr, setQr] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = location.origin + location.pathname;
    setUrl(u);
    void QRCode.toDataURL(u, { margin: 2, width: 480, color: { dark: "#0a0a0aff", light: "#ffffffff" } }).then(setQr);
  }, []);
  return (
    <div className={s.desktop}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img className={s.qr} src={qr} alt={`QR code for ${url}`} />}
      <p className={s.phone}>{phone}</p>
    </div>
  );
}
