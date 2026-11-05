// What the Quest's controllers do in My files' VR view, read once a frame from WebXR's gamepads ("xr-standard" mapping:
// axes 2 and 3 are the thumbstick; buttons 0 trigger, 1 grip, 4 A or X, 5 B or Y). Kept free of three.js so it can be
// tested with plain numbers.
//
//   Right stick ←→  seek 10 s back or forward; held, it keeps going, 30 s at a time after a second and a half
//   Right stick ↑↓  tilt the picture up or down
//   Left stick ←→   turn the picture 30° (VR) or move the screen sideways (flat)
//   Left stick ↑↓   make the screen bigger or smaller (flat), or bring the picture closer or further (VR)
//   A or X          show or hide the controls
//   B or Y          leave VR
//   Both grips      recentre the picture where you're looking
// The trigger (or a pinch) plays and pauses, or presses what the ray points at; the scene handles it as WebXR's select.

export type Hand = { x: number; y: number; grip: boolean; a: boolean; b: boolean };
export type Hands = { left?: Hand; right?: Hand };

export type Actions = {
  /** Seconds to seek by, 0 for none. */
  seek: number;
  /** Degrees to turn the picture by: a snap turn on the left stick. */
  turn: number;
  /** Degrees per this frame to tilt the picture by. */
  tilt: number;
  /** How much to grow (positive) or shrink the screen this frame, as a fraction. */
  grow: number;
  togglePanel: boolean;
  exit: boolean;
  recenter: boolean;
};

const DEAD = 0.2;
const FLICK = 0.65;
const REPEAT_MS = 450;
const FAST_AFTER_MS = 1500;
const TILT_PER_S = 45;
const GROW_PER_S = 0.6;
const TURN = 30;

const none = (): Actions => ({ seek: 0, turn: 0, tilt: 0, grow: 0, togglePanel: false, exit: false, recenter: false });

export class VrControls {
  private seekHeld: { dir: number; since: number; last: number } | null = null;
  private turnHeld: { dir: number; last: number } | null = null;
  private was: { a: boolean; b: boolean; grips: boolean } = { a: false, b: false, grips: false };

  /** The actions for this frame; `now` and `dt` are in milliseconds. */
  update(hands: Hands, now: number, dt: number): Actions {
    const out = none();
    const { left, right } = hands;

    // Seek: a flick is one step; held, a step every REPEAT_MS, bigger once held a while.
    const sx = right && Math.abs(right.x) >= FLICK ? Math.sign(right.x) : 0;
    if (!sx) this.seekHeld = null;
    else if (!this.seekHeld || this.seekHeld.dir !== sx) {
      this.seekHeld = { dir: sx, since: now, last: now };
      out.seek = 10 * sx;
    } else if (now - this.seekHeld.last >= REPEAT_MS) {
      this.seekHeld.last = now;
      out.seek = (now - this.seekHeld.since >= FAST_AFTER_MS ? 30 : 10) * sx;
    }

    // Tilt follows the right stick's ↑↓ while held (only when it isn't mostly a seek).
    if (right && Math.abs(right.y) > DEAD && Math.abs(right.y) > Math.abs(right.x)) out.tilt = -right.y * TILT_PER_S * (dt / 1000);

    // Turn snaps, like the Quest's own comfort turning; held, it repeats.
    const tx = left && Math.abs(left.x) >= FLICK ? Math.sign(left.x) : 0;
    if (!tx) this.turnHeld = null;
    else if (!this.turnHeld || this.turnHeld.dir !== tx || now - this.turnHeld.last >= REPEAT_MS * 1.5) {
      this.turnHeld = { dir: tx, last: now };
      out.turn = -TURN * tx;
    }

    if (left && Math.abs(left.y) > DEAD && Math.abs(left.y) > Math.abs(left.x)) out.grow = -left.y * GROW_PER_S * (dt / 1000);

    // Buttons act on the press, not while held.
    const a = !!(left?.a || right?.a);
    const b = !!(left?.b || right?.b);
    const grips = !!(left?.grip && right?.grip);
    out.togglePanel = a && !this.was.a;
    out.exit = b && !this.was.b;
    out.recenter = grips && !this.was.grips;
    this.was = { a, b, grips };
    return out;
  }
}

/** Reads one WebXR gamepad into a Hand. */
export function handOf(gamepad: { axes: readonly number[]; buttons: readonly { pressed: boolean }[] }): Hand {
  return {
    x: gamepad.axes[2] ?? 0,
    y: gamepad.axes[3] ?? 0,
    grip: !!gamepad.buttons[1]?.pressed,
    a: !!gamepad.buttons[4]?.pressed,
    b: !!gamepad.buttons[5]?.pressed,
  };
}
