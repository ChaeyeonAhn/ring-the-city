"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { keepAwake, openCamera, stopStream } from "./cam/camera";
import { preloadChime, startChime } from "./cam/chime";
import { Stage } from "./cam/Stage";
import s from "./page.module.css";

type Phase = "boot" | "desktop" | "gate" | "running";
type Lang = "en" | "ko";

const T = {
  en: {
    title: "ring the city",
    lang: "Language",
    allow: "Allow camera",
    volume: "Turn volume up",
    resume: "Resume",
    insecure: "The camera needs a secure (HTTPS) page.",
    denied: "Camera access is blocked. Allow it in your browser settings and try again.",
    failed: "Couldn't open the camera.",
    phone: "Open this on your phone",
    here: "Use this computer's camera",
  },
  ko: {
    title: "도시의 소리",
    lang: "언어 선택",
    allow: "카메라 허용",
    volume: "볼륨 키우기",
    resume: "다시 시작",
    insecure: "카메라는 HTTPS 페이지에서만 열 수 있어요.",
    denied: "카메라 권한이 막혀 있어요. 브라우저 설정에서 허용한 뒤 다시 시도해 주세요.",
    failed: "카메라를 열 수 없어요.",
    phone: "폰으로 열어 주세요",
    here: "이 컴퓨터 카메라로 보기",
  },
} as const;

const LANG_KEY = "ring-the-city:lang";

export default function Page() {
  const [phase, setPhase] = useState<Phase>("boot");
  const [lang, setLang] = useState<Lang>("en");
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
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(LANG_KEY);
    } catch {}
    setLang(saved === "ko" || saved === "en" ? saved : navigator.language.startsWith("ko") ? "ko" : "en");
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

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = T[lang].title;
  }, [lang]);

  const pickLang = (l: Lang) => {
    setLang(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {}
  };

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
        if (e instanceof Error && e.message === "insecure") setError("insecure");
        else if (e instanceof Error && e.name === "NotAllowedError") setError("denied");
        else setError("failed");
      })
      .finally(() => setStarting(false));
  };

  if (phase === "running" && stream) return <Stage stream={stream} debug={debug} lang={lang} />;
  if (phase === "boot") return <main className={s.page} />;

  const t = T[lang];
  const langPicker = (
    <span className={s.box} role="group" aria-label="Language">
      {(["ko", "en"] as const).map((l, i) => (
        <span key={l} className={s.langItem}>
          {i > 0 && <span aria-hidden>/</span>}
          <button className={l === lang ? s.on : undefined} onClick={() => pickLang(l)} aria-pressed={l === lang}>
            {l === "en" ? "ENG" : "한"}
          </button>
        </span>
      ))}
    </span>
  );
  return (
    <main className={s.page}>
      <section className={s.center}>
        <div className={s.column}>
          <h1 className={s.title}>{t.title}</h1>
          {phase === "gate" ? (
            <>
              <ol className={s.steps}>
                <Step n={1} label={t.lang}>{langPicker}</Step>
                <Step n={2} label={t.volume} />
                <Step n={3}>
                  <button className={s.go} onClick={start} disabled={starting}>
                    {resumed ? t.resume : t.allow}
                  </button>
                </Step>
              </ol>
              {error && <p className={s.error}>{t[error]}</p>}
            </>
          ) : (
            <>
              <ol className={s.steps}>
                <Step n={1} label={t.lang}>{langPicker}</Step>
              </ol>
              <Desktop phone={t.phone} here={t.here} />
            </>
          )}
        </div>
      </section>
    </main>
  );
}

// 1. ---------- label [control]
function Step({ n, label, children }: { n: number; label?: string; children?: React.ReactNode }) {
  return (
    <li className={s.step}>
      <span className={s.num}>{n}.</span>
      <span className={s.leader} aria-hidden />
      {label && <span>{label}</span>}
      {children}
    </li>
  );
}

function Desktop({ phone, here }: { phone: string; here: string }) {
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
      <span className="label">{phone}</span>
      <a className={s.here} href="?desktop">
        {here} →
      </a>
    </div>
  );
}
