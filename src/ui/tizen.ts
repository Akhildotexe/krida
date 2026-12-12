// The Samsung widget always starts at /tv. The router changes the path as we browse.
export const samsung = typeof location !== "undefined" && location.pathname === "/tv";

let playerPort: MessagePort | null = null;
export const samsungPlayer = () => playerPort;
type Clock = Pick<HTMLVideoElement, "paused" | "duration" | "currentTime">;
let nativeClock: Clock | null = null;
export function setSamsungClock(clock: Clock | null) {
  nativeClock = clock;
}
export const tvClock = () => nativeClock ?? document.querySelector("video");

// The iframe changes routes as people browse. A plain reload on "/" would lose TV mode.
// Check only while idle at Home or the picker. Recheck after the network round trip too.
export function startSamsungUpdates(built: string, interval: number) {
  const idle = 60_000;
  const controller = new AbortController();
  let lastInput = Date.now();
  let lastCheck = 0;
  const active = () => { lastInput = Date.now(); };
  const safe = () => !controller.signal.aborted && navigator.onLine && document.visibilityState === "visible"
    && Date.now() - lastInput >= idle
    && (location.pathname === "/" || document.querySelector("[data-tv-picker]"))
    && !document.querySelector("dialog[open], [role=dialog], input:focus, textarea:focus, [data-player]");
  const check = async () => {
    if (!safe() || Date.now() - lastCheck < interval) return;
    lastCheck = Date.now();
    try {
      const response = await fetch("/version.json", { cache: "no-store", signal: controller.signal });
      if (!response.ok) return;
      const { commit } = await response.json();
      if (!safe() || typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || commit === built) return;
      // Stale CDN or offline shell responses must never cause a reload loop.
      const key = "krida.tv.update";
      if (sessionStorage.getItem(key) === commit) return;
      sessionStorage.setItem(key, commit);
      location.replace("/tv");
    } catch {
      // A failed check leaves this session untouched.
    }
  };
  const events = ["keydown", "pointerdown", "input", "focusin", "visibilitychange"];
  for (const event of events) document.addEventListener(event, active, true);
  const timer = setInterval(check, idle);
  return () => {
    controller.abort();
    clearInterval(timer);
    for (const event of events) document.removeEventListener(event, active, true);
  };
}

export function isTvPlayKey(event: Pick<KeyboardEvent, "key" | "keyCode">) {
  return event.keyCode === 415 || event.keyCode === 10252 || event.key === "MediaPlay" || event.key === "MediaPlayPause";
}

export function startSamsung() {
  window.addEventListener("keydown", (event) => {
    if (event.keyCode === 10009 || event.key === "GoBack" || event.key === "Escape") {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (!event.repeat) window.dispatchEvent(new Event("krida-back"));
      return;
    }
    if (!document.documentElement.hasAttribute("data-player")) return;
    const video = tvClock();
    if (!video) return;
    const key = mediaKey(event.keyCode, video.paused);
    if (key) {
      event.preventDefault();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  });
  if (parent !== window) {
    // The installed shell is a local file. A website embedding /tv must
    // never receive the session token, even if it offers a matching port.
    window.addEventListener("message", event => {
      if (event.source !== parent || parent !== top || event.data !== "krida:avplay") return;
      // Chromium serializes local message origins as "null", like sandboxed
      // pages. Its ancestor list still distinguishes the file scheme.
      if (event.origin !== "file://" && !(event.origin === "null" && location.ancestorOrigins?.[0] === "file://")) return;
      if (event.ports.length === 1 && !playerPort) playerPort = event.ports[0];
    });
    parent.postMessage("krida:ready", "*");
  }
}

function mediaKey(code: number, paused: boolean) {
  switch (code) {
    case 415: return paused ? "k" : null;
    case 19: return paused ? null : "k";
    case 10252: return "k";
    case 412: return "j";
    case 417: return "l";
    case 10221: return "c";
  }
}
