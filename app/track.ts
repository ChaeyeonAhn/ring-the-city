// Exhibition tracking (PostHog), shared schema with notlinkedin:
//   $pageview, heartbeat (every 30s while visible), screen_time {screen, seconds, ...counters}
// plus this project's events: camera_result, first_chime, mode_switch.
// No cookies or storage (persistence: memory), no autocapture or replay; one page load = one visitor.

import posthog from "posthog-js";
import { ScreenTimer, trackMode, type TrackMode } from "./track-core";

const HEARTBEAT_MS = 30_000;

let mode: TrackMode = "off";
let timer: ScreenTimer | null = null;

export function initTracking() {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  mode = key ? trackMode(location.host, location.search, Date.now()) : "off";
  if (!key || mode === "off") return;

  posthog.init(key, {
    api_host: "/ingest", // proxied in next.config.ts so content blockers don't drop it
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    persistence: "memory",
    person_profiles: "identified_only",
    autocapture: false,
    capture_pageview: true,
    capture_pageleave: false,
    disable_session_recording: true,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    rageclick: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
  });
  posthog.register({ project: "ring-the-city", ...(mode === "test" ? { test: true } : {}) });

  const visible = document.visibilityState === "visible";
  timer = new ScreenTimer(
    (props, hiding) => posthog.capture("screen_time", props, hiding ? { transport: "sendBeacon" } : undefined),
    () => performance.now(),
    visible,
  );
  // registered before React mounts, so a hidden page is flushed before the app reacts to it
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") timer?.hide();
    else timer?.show();
  });
  window.addEventListener("pagehide", () => timer?.hide());
  setInterval(() => {
    if (document.visibilityState === "visible") posthog.capture("heartbeat");
  }, HEARTBEAT_MS);
}

export function track(event: string, props?: Record<string, string | number | boolean>) {
  if (mode !== "off") posthog.capture(event, props);
}

export function screen(name: string) {
  timer?.set(name);
}

export function count(key: string, n = 1) {
  timer?.add(key, n);
}
