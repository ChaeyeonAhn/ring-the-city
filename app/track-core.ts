// Pure parts of the exhibition tracking (no posthog import, so vitest can run them).

/** collection stops at the end of the exhibition: 2027-01-06 00:00 KST */
export const TRACK_END = Date.parse("2027-01-06T00:00:00+09:00");
export const PROD_HOST = "ring-the-city.vercel.app";

export type TrackMode = "off" | "live" | "test";

/** live on the production host; `?track` forces it anywhere (marked as a test), `?debug` marks prod visits as tests */
export function trackMode(host: string, search: string, now: number): TrackMode {
  if (now >= TRACK_END) return "off";
  const q = new URLSearchParams(search);
  if (q.has("track")) return "test";
  if (host !== PROD_HOST) return "off";
  return q.has("debug") ? "test" : "live";
}

export type ScreenTime = { screen: string; seconds: number } & Record<string, string | number>;

/**
 * Time spent on each screen, counting only while the page is visible.
 * A segment is emitted when the screen changes or the page is hidden (lock screen, app switch);
 * a hidden page keeps its screen and resumes counting when it comes back.
 */
export class ScreenTimer {
  private name: string | null = null;
  private since: number | null = null; // start of the current visible stretch
  private acc = 0; // ms on the current screen not yet emitted
  private extra: Record<string, number> = {};

  constructor(
    private readonly emit: (props: ScreenTime, hiding: boolean) => void,
    private readonly now: () => number,
    private visible = true,
  ) {}

  get current() {
    return this.name;
  }

  set(name: string) {
    if (name === this.name) return;
    this.flush(false);
    this.name = name;
    this.since = this.visible ? this.now() : null;
  }

  /** add to a counter that rides along on the current screen's next segment */
  add(key: string, n = 1) {
    if (this.name) this.extra[key] = (this.extra[key] ?? 0) + n;
  }

  hide() {
    if (!this.visible) return;
    this.flush(true);
    this.visible = false;
    this.since = null;
  }

  show() {
    if (this.visible) return;
    this.visible = true;
    if (this.name) this.since = this.now();
  }

  private flush(hiding: boolean) {
    if (!this.name) return;
    if (this.since !== null) {
      const t = this.now();
      this.acc += t - this.since;
      this.since = t;
    }
    const extra = this.extra;
    if (this.acc >= 500 || Object.keys(extra).length) {
      this.emit({ screen: this.name, seconds: Math.round(this.acc / 100) / 10, ...extra }, hiding);
    }
    this.acc = 0;
    this.extra = {};
  }
}
