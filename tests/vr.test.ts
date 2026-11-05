import { describe, expect, test } from "vitest";
import { eyeRegion, guessLayout } from "../src/features/files/vrLayout";
import { handOf, VrControls, type Hand } from "../src/features/files/vrControls";

describe("VR layout from a file's name and frame", () => {
  test("the players' naming convention decides first", () => {
    expect(guessLayout("Scene_180_LR.mp4")).toEqual({ projection: "180", stereo: "sbs" });
    expect(guessLayout("Scene_360_TB.mp4")).toEqual({ projection: "360", stereo: "tb" });
    expect(guessLayout("Scene 180x180 3dh.mp4")).toEqual({ projection: "180", stereo: "sbs" });
    expect(guessLayout("Scene_360_MONO.mp4")).toEqual({ projection: "360", stereo: "mono" });
    expect(guessLayout("Clip_MKX200.mp4", 5760, 2880)).toEqual({ projection: "180", stereo: "sbs" });
  });

  test("a VR studio code means 180° side by side even before the video loads", () => {
    expect(guessLayout("kiwvr-454-1.mp4")).toEqual({ projection: "180", stereo: "sbs" });
    expect(guessLayout("EPORNER.COM - 14TyRJ5JoETzlymWqRQTj21CrkZpGqsVB Vrph0013 1440.mp4")).toEqual({ projection: "180", stereo: "sbs" });
    expect(guessLayout("Fifty Shades Of Victoria VR 1080.mp4")).toEqual({ projection: "180", stereo: "sbs" });
  });

  test("with no word for it, the frame's shape decides", () => {
    expect(guessLayout("clip.mp4", 5760, 2880)).toEqual({ projection: "180", stereo: "sbs" });
    expect(guessLayout("clip.mp4", 4096, 4096)).toEqual({ projection: "360", stereo: "tb" });
    expect(guessLayout("clip.mp4", 3840, 2160)).toEqual({ projection: "flat", stereo: "mono" });
    expect(guessLayout("day-with-your-agent_2026-10-14_23-40-54.mp4", 1920, 1080)).toEqual({ projection: "flat", stereo: "mono" });
  });

  test("a VR name on a wide frame is a 3D screen, not a sphere", () => {
    expect(guessLayout("Trailer VR.mp4", 3840, 1080)).toEqual({ projection: "flat", stereo: "sbs" });
  });

  test("a plain name with nothing loaded is a flat screen", () => {
    expect(guessLayout("Home video.mp4")).toEqual({ projection: "flat", stereo: "mono" });
  });

  test("each eye sees its half of the frame", () => {
    expect(eyeRegion("sbs", "left")).toEqual([0, 0, 0.5, 1]);
    expect(eyeRegion("sbs", "right")).toEqual([0.5, 0, 0.5, 1]);
    expect(eyeRegion("tb", "left")).toEqual([0, 0.5, 1, 0.5]);
    expect(eyeRegion("tb", "right")).toEqual([0, 0, 1, 0.5]);
    expect(eyeRegion("mono", "right")).toEqual([0, 0, 1, 1]);
  });
});

const still: Hand = { x: 0, y: 0, grip: false, a: false, b: false };

describe("Quest controllers in the VR view", () => {
  test("a flick of the right stick seeks 10 s once", () => {
    const c = new VrControls();
    expect(c.update({ right: { ...still, x: 0.9 } }, 0, 16).seek).toBe(10);
    expect(c.update({ right: { ...still, x: 0.9 } }, 100, 16).seek).toBe(0);
    expect(c.update({ right: still }, 200, 16).seek).toBe(0);
    expect(c.update({ right: { ...still, x: -0.9 } }, 300, 16).seek).toBe(-10);
  });

  test("holding the right stick keeps seeking, 30 s at a time after a second and a half", () => {
    const c = new VrControls();
    const held = { right: { ...still, x: 1 } };
    const seeks = [0, 450, 900, 1350, 1800].map((t) => c.update(held, t, 16).seek);
    expect(seeks).toEqual([10, 10, 10, 10, 30]);
  });

  test("the right stick's up and down tilts the picture, smoothly with time", () => {
    const c = new VrControls();
    expect(c.update({ right: { ...still, y: -1 } }, 0, 1000).tilt).toBe(45);
    expect(c.update({ right: { ...still, y: 0.5 } }, 0, 100).tilt).toBeCloseTo(-2.25, 6);
    expect(c.update({ right: { ...still, y: 0.1 } }, 0, 100).tilt).toBe(0);
  });

  test("the left stick turns in 30° snaps and grows or shrinks the screen", () => {
    const c = new VrControls();
    expect(c.update({ left: { ...still, x: 1 } }, 0, 16).turn).toBe(-30);
    expect(c.update({ left: { ...still, x: 1 } }, 100, 16).turn).toBe(0);
    expect(c.update({ left: { ...still, x: 1 } }, 700, 16).turn).toBe(-30);
    expect(c.update({ left: { ...still, y: -1 } }, 800, 500).grow).toBeCloseTo(0.3, 6);
  });

  test("A shows the controls and B leaves, once per press", () => {
    const c = new VrControls();
    expect(c.update({ right: { ...still, a: true } }, 0, 16).togglePanel).toBe(true);
    expect(c.update({ right: { ...still, a: true } }, 16, 16).togglePanel).toBe(false);
    expect(c.update({ left: { ...still, b: true } }, 32, 16).exit).toBe(true);
  });

  test("squeezing both grips recentres; one grip doesn't", () => {
    const c = new VrControls();
    expect(c.update({ left: { ...still, grip: true }, right: still }, 0, 16).recenter).toBe(false);
    expect(c.update({ left: { ...still, grip: true }, right: { ...still, grip: true } }, 16, 16).recenter).toBe(true);
    expect(c.update({ left: { ...still, grip: true }, right: { ...still, grip: true } }, 32, 16).recenter).toBe(false);
  });

  test("a WebXR gamepad reads as a hand", () => {
    const pressed = (on: boolean) => ({ pressed: on });
    expect(handOf({ axes: [0, 0, 0.5, -0.25], buttons: [pressed(true), pressed(true), pressed(false), pressed(false), pressed(true), pressed(false)] }))
      .toEqual({ x: 0.5, y: -0.25, grip: true, a: true, b: false });
  });
});
