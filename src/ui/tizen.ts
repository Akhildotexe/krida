// The Samsung widget always starts at /tv. The router changes the path as we browse.
export const samsung = typeof location !== "undefined" && location.pathname === "/tv";

export function launchYouTube() {
  if (window.parent === window) {
    window.location.assign("https://www.youtube.com/tv");
    return;
  }
  // The local widget has an opaque origin. Only fixed, public actions cross this boundary.
  window.parent.postMessage("krida:youtube", "*");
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
    const video = document.querySelector("video");
    if (!video) return;
    const key = mediaKey(event.keyCode, video.paused);
    if (key) {
      event.preventDefault();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  });
  if (parent !== window) parent.postMessage("krida:ready", "*");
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
