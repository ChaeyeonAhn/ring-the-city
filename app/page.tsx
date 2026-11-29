"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { keepAwake, openCamera, stopStream } from "./cam/camera";
import { preloadChime, startChime } from "./cam/chime";
import { Stage } from "./cam/Stage";
import s from "./page.module.css";

type Phase = "boot" | "desktop" | "gate" | "running";

export default function Page() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [resumed, setResumed] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        void keepAwake();
      })
      .catch((e: unknown) => {
        const name = e instanceof Error ? e.name : "";
        if (e instanceof Error && e.message === "insecure") setError("This page needs HTTPS to use the camera. · 카메라를 쓰려면 HTTPS가 필요해요.");
        else if (name === "NotAllowedError")
          setError("Camera access was blocked. Allow it in your browser settings and try again. · 카메라 권한이 막혀 있어요. 브라우저 설정에서 허용한 뒤 다시 시도해 주세요.");
        else setError("Couldn't open the camera. · 카메라를 열 수 없어요.");
      })
      .finally(() => setStarting(false));
  };

  if (phase === "running" && stream) return <Stage stream={stream} debug={debug} />;
  if (phase === "boot") return <main className={s.page} />;
  if (phase === "desktop") return <Desktop />;

  return (
    <main className={s.page}>
      <header className={`${s.header} label`}>Ring the City</header>
      <section className={s.center}>
        <h1 className={s.title}>Point your camera at the city.</h1>
        <p className={s.ko}>카메라로 거리를 비춰 보세요.</p>
        <p className={s.body}>
          Things drift across the screen. When one touches an edge — a bottle, a sign, a window frame — it rings.
        </p>
        <p className={s.ko}>화면 위를 지나가는 것들이 윤곽에 닿으면 소리가 나요.</p>
        <button className={s.primary} onClick={start} disabled={starting}>
          {resumed ? "Tap to resume · 다시 시작" : "Tap to start · 시작하기"}
        </button>
        {error && <p className={s.error}>{error}</p>}
      </section>
      <footer className={s.footer}>
        <span className="label">Sound on, silent mode off · 소리를 켜고 무음 모드를 꺼 주세요</span>
        <span className="label">Video stays on your phone. Nothing is uploaded · 영상은 폰 안에서만 처리돼요</span>
      </footer>
    </main>
  );
}

function Desktop() {
  const [qr, setQr] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = location.origin + location.pathname;
    setUrl(u);
    void QRCode.toDataURL(u, { margin: 0, width: 480, color: { dark: "#111111ff", light: "#ffffffff" } }).then(setQr);
  }, []);
  return (
    <main className={s.page}>
      <header className={`${s.header} label`}>Ring the City</header>
      <section className={s.center}>
        <h1 className={s.title}>Open this on your phone.</h1>
        <p className={s.ko}>폰으로 열어 주세요.</p>
        <p className={s.body}>It uses the back camera, out on the street.</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {qr && <img className={s.qr} src={qr} alt={`QR code for ${url}`} />}
        <span className="label">{url.replace(/^https?:\/\//, "")}</span>
        <a className={s.link} href="?desktop">
          Try with this computer’s camera →
        </a>
      </section>
    </main>
  );
}
