// The widget owns the Tizen APIs. The hosted page can request only these fixed actions.
const site = "https://krida-tv.vercel.app";
const frame = document.querySelector("iframe");
const loading = document.querySelector("main");
const retry = document.querySelector("button");
const keys = ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaRewind", "MediaFastForward", "Caption"];
if (window.tizen) {
  const input = tizen.tvinputdevice;
  for (const key of keys) {
    try {
      if (input.getKey(key)) input.registerKey(key);
    } catch {
      // An unsupported key shouldn't prevent startup.
    }
  }
}

let disconnect;
function exit() {
  disconnect?.();
  if (window.tizen) tizen.application.getCurrentApplication().exit();
}

window.addEventListener("message", (event) => {
  if (event.origin !== site || event.source !== frame.contentWindow) return;
  if (event.data === "krida:ready") {
    disconnect?.();
    if (window.webapis?.avplay) {
      const channel = new MessageChannel();
      disconnect = connectAVPlay(channel.port1, webapis.avplay);
      frame.contentWindow.postMessage("krida:avplay", site, [channel.port2]);
    }
    clearTimeout(timeout);
    loading.hidden = true;
    frame.focus();
  }
  if (event.data === "krida:exit") exit();
});
window.addEventListener("pagehide", () => disconnect?.());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && loading.hidden) frame.focus();
});
document.addEventListener("keydown", (event) => {
  if (event.keyCode === 10009 && !loading.hidden) exit();
});
retry.onclick = () => location.reload();
const timeout = setTimeout(() => {
  loading.querySelector("p").textContent = "Couldn’t open Krida. Check the TV’s connection.";
  retry.hidden = false;
  retry.focus();
}, 20000);
frame.src = site + "/tv";
