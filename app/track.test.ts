import { describe, expect, it } from "vitest";
import { PROD_HOST, ScreenTimer, TRACK_END, trackMode, type ScreenTime } from "./track-core";

function setup(visible = true) {
  let t = 0;
  const out: { props: ScreenTime; hiding: boolean }[] = [];
  const timer = new ScreenTimer((props, hiding) => out.push({ props, hiding }), () => t, visible);
  return { timer, out, tick: (ms: number) => (t += ms) };
}

describe("ScreenTimer", () => {
  it("emits the time spent on a screen when it changes", () => {
    const { timer, out, tick } = setup();
    timer.set("landing");
    tick(4200);
    timer.set("camera:swim");
    expect(out).toEqual([{ props: { screen: "landing", seconds: 4.2 }, hiding: false }]);
  });

  it("does not count hidden time, and resumes the same screen", () => {
    const { timer, out, tick } = setup();
    timer.set("camera:swim");
    tick(10_000);
    timer.hide();
    tick(600_000); // phone locked for 10 minutes
    timer.show();
    tick(5000);
    timer.set("camera:rain");
    expect(out.map((o) => [o.props.screen, o.props.seconds, o.hiding])).toEqual([
      ["camera:swim", 10, true],
      ["camera:swim", 5, false],
    ]);
  });

  it("a screen set while hidden starts counting only when visible", () => {
    // ring-the-city: hiding flips the app back to the landing gate while the page is hidden
    const { timer, out, tick } = setup();
    timer.set("camera:float");
    tick(3000);
    timer.hide();
    timer.set("landing");
    tick(60_000);
    timer.show();
    tick(2000);
    timer.hide();
    expect(out.map((o) => [o.props.screen, o.props.seconds])).toEqual([
      ["camera:float", 3],
      ["landing", 2],
    ]);
  });

  it("carries counters on the segment and resets them", () => {
    const { timer, out, tick } = setup();
    timer.set("camera:rain");
    timer.add("chimes", 3);
    tick(1000);
    timer.add("chimes");
    timer.hide();
    timer.show();
    tick(1000);
    timer.set("camera:float");
    expect(out.map((o) => o.props)).toEqual([
      { screen: "camera:rain", seconds: 1, chimes: 4 },
      { screen: "camera:rain", seconds: 1 },
    ]);
  });

  it("skips empty blips and repeated names", () => {
    const { timer, out, tick } = setup();
    timer.set("landing");
    timer.set("landing");
    tick(100);
    timer.set("desktop_qr");
    expect(out).toEqual([]);
  });

  it("starting hidden waits for the page to show", () => {
    const { timer, out, tick } = setup(false);
    timer.set("landing");
    tick(9000);
    timer.show();
    tick(1500);
    timer.hide();
    expect(out[0].props).toEqual({ screen: "landing", seconds: 1.5 });
  });
});

describe("trackMode", () => {
  const now = Date.parse("2026-12-10T12:00:00+09:00");
  it("is live only on the production host", () => {
    expect(trackMode(PROD_HOST, "", now)).toBe("live");
    expect(trackMode("localhost:3000", "", now)).toBe("off");
    expect(trackMode("ring-the-city-abc123-cheney-ahn.vercel.app", "", now)).toBe("off");
  });
  it("?track forces a test visit, ?debug on prod is a test", () => {
    expect(trackMode("localhost:3000", "?track", now)).toBe("test");
    expect(trackMode(PROD_HOST, "?debug", now)).toBe("test");
  });
  it("stops at 2027-01-06 00:00 KST", () => {
    expect(trackMode(PROD_HOST, "", Date.parse("2027-01-05T23:59:59+09:00"))).toBe("live");
    expect(trackMode(PROD_HOST, "", TRACK_END)).toBe("off");
    expect(trackMode(PROD_HOST, "?track", TRACK_END)).toBe("off");
  });
});
