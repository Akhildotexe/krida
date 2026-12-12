// Only the packaged widget sees the provider URL. Never echo a URL, exception
// or native error payload back to the page, including on a failed open.
async function originalFile(token, streamId, signal) {
  const response = await fetch("https://marvelous-hare-564.convex.cloud/api/action", {
    method: "POST", signal, redirect: "error", cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "desktop:fileLink", format: "json", args: { token, streamId } }),
  });
  if (!response.ok) throw new Error("File unavailable");
  const body = await response.json();
  if (body.status !== "success" || typeof body.value !== "string") throw new Error("Missing file");
  const url = new URL(body.value);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/(^|\.)(tb-cdn\.io|torbox\.app)$/.test(url.hostname)) throw new Error("Unexpected host");
  return body.value;
}

function trackInfo(track) {
  try { return JSON.parse(track?.extra_info || "{}") || {}; } catch { return {}; }
}

function connectAVPlay(port, player) {
  const surface = document.querySelector("object");
  let current;

  function close() {
    if (!current) return;
    current.abort();
    const opened = current.opened;
    current = null;
    if (opened) {
      try { player.stop(); } catch { /* Already idle. */ }
      try { player.close(); } catch { /* Already closed. */ }
    }
    surface.hidden = true;
    document.documentElement.classList.remove("playing");
  }

  function open({ id, token, streamId, audio, languages, codecs }) {
    close();
    const request = new AbortController();
    const active = () => current === request;
    const send = (type, data) => {
      if (active()) port.postMessage({ type, id, ...data });
    };
    const fail = () => {
      if (!active()) return;
      send("failed");
      close();
    };
    let ready = false, playing = false, wanted = false, seeking = false;
    let target = null, selected = null;
    let retries = 0, retryTimer;
    request.signal.addEventListener("abort", () => clearTimeout(retryTimer));
    function waitForTracks() {
      // Some TVs report an empty or partial list just after play. Re-enter
      // through apply so a retry can never touch AVPlay mid-seek or paused.
      if (++retries > 4) return fail();
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        apply();
      }, 250);
    }
    function selectAudio() {
      if (selected === audio || retryTimer !== undefined) return;
      // With prepareAsync Samsung only allows total track enumeration after play.
      let tracks;
      try { tracks = player.getTotalTrackInfo(); } catch { return waitForTracks(); }
      if (!tracks.some(t => t.type === "VIDEO")) return waitForTracks();
      const language = languages[audio];
      const available = tracks.filter(t => t.type === "AUDIO");
      const matches = available.filter(t => language && trackInfo(t).language === language);
      const track = matches.length === 1 ? matches[0] : available[audio];
      // A filtered track list can shift every index. Don't silently play a different dub.
      if (!track || (matches.length !== 1 && available.length !== languages.length && languages.length)) return waitForTracks();
      if (/truehd|dts|mlp/i.test(trackInfo(track).fourCC || codecs[audio] || "")) return fail();
      const now = player.getCurrentStreamInfo().find(t => t.type === "AUDIO");
      if (now?.index !== track.index) player.setSelectTrack("AUDIO", track.index);
      selected = audio;
      retries = 0;
    }

    // seekTo excludes other AVPlay calls until its callback. Keep only the
    // newest seek and transport intent while a long-distance seek is in flight.
    function apply() {
      if (!active() || !ready || seeking) return;
      try {
        if (target !== null) {
          const at = target;
          target = null;
          seeking = true;
          player.seekTo(at, () => {
            if (!active()) return;
            seeking = false;
            if (target === null) send("seeked", { ms: at });
            apply();
          }, fail);
          return;
        }
        if (wanted !== playing) {
          if (wanted && document.hidden) return;
          if (wanted) player.play();
          else player.pause();
          playing = wanted;
        }
        if (playing) selectAudio();
      } catch { fail(); }
    }

    request.control = data => {
      if (data.type === "seek" && Number.isFinite(data.ms)) target = Math.max(0, Math.round(data.ms));
      if (data.type === "audio" && Number.isInteger(data.audio)) audio = data.audio;
      if (data.type === "play") wanted = true;
      if (data.type === "pause") wanted = false;
      apply();
    };
    request.id = id;
    current = request;
    originalFile(token, streamId, request.signal).then(url => {
      if (!active()) return;
      surface.hidden = false;
      document.documentElement.classList.add("playing");
      player.open(url);
      request.opened = true;
      player.setDisplayRect(0, 0, 1920, 1080);
      player.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX");
      // Krida renders the selected external captions over the film.
      try { player.setSilentSubtitle(true); } catch { /* No built-in text track. */ }
      player.setListener({
        onerror: fail,
        onbufferingstart: () => { if (ready && !seeking) send("waiting"); },
        onbufferingcomplete: () => { if (ready && !seeking) send("buffered"); },
        oncurrentplaytime: ms => { if (ready && !seeking && playing) send("time", { ms }); },
        onstreamcompleted: () => {
          if (!active()) return;
          playing = wanted = false;
          send("ended");
        },
      });
      player.prepareAsync(() => {
        if (!active()) return;
        try {
          const video = player.getCurrentStreamInfo().find(t => t.type === "VIDEO");
          const duration = player.getDuration();
          if (!(duration > 0)) return fail();
          const info = trackInfo(video);
          ready = true;
          send("ready", { duration, width: Number(info.Width) || 0, height: Number(info.Height) || 0 });
          apply();
        } catch { fail(); }
      }, fail);
    }).catch(fail);
  }

  port.onmessage = ({ data }) => {
    if (!data || !Number.isInteger(data.id)) return;
    if (data.type === "open") open(data);
    else if (current?.id === data.id) {
      if (data.type === "close") close();
      else current.control(data);
    }
  };
  const hide = () => { if (document.hidden && current) current.control({ type: "pause" }); };
  document.addEventListener("visibilitychange", hide);
  return () => {
    document.removeEventListener("visibilitychange", hide);
    close();
    port.close();
  };
}
