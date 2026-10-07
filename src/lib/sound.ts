/**
 * Two quiet cues, synthesized so there are no files to load. They only ever confirm something the
 * screen already shows: an invite arriving, and someone joining your room.
 */
let ctx: AudioContext | null = null;
let enabled = true;

export function setSoundsEnabled(value: boolean) {
  enabled = value;
}

function audio() {
  if (!enabled) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function note(ac: AudioContext, frequency: number, start: number, gain: number, type: OscillatorType) {
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.value = frequency;
  amp.gain.setValueAtTime(0, start);
  amp.gain.linearRampToValueAtTime(gain, start + 0.004);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
  osc.connect(amp).connect(ac.destination);
  osc.start(start);
  osc.stop(start + 0.3);
}

/** Invite arrived: a soft rising fourth. */
export function playInvite() {
  const ac = audio();
  if (!ac || ac.state !== "running") return;
  const t = ac.currentTime + 0.01;
  note(ac, 659.25, t, 0.06, "sine");
  note(ac, 659.25, t, 0.025, "triangle");
  note(ac, 880, t + 0.07, 0.05, "sine");
  note(ac, 880, t + 0.07, 0.02, "triangle");
}

/** Someone joined: a short C-E-G arpeggio. */
export function playJoin() {
  const ac = audio();
  if (!ac || ac.state !== "running") return;
  const t = ac.currentTime + 0.01;
  [523.25, 659.25, 783.99].forEach((f, i) => note(ac, f, t + i * 0.06, 0.045, "sine"));
}

/** Browsers keep audio locked until the first gesture; unlock it then so later cues can play. */
export function unlockAudioOnFirstGesture() {
  const unlock = () => {
    audio();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}
