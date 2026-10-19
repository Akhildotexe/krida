/**
 * Krida's Android app (android/) opens this site in a WebView and hands the page what a browser can't reach: the
 * screen's own brightness, the phone's volume, its haptic motor, holding the phone sideways, keeping the screen on,
 * and the small picture-in-picture window. `android` is null everywhere else. Levels are 0 to 1 both ways.
 */
export type Haptic = "tick" | "detent" | "press" | "confirm" | "reject";

type Bridge = {
  haptic(kind: Haptic): void;
  getBrightness(): number;
  setBrightness(level: number): void;
  resetBrightness(): void;
  getVolume(): number;
  /** Answers the level it landed on: the phone's volume has steps. */
  setVolume(level: number): number;
  setPlayer(on: boolean): void;
  setPlaying(playing: boolean): void;
  setVideoSize(width: number, height: number): void;
  setOrientation(kind: "landscape" | "any"): void;
  canPictureInPicture(): boolean;
  enterPictureInPicture(): void;
};

export const android: Bridge | null = (window as { KridaAndroid?: Bridge }).KridaAndroid ?? null;

/** What the phone tells the page: a volume key's new level, the small window opening or closing, its play button. */
export type AndroidEvent =
  | { type: "volume"; value: number }
  | { type: "pip"; on: boolean }
  | { type: "media"; action: "toggle" | "pause" };

export function onAndroid(listener: (event: AndroidEvent) => void) {
  const handle = (e: Event) => listener((e as CustomEvent<AndroidEvent>).detail);
  window.addEventListener("krida-android", handle);
  return () => window.removeEventListener("krida-android", handle);
}

/**
 * The phone's back button or gesture asks the page first (`window.kridaBack`): it closes the sheet on top, or leaves
 * full screen, as Escape does. False lets the app go back a page. Chrome does this itself; a WebView leaves it to
 * the app.
 */
export function startAndroidBack() {
  if (android) (window as { kridaBack?: () => boolean }).kridaBack = back;
}

function back() {
  const sheet = [...document.querySelectorAll("dialog[open]")].pop();
  if (sheet instanceof HTMLDialogElement) {
    // As Escape would: the sheet's own cancel handler animates it shut; one without a handler just closes.
    if (sheet.dispatchEvent(new Event("cancel", { cancelable: true }))) sheet.close();
    return true;
  }
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
    return true;
  }
  return false;
}
