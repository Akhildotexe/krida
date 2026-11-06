// What the Quest's controllers do in My files' VR view, read once a frame from WebXR's gamepads ("xr-standard" mapping:
// axes 2 and 3 are the thumbstick; buttons 0 trigger, 1 grip, 3 thumbstick press, 4 A or X, 5 B or Y). Either hand
// does everything, so one hand is enough. Kept free of three.js so it can be tested with plain numbers.
//
//   Stick ←→           seek 10 s back or forward; held, it keeps going, 30 s at a time after a second and a half
//   Stick ↑↓           zoom in or out
//   Grip + stick       move the picture: ←→ turns it, ↑↓ tilts it
//   A or X             play or pause
//   Stick click        recentre the picture where you're looking
//   B or Y             leave VR
// The trigger (or a pinch) shows and hides the controls, or presses what its ray points at; the scene handles it as
// WebXR's select.

export type Hand = { x: number; y: number; grip: boolean; a: boolean; b: boolean; stick: boolean };
export type Hands = { left?: Hand; right?: Hand };

export type Actions = {
  /** Seconds to seek by, 0 for none. */
  seek: number;
  /** Degrees to turn the picture by this frame. */
  turn: number;
  /** Degrees to tilt the picture by this frame. */
  tilt: number;
  /** How much to zoom in (positive) or out this frame, as a fraction. */
  zoom: number;
  playPause: boolean;
  exit: boolean;
  recenter: boolean;
};

const DEAD = 0.2;
const FLICK = 0.65;
const REPEAT_MS = 450;
const FAST_AFTER_MS = 1500;
const TURN_PER_S = 70;
const TILT_PER_S = 45;
const ZOOM_PER_S = 0.6;

const none = (): Actions => ({ seek: 0, turn: 0, tilt: 0, zoom: 0, playPause: false, exit: false, recenter: false });

/** The stick that's moved further, with its hand's grip: one hand is enough, and either will do. */
function leading(hands: Hands): Hand | undefined {
  const { left, right } = hands;
  if (!left || !right) return left ?? right;
  return Math.hypot(left.x, left.y) > Math.hypot(right.x, right.y) ? left : right;
}

export class VrControls {
  private seekHeld: { dir: number; since: number; last: number } | null = null;
  private was = { a: false, b: false, stick: false };

  /** The actions for this frame; `now` and `dt` are in milliseconds. */
  update(hands: Hands, now: number, dt: number): Actions {
    const out = none();
    const hand = leading(hands);
    const s = dt / 1000;

    if (hand?.grip) {
      // Holding the grip, the stick moves the picture instead.
      this.seekHeld = null;
      if (Math.abs(hand.x) > DEAD) out.turn = -hand.x * TURN_PER_S * s;
      if (Math.abs(hand.y) > DEAD) out.tilt = -hand.y * TILT_PER_S * s;
    } else if (hand) {
      // Seek: a flick is one step; held, a step every REPEAT_MS, bigger once held a while.
      const dir = Math.abs(hand.x) >= FLICK && Math.abs(hand.x) > Math.abs(hand.y) ? Math.sign(hand.x) : 0;
      if (!dir) this.seekHeld = null;
      else if (!this.seekHeld || this.seekHeld.dir !== dir) {
        this.seekHeld = { dir, since: now, last: now };
        out.seek = 10 * dir;
      } else if (now - this.seekHeld.last >= REPEAT_MS) {
        this.seekHeld.last = now;
        out.seek = (now - this.seekHeld.since >= FAST_AFTER_MS ? 30 : 10) * dir;
      }
      // Zoom follows ↑↓ while held, when the stick isn't mostly a seek.
      if (Math.abs(hand.y) > DEAD && Math.abs(hand.y) > Math.abs(hand.x)) out.zoom = -hand.y * ZOOM_PER_S * s;
    }

    // Buttons act on the press, not while held, from either hand.
    const a = !!(hands.left?.a || hands.right?.a);
    const b = !!(hands.left?.b || hands.right?.b);
    const stick = !!(hands.left?.stick || hands.right?.stick);
    out.playPause = a && !this.was.a;
    out.exit = b && !this.was.b;
    out.recenter = stick && !this.was.stick;
    this.was = { a, b, stick };
    return out;
  }
}

/** Reads one WebXR gamepad into a Hand. */
export function handOf(gamepad: { axes: readonly number[]; buttons: readonly { pressed: boolean }[] }): Hand {
  return {
    x: gamepad.axes[2] ?? 0,
    y: gamepad.axes[3] ?? 0,
    grip: !!gamepad.buttons[1]?.pressed,
    stick: !!gamepad.buttons[3]?.pressed,
    a: !!gamepad.buttons[4]?.pressed,
    b: !!gamepad.buttons[5]?.pressed,
  };
}
