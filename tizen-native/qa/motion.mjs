// Plays the walk that `qa -- --motion` saved, in a browser, under the TV's rules for moving things: once as the
// 0.3.2 moved and once as this one does, side by side. Writes .artifacts/native/motion.html, one file
// with its pictures inside. The page mirrors Program.cs and Motion.cs by hand: change those and change this.
// It shows pace, curves and what crosses what. It does not show Samsung's renderer, its frame rate or its type.
// With --check it checks vertical overlap in a browser and writes horizontal speeds to motion.md.
import { readFile, writeFile } from "node:fs/promises";

const root = ".artifacts/native";
const takes = JSON.parse(await readFile(root + "/motion.json", "utf8"));
const types = { ffd8: "jpeg", "8950": "png", "5249": "webp", "4749": "gif" };
const images = [], seen = new Map();
async function picture(path) {
  if (!seen.has(path)) {
    const bytes = await readFile(path);
    seen.set(path, images.length);
    images.push(`data:image/${types[bytes.subarray(0, 2).toString("hex")] ?? "png"};base64,` + bytes.toString("base64"));
  }
  return seen.get(path);
}
for (const take of takes) for (const s of take.scene) {
  if (s.Kind === "asset") s.Value = await picture("tizen-native/res/" + s.Value.slice(4) + ".png");
  else if (["poster","logo","backdrop","frame"].includes(s.Kind)) s.Value = await picture(s.Value);
}

// Everything below this line runs in the page.
function page(takes, images) {
  const PICTURES = ["poster","logo","asset","backdrop","frame"];
  const Place = 1, Extent = 2, Fade = 4;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // A bezier from (0,0) to (1,1): progress and its rate at a moment.
  function bezier(x1, y1, x2, y2, moment) {
    if (moment <= 0) return [0, y1/x1];
    if (moment >= 1) return [1, 0];
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) {
      const m = (low+high)/2;
      if (3*m*(1-m)*(1-m)*x1 + 3*m*m*(1-m)*x2 + m*m*m < moment) low = m; else high = m;
    }
    const s = (low+high)/2;
    return [3*s*(1-s)*(1-s)*y1 + 3*s*s*(1-s)*y2 + s*s*s,
      (3*y1*(1-s)*(1-3*s) + 3*y2*s*(2-3*s) + 3*s*s) / (3*x1*(1-s)*(1-3*s) + 3*x2*s*(2-3*s) + 3*s*s)];
  }
  // Motion.cs
  const Motion = { Travel: 320, Step: 200, Dissolve: 150, Leave: 120, Lead: .22,
    tail: speed => clamp(.3*speed, .06, .8),
    at: (speed, moment) => bezier(.22, speed*.22, clamp(.3*speed, .06, .8), 1, moment),
    bound: speed => clamp(speed, -1, 5) };
  const snappy = moment => bezier(.23, 1, .32, 1, moment)[0];
  const outSine = moment => Math.sin(clamp(moment, 0, 1)*Math.PI/2);
  const inSine = moment => 1 - Math.cos(clamp(moment, 0, 1)*Math.PI/2);

  class Tv {
    constructor(host, fresh) {
      this.host = host; this.fresh = fresh;
      this.reset();
    }
    reset() {
      this.host.textContent = "";
      this.views = new Map(); this.riding = new Map(); this.waves = new Set(); this.loose = new Map();
      this.flights = new Map(); this.ghosts = []; this.stage = null; this.turn = 0; this.order = "";
      this.lastKey = -1000; this.keyBefore = -2000;
    }
    value(a, now) { return a.from + (a.to-a.from)*a.ease(clamp((now-a.start)/a.span, 0, 1)); }
    still(v) { return { from: v, to: v, start: 0, span: 1, ease: () => 1 }; }
    cut(key, now) {
      const wave = this.riding.get(key);
      if (!wave) return;
      this.waves.delete(wave);
      for (const [rider, what] of wave.riders) {
        this.riding.delete(rider); this.loose.set(rider, what);
        const view = this.views.get(rider);
        for (const p in view.a) view.a[p] = this.still(this.value(view.a[p], now));
      }
    }
    remove(key, now, dissolve) {
      this.cut(key, now);
      this.loose.delete(key); this.flights.delete(key);
      const view = this.views.get(key);
      this.views.delete(key);
      if (!dissolve) { view.el.remove(); return; }
      view.a.alpha = { from: this.value(view.a.alpha, now), to: 0, start: now, span: Motion.Leave, ease: inSine };
      view.ends = now + Motion.Leave;
      this.ghosts.push(view);
    }
    make(s) {
      const image = PICTURES.includes(s.Kind);
      const el = document.createElement(image ? "img" : "div");
      if (image) el.decoding = "sync";
      return el;
    }
    dress(el, s, old) {
      el.dataset.kind = s.Kind;
      el.dataset.key = s.Key ?? "";
      if (s.Key?.startsWith("card:") && s.Key.endsWith(":slot")) el.dataset.card = "true";
      const image = PICTURES.includes(s.Kind), multi = s.Size > 0 && s.H > s.Size*2, para = s.Kind === "para";
      Object.assign(el.style, { fontSize: s.Size+"px", lineHeight: para ? "1.36" : multi ? "1.24" : s.H+"px", borderRadius: s.Radius+"px",
        color: s.Ink ? "#0a0a0b" : "white", fontWeight: s.Bold ? "bold" : "normal",
        objectFit: s.Kind === "logo" ? "contain" : s.Kind === "asset" || s.Kind === "frame" ? "fill" : "cover",
        objectPosition: s.Kind === "logo" ? "left bottom" : "", textAlign: s.Kind === "center" || s.Kind === "right" ? s.Kind : "left",
        whiteSpace: multi ? "normal" : "nowrap", display: multi ? "-webkit-box" : "block",
        webkitLineClamp: multi ? Math.round(s.H/s.Size/(para ? 1.5 : 1.25)) : "", webkitBoxOrient: multi ? "vertical" : "" });
      if (s.Kind === "box") el.style.background = s.Value === "white" ? "white" : "#0a0a0b";
      else if (image) { if (!old || old.Value !== s.Value) el.src = images[s.Value]; }
      else if (!old || old.Value !== s.Value) el.textContent = s.Value;
    }
    redraw(take, now) {
      const scene = take.scene, fresh = this.fresh;
      const slide = fresh ? take.slide : null;
      if (take.key) { this.keyBefore = this.lastKey; this.lastKey = now; }
      const turned = fresh && this.stage !== null && take.stage !== this.stage;
      if (take.stage !== this.stage) { this.stage = take.stage; this.turn++; }
      const keys = [], keep = new Set();
      scene.forEach((s, i) => {
        let key = s.Kind + ":" + (s.Key ?? (fresh ? "#" + this.turn + ":" + i : i));
        if (keep.has(key)) key += ":" + i;
        keep.add(key); keys.push(key);
      });
      for (const wave of [...this.waves]) if (now >= wave.start + wave.span) {
        for (const rider of wave.riders.keys()) { this.riding.delete(rider); this.flights.delete(rider); }
        this.waves.delete(wave);
      }
      this.ghosts = this.ghosts.filter(g => now < g.ends || (g.el.remove(), false));
      for (const key of [...this.views.keys()]) if (!keep.has(key)) {
        const layer = this.views.get(key).layer;
        this.remove(key, now, fresh && (turned && !slide?.Tab || layer.Key?.startsWith("note")) && layer.Alpha > 0);
      }
      const quick = this.lastKey - this.keyBefore < 140 && now - this.lastKey < 260;
      let wave = null;
      const ride = (key, view, s, what, fromX, fromY) => {
        what |= this.loose.get(key) ?? 0;
        this.loose.delete(key);
        if (!what) return;
        wave ??= { start: now, span: fresh ? Motion.Travel : quick ? 120 : 190, riders: new Map() };
        wave.riders.set(key, what); this.riding.set(key, wave);
        const to = { x: s.X, y: s.Y, w: s.W, h: s.H, scale: s.Scale };
        const move = (p, span, ease) => view.a[p] = { from: this.value(view.a[p], now), to: to[p], start: now, span, ease };
        let span = wave.span, ease = snappy, fade = [wave.span, snappy];
        if (fresh) {
          let speed = 0;
          const was = this.flights.get(key);
          if (was) {
            const [progress, rate] = Motion.at(was.speed, (now-was.began)/was.span);
            if (what & Place) {
              fromX = was.fromX + (was.toX-was.fromX)*progress; fromY = was.fromY + (was.toY-was.fromY)*progress;
              const dx = s.X-fromX, dy = s.Y-fromY, far = dx*dx + dy*dy;
              speed = far < 1 ? 0 : Motion.bound(((was.toX-was.fromX)*dx + (was.toY-was.fromY)*dy)*rate/far);
            } else speed = progress > .999 ? 0 : Motion.bound(rate/(1-progress));
          }
          speed = Math.round(speed*8)/8;
          span = s.Mark ? Motion.Step : Motion.Travel;
          this.flights.set(key, { began: now, span, speed, fromX, fromY, toX: s.X, toY: s.Y });
          ease = moment => Motion.at(speed, moment)[0];
          fade = [Motion.Dissolve, outSine];
        }
        if (what & Place) { move("x", span, ease); move("y", span, ease); }
        if (what & Extent) { move("w", span, ease); move("h", span, ease); move("scale", span, ease); }
        if (what & Fade) view.a.alpha = { from: this.value(view.a.alpha, now), to: s.Alpha, start: now, span: fade[0], ease: fade[1] };
      };
      scene.forEach((s, i) => {
        let key = keys[i], before = this.views.get(key);
        // As on the TV: a picture of another size or shape gets a view of its own.
        if (before?.made && (before.layer.Value !== s.Value && (before.made.w !== s.W || before.made.h !== s.H) ||
            Math.abs(s.W*before.made.h - s.H*before.made.w) > .02*s.H*before.made.w)) { this.remove(key, now, false); before = null; }
        const text = !PICTURES.includes(s.Kind) && s.Kind !== "box";
        const fields = ["Kind","Value","X","Y","W","H","Size","Alpha","Radius","Bold","Ink","Scale"];
        const still = slide && i >= slide.StillStart && i < slide.StillEnd;
        const moving = slide && !still && i >= slide.Start && i < slide.End;
        const snap = moving || still || (slide?.Span && (s.Key === "navpill" || s.Key === "librail"));
        if (before && !moving && fields.every(p => before.layer[p] === s[p])) return;
        if (!before || snap) {
          const view = before ?? { el: this.make(s), a: {}, made: ["poster","backdrop","logo"].includes(s.Kind) ? { w: s.W, h: s.H } : null };
          if (snap) {
            this.cut(key, now);
            this.loose.delete(key); this.flights.delete(key);
          }
          const glide = !snap && s.Key != null;
          const enter = moving && s.Alpha > 0;
          const startY = enter ? s.Y + slide.Y :
            fresh && glide && s.Key.startsWith("note") ? s.Y + (s.Y < 540 ? -12 : 12) : s.Y;
          // As on the TV: what arrives softly fades in, and in the still part the old picture fades over the new.
          const travels = enter && (slide.X !== 0 || slide.Y !== 0), was = before ? before.layer.Alpha : 0;
          const leaving = still && slide.Soft && before && s.Alpha < was;
          const arriving = slide?.Soft && (still ? s.Alpha > was && s.Kind !== "backdrop" : enter && !travels);
          const alpha = leaving ? this.value(view.a.alpha, now) : arriving ? (still ? was : 0) : glide ? 0 : s.Alpha;
          for (const [p, v] of Object.entries({ x: s.X, y: startY, w: s.W, h: s.H, scale: s.Scale, alpha })) view.a[p] = this.still(v);
          this.dress(view.el, s, view.layer);
          view.layer = s;
          this.views.set(key, view);
          if (travels || arriving || leaving) {
            wave ??= { start: now, span: Motion.Travel, riders: new Map() };
            wave.riders.set(key, (travels ? Place : 0) | (arriving || leaving ? Fade : 0)); this.riding.set(key, wave);
            if (travels) {
              view.a.x = { from: s.X + slide.X, to: s.X, start: now, span: slide.Span, ease: snappy };
              view.a.y = { from: startY, to: s.Y, start: now, span: slide.Span, ease: snappy };
            }
            if (arriving || leaving) view.a.alpha = { from: alpha, to: s.Alpha, start: now, span: Motion.Dissolve, ease: outSine };
          }
          if (glide && s.Alpha > 0) ride(key, view, s, startY === s.Y ? Fade : Fade | Place, s.X, startY);
          return;
        }
        const old = before.layer;
        before.layer = s;
        const moved = old.X !== s.X || old.Y !== s.Y, sized = old.W !== s.W || old.H !== s.H || old.Scale !== s.Scale, faded = old.Alpha !== s.Alpha;
        if (s.Key != null && (moved || sized || faded)) {
          this.cut(key, now);
          if (sized && text) { before.a.w = this.still(s.W); before.a.h = this.still(s.H); }
          ride(key, before, s, (moved ? Place : 0) | (sized && !(text && old.Scale === s.Scale) ? Extent : 0) | (faded ? Fade : 0), old.X, old.Y);
        } else for (const [p, v] of Object.entries({ x: s.X, y: s.Y, w: s.W, h: s.H, scale: s.Scale, alpha: s.Alpha })) before.a[p] = this.still(v);
        this.dress(before.el, s, old);
      });
      for (const key of [...this.loose.keys()]) { const view = this.views.get(key); ride(key, view, view.layer, 0, view.layer.X, view.layer.Y); }
      if (wave) this.waves.add(wave);
      const order = keys.join("|");
      if (order !== this.order) {
        this.order = order;
        for (const key of keys) this.host.append(this.views.get(key).el);
        for (const ghost of this.ghosts) this.host.append(ghost.el);
      }
    }
    paint(now) {
      const put = view => {
        const v = p => this.value(view.a[p], now), scale = v("scale");
        Object.assign(view.el.style, { transform: `translate(${v("x")}px,${v("y")}px)` + (scale === 1 ? "" : ` scale(${scale})`),
          width: v("w")+"px", height: v("h")+"px", opacity: v("alpha") });
      };
      this.ghosts = this.ghosts.filter(g => now < g.ends || (g.el.remove(), false));
      this.views.forEach(put);
      this.ghosts.forEach(put);
    }
    // Each visible poster has a backing slot that moves even on a cold artwork cache.
    cards(now) {
      const out = {};
      for (const view of this.views.values())
        // Only the active shelf. Counting the stationary shelf below masks all movement.
        if (view.layer.Key?.startsWith("card:") && view.layer.Key.endsWith(":slot") && view.layer.Y === 196 &&
            view.layer.X >= 978 && view.layer.X < 1920) out[view.layer.Key] = this.value(view.a.x, now);
      return out;
    }
  }

  const tvs = [new Tv(document.querySelector("#before .tv"), false), new Tv(document.querySelector("#after .tv"), true)];
  const end = takes[takes.length-1].at + 1200;
  let clock = 0, next = 0, playing = false, rate = 1, last = 0;
  const bar = document.querySelector("#bar"), press = document.querySelector("#press"), go = document.querySelector("#go");
  bar.max = end;
  function advance(to) {
    if (to < clock) { clock = 0; next = 0; tvs.forEach(tv => tv.reset()); }
    for (; next < takes.length && takes[next].at <= to; next++) tvs.forEach(tv => tv.redraw(takes[next], takes[next].at));
    clock = to;
    tvs.forEach(tv => tv.paint(to));
    bar.value = to;
    const keyed = takes.slice(0, next).filter(t => t.key);
    const key = keyed[keyed.length-1], held = keyed.length > 1 && key.at - keyed[keyed.length-2].at < 140;
    press.textContent = key && to - key.at < 700 ? key.key + (held ? " (held)" : "") : "";
  }
  function frame(time) {
    if (!playing) return;
    advance(Math.min(end, clock + (time-last)*rate));
    last = time;
    if (clock >= end) { playing = false; go.textContent = "Play again"; return; }
    requestAnimationFrame(frame);
  }
  go.onclick = () => {
    playing = !playing;
    go.textContent = playing ? "Pause" : "Play";
    if (!playing) return;
    if (clock >= end) advance(0);
    last = performance.now();
    requestAnimationFrame(frame);
  };
  bar.oninput = () => { playing = false; go.textContent = "Play"; advance(+bar.value); };
  document.querySelectorAll("[data-rate]").forEach(b => b.onclick = () => {
    rate = +b.dataset.rate;
    document.querySelectorAll("[data-rate]").forEach(o => o.setAttribute("aria-pressed", o === b));
  });
  document.querySelectorAll("[data-show]").forEach(b => b.onclick = () => {
    document.body.dataset.show = b.dataset.show;
    document.querySelectorAll("[data-show]").forEach(o => o.setAttribute("aria-pressed", o === b));
    fit();
  });
  function fit() {
    document.querySelectorAll(".screen").forEach(screen => screen.firstElementChild.style.transform = `scale(${screen.clientWidth/1920})`);
  }
  addEventListener("resize", fit);
  fit();
  advance(0);
  window.motion = { advance, end, takes, cards: now => tvs.map(tv => tv.cards(now)) };
}

const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Krida TV motion</title>
<style>
  body { margin: 0; background: #0a0a0b; color: white; font: 16px/1.4 "Helvetica Neue", Arial, sans-serif; }
  main { display: flex; gap: 16px; padding: 16px; }
  section { flex: 1; min-width: 0; }
  h2 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
  h2 span { font-weight: 400; opacity: .6; }
  .screen { aspect-ratio: 16/9; overflow: hidden; position: relative; background: #0a0a0b; outline: 1px solid rgb(255 255 255 / .14); border-radius: 6px; }
  .tv { width: 1920px; height: 1080px; position: absolute; transform-origin: 0 0; overflow: hidden; }
  .tv div, .tv img { position: absolute; left: 0; top: 0; overflow: hidden; text-overflow: ellipsis; transform-origin: 0 0; will-change: transform, opacity; }
  body[data-show=after] #before, body[data-show=before] #after { display: none; }
  @media (orientation: portrait) { main { flex-direction: column; } }
  footer { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 0 16px 16px; }
  button { font: inherit; color: white; background: rgb(255 255 255 / .12); border: 0; border-radius: 999px; padding: 8px 16px; min-height: 40px; }
  button[aria-pressed=true], #go { background: white; color: #0a0a0b; }
  #bar { flex: 1; min-width: 200px; accent-color: white; }
  #press { min-width: 110px; font-weight: 600; }
  p { margin: 0; padding: 0 16px 20px; opacity: .6; max-width: 70ch; font-size: 14px; }
</style>
<body data-show="both">
<main>
  <section id="before"><h2>0.3.2 <span>previous motion</span></h2><div class="screen"><div class="tv"></div></div></section>
  <section id="after"><h2>This build <span>the same presses</span></h2><div class="screen"><div class="tv"></div></div></section>
</main>
<footer>
  <button id="go">Play</button>
  <input id="bar" type="range" min="0" value="0" aria-label="Time">
  <span id="press"></span>
  <button data-rate="1" aria-pressed="true">Full speed</button>
  <button data-rate=".25" aria-pressed="false">Quarter speed</button>
  <button data-show="both" aria-pressed="true">Both</button>
  <button data-show="before" aria-pressed="false">0.3.2 only</button>
  <button data-show="after" aria-pressed="false">This build only</button>
</footer>
<p>One recorded walk through Home, a title, the Library and Search, played under each build's rules for moving things. It shows pace and what crosses what, in a browser. It is not Samsung's renderer.</p>
<script id="takes" type="application/json">${JSON.stringify(takes).replace(/</g, "\\u003c")}</script>
<script id="images" type="application/json">${JSON.stringify(images)}</script>
<script>(${page})(JSON.parse(document.getElementById("takes").textContent), JSON.parse(document.getElementById("images").textContent));</script>
`;
await writeFile(root + "/motion.html", html);
console.log(`motion.html: ${takes.length} scenes, ${images.length} pictures, ${(html.length/1e6).toFixed(1)} MB`);

if (process.argv.includes("--check")) {
  const { launchBrowser } = await import("../../scripts/lib/browser.ts");
  const { resolve } = await import("node:path");
  const browser = await launchBrowser();
  try {
    const tab = await browser.newPage({ viewport: { width: 1920, height: 760 } });
    await tab.goto("file://" + resolve(root + "/motion.html"));
    const frame = 1000/60;
    // The steady layouts are fine even when posters sweep through the new synopsis between them.
    const crossings = await tab.evaluate(frame => {
      const { takes, advance } = window.motion;
      const problems = [];
      let checked = 0;
      for (const [i,take] of takes.entries()) {
        if (take.stage !== "home" || !["Up","Down"].includes(take.key) || takes[i-1]?.stage !== "home") continue;
        const next = takes.slice(i+1).find(t => t.key);
        for (let t = take.at; t < Math.min(take.at+350,next?.at ?? Infinity); t += frame) {
          advance(t);
          const children = [...document.querySelectorAll("#after .tv > *")];
          const visible = el => Number(el.style.opacity) > .1;
          const summaries = children.filter(el => el.dataset.kind === "para" && visible(el));
          // Include the backing slots even when a poster is still downloading.
          const posters = children.filter(el => el.dataset.kind === "poster" && visible(el) ||
            el.dataset.card && Number(el.style.opacity) > 0);
          if (!summaries.length || !posters.length) continue;
          checked++;
          const intersects = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          if (summaries.some(el => posters.some(p => intersects(el.getBoundingClientRect(),p.getBoundingClientRect())))) {
            problems.push(take.key + " at " + take.at + "ms, +" + Math.round(t-take.at) + "ms");
            break;
          }
        }
      }
      return { checked, problems };
    }, frame);
    if (!crossings.checked) throw Error("No Home synopsis and poster frames checked");
    if (crossings.problems.length) throw Error("Posters cross Home text: " + crossings.problems.join(", "));
    console.log("PASS Home posters stay clear of the synopsis during vertical navigation");
    // Measure the rendered layers during each press, including a reversal before the first move ends.
    const failures = await tab.evaluate(frame => {
      const { takes, advance } = window.motion;
      const issues = new Set(), checked = new Set();
      const browse = stage => ["home","library","search"].includes(stage);
      for (const [i,take] of takes.entries()) {
        const previous = takes[i-1]?.stage;
        if (!take.key || !browse(previous) || !browse(take.stage)) continue;
        const changed = previous !== take.stage;
        const next = takes.slice(i+1).find(t => t.key);
        const key = e => e.dataset.key;
        const rect = e => e.getBoundingClientRect();
        const shown = () => [...document.querySelectorAll("#after .tv > *")].filter(e => +e.style.opacity > .01);
        // Home's frame as it was before the press: between rows and along one it must not move or empty.
        advance(take.at-1);
        const held = take.stage === "home" && !changed && shown().find(e => key(e) === "ring");
        const place = held && rect(held);
        for (let t = take.at; t < Math.min(take.at+330,next?.at ?? Infinity); t += frame) {
          advance(t);
          const layers = shown();
          const frameNow = layers.find(e => key(e) === "ring");
          if (place && frameNow) {
            checked.add("frame");
            if (Math.abs(rect(frameNow).left-place.left) > .5 || Math.abs(rect(frameNow).top-place.top) > .5)
              issues.add("Home's frame moved on " + take.key);
            if (!layers.some(e => key(e).startsWith("wide:") && +e.style.opacity > .99))
              issues.add("Home's frame showed no whole picture on " + take.key);
          }
          if (changed) {
            checked.add("tabs");
            if (layers.some(e => key(e).startsWith("hero:") && take.stage !== "home"))
              issues.add("Home still visible over " + take.stage);
          }
          const ring = layers.find(e => key(e) === "ring");
          if (!ring) continue;
          if (take.stage === "home") {
            if (!["Left","Right"].includes(take.key)) continue;
            const wide = layers.filter(e => key(e).startsWith("wide:"));
            if (wide.length) checked.add("Home");
            if (wide.some(e => rect(e).left < rect(ring).left || rect(e).right > rect(ring).right))
              issues.add("Home artwork outside focus");
          } else {
            const slots = layers.filter(e => key(e).endsWith(":slot"));
            checked.add(take.stage);
            const screen = rect(document.querySelector("#after .tv"));
            const headingBottom = screen.top + screen.width * (take.stage === "library" ? 222 : 185)/1920;
            if (slots.some(e => rect(e).top < headingBottom)) issues.add(take.stage + " posters over heading");
            if (!slots.some(e => rect(e).left >= rect(ring).left && rect(e).right <= rect(ring).right &&
              rect(e).top >= rect(ring).top && rect(e).bottom <= rect(ring).bottom)) issues.add(take.stage + " focus between posters");
          }
        }
      }
      for (const area of ["Home","frame","tabs","search","library"]) if (!checked.has(area)) issues.add("Missing walk for " + area);
      return [...issues];
    },frame);
    if (failures.length) throw Error(failures.join(", "));
    console.log("PASS tabs replace the outgoing page, focus stays on the selected picture and Home's frame holds");
    const speeds = (from, to) => tab.evaluate(({ from, to, frame }) => {
      const out = [[], []];
      let before = null;
      for (let t = from; t <= to; t += frame) {
        window.motion.advance(t);
        const now = window.motion.cards(t);
        if (before) now.forEach((cards, tv) => {
          const steps = Object.keys(cards).filter(k => k in before[tv]).map(k => Math.abs(cards[k] - before[tv][k])).sort((a, b) => a - b);
          out[tv].push(steps.length ? steps[steps.length >> 1] : 0);
        });
        before = now;
      }
      return out;
    }, { from, to, frame });
    const keyed = takes.filter(t => t.key);
    // The walk's first Right is a single press; its run of ten a tenth of a second apart is the held button.
    const single = keyed.find(t => t.key === "Right");
    const run = keyed.filter((t, i) => t.key === "Right" && i > 0 && t.at - keyed[i-1].at < 140);
    const one = await speeds(single.at, single.at + 400), held = await speeds(run[3].at, run[run.length-1].at);
    // Neighbouring cards must keep gliding even while the wide card changes immediately.
    if (held[1].some(px => px >= 342/2)) throw Error("The poster strip jumped on a held Right");
    for (const frames of [...one, ...held]) {
      if (!frames.every(Number.isFinite) || !frames.some(x => x > 0)) throw Error("No measurable row movement");
    }
    const row = (name, list) => `| ${name} | ${Math.round(list[0])} px | ${Math.round(Math.max(...list))} px | ${list.findIndex((v, i) => i > 2 && v < .5) + 1} frames |`;
    const ratio = list => (Math.min(...list)/Math.max(...list)).toFixed(2);
    const lines = ["Measured in the browser at 60 frames a second, from the walk in motion.json. Not on a TV.", "",
      "One press along a row (card positions after the selection changes):", "", "| | First frame | Fastest frame | Moving for |", "| --- | --- | --- | --- |",
      row("0.3.2", one[0]), row("This build", one[1]), "",
      "A held button, from its fourth press to its last:", "", "| | Slowest frame | Fastest frame | Slowest ÷ fastest |", "| --- | --- | --- | --- |",
      `| 0.3.2 | ${Math.min(...held[0]).toFixed(0)} px | ${Math.max(...held[0]).toFixed(0)} px | ${ratio(held[0])} |`,
      `| This build | ${Math.min(...held[1]).toFixed(0)} px | ${Math.max(...held[1]).toFixed(0)} px | ${ratio(held[1])} |`];
    await writeFile(root + "/motion.md", lines.join("\n") + "\n");
    await writeFile(root + "/motion-speeds.json", JSON.stringify({ one, held }));
    console.log(lines.join("\n"));
  } finally { await browser.close(); }
}
