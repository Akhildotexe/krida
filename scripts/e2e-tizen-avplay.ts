// Run after the phone and widget tests. Use a different QA profile so the
// playback checks don't disturb the history or PIN used in those tests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { strFromU8, unzipSync } from "fflate";
import { launchBrowser } from "./lib/browser.ts";
import { assertLocal, baseUrl, qaSession } from "./lib/qa.ts";

const { convexUrl, profiles: [, profile] } = qaSession();
const base = baseUrl();
assertLocal(convexUrl);
const out = ".artifacts/tizen/original";
mkdirSync(out, { recursive: true });
execFileSync(process.execPath, ["scripts/tizen.mjs"]);
const files = unzipSync(readFileSync(".artifacts/tizen/Krida.wgt"));
for (const name of ["index.html", "widget.js", "avplay.js", "widget.css"]) {
  // The provider fixture serves its original MKV from a random loopback port.
  const code = strFromU8(files[name]).replace("https://krida-tv.vercel.app", base)
    .replace("https://marvelous-hare-564.convex.cloud", convexUrl)
    .replace('<script src="$WEBAPIS/webapis/webapis.js"></script>', "")
    .replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="style-src \'self\'; script-src \'self\'; object-src \'self\'">');
  writeFileSync(out + "/" + name, code);
}
const browser = await launchBrowser();
try {
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors: string[] = [];
  tv.on("pageerror", e => errors.push(e.name + " " + e.message.slice(0, 80)));
  tv.setDefaultTimeout(13000);
  let links = 0;
  let rejectHost = false;
  await tv.route(convexUrl + "/api/action", async route => {
    const request = route.request();
    assert.equal(request.frame(), tv.mainFrame());
    assert.equal(request.postDataJSON().path, "desktop:fileLink");
    const response = await route.fetch();
    const body = await response.json();
    assert.equal(body.status, "success");
    assertLocal(body.value);
    const original = await fetch(body.value, { headers: { Range: "bytes=0-3" } });
    assert.equal(original.status, 206);
    assert.equal(Buffer.from(await original.arrayBuffer()).toString("hex"), "1a45dfa3");
    links++;
    await route.fulfill({ response, json: { ...body, value: rejectHost ? "https://bad-tb-cdn.io/file" : "https://qa.tb-cdn.io/original.mkv" } });
  });
  await tv.addInitScript(() => {
    if (parent !== window) return;
    const test = { opens: 0, closes: 0, position: 0, playing: false, seeks: 0, busy: false, overlaps: 0, audio: -1, rect: [] as number[], fail: () => {} };
    let listener: { oncurrentplaytime: (ms: number) => void; onerror: () => void };
    let audioReady = false;
    const tracks = [{ type: "VIDEO", index: 3, extra_info: JSON.stringify({ Width: "3840", Height: "2160" }) },
      { type: "AUDIO", index: 7, extra_info: JSON.stringify({ language: "eng" }) }];
    setInterval(() => {
      if (test.playing && !test.busy) listener.oncurrentplaytime(test.position += 250);
    }, 250);
    Object.assign(window, { test, webapis: { avplay: {
      open(url: string) {
        if (url !== "https://qa.tb-cdn.io/original.mkv") throw new Error("Unexpected URL");
        test.position = 0;
        test.opens++;
      },
      setDisplayRect(...rect: number[]) { test.rect = rect; },
      setDisplayMethod() {},
      setListener(l: typeof listener) { listener = l; test.fail = l.onerror; },
      prepareAsync(ok: () => void) { setTimeout(ok, 25); },
      getTotalTrackInfo() {
        if (!test.playing) throw new Error("Track enumeration before play");
        if (!audioReady) { audioReady = true; return tracks.slice(0, 1); }
        return tracks;
      },
      getCurrentStreamInfo: () => tracks.slice(0, 1),
      getDuration: () => 60000,
      setSilentSubtitle() {},
      setSelectTrack(type: string, index: number) {
        if (!test.playing || type !== "AUDIO") throw new Error("Incorrect track state");
        test.audio = index;
      },
      play() { if (test.busy) test.overlaps++; test.playing = true; },
      pause() { if (test.busy) test.overlaps++; test.playing = false; },
      seekTo(ms: number, done: () => void) {
        if (test.busy) test.overlaps++;
        test.busy = true;
        setTimeout(() => { test.seeks++; test.position = ms; test.busy = false; done(); }, 160);
      },
      stop() { test.playing = false; },
      close() { test.closes++; },
    } } });
  });
  await tv.goto(pathToFileURL(out + "/index.html").href);
  const page = tv.frameLocator("iframe");
  await page.getByRole("button", { name: profile.name, exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(profile.password);
  await tv.keyboard.press("Enter");
  const home = page.locator(".tv-buttons [data-tv-start]:focus");
  await home.waitFor();
  const app = tv.frames().find(f => f.url().startsWith(base + "/"))!;
  const play = async () => {
    await app.evaluate(() => {
      history.pushState({ idx: 1, key: "film" }, "", "/title/movie/tt1160419");
      dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    });
    await page.locator('[data-tv-actions] button[data-variant="primary"]').first().click();
  };
  const media = (keyCode: number) => page.locator("body").dispatchEvent("keydown", { keyCode, bubbles: true });
  await play();
  await page.locator("html[data-avplay]").waitFor({ state: "attached", timeout: 6500 }).catch(async error => {
    console.log(links, errors, await tv.evaluate(() => (window as any).test));
    await tv.screenshot({ path: out + "/failed.png" });
    throw error;
  });
  await tv.waitForFunction(() => (window as any).test.position > 0 && (window as any).test.audio === 7);
  await media(19);
  await tv.waitForFunction(() => !(window as any).test.playing);
  await page.getByText("Original file · 3840 × 2160").waitFor();
  assert.equal(await page.locator("video").first().evaluate(v => v.currentSrc), "");
  assert.equal(await page.locator("[data-watch-surface]").evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
  // Prove the hosted player lets the native surface show through, including
  // Chromium's opaque iframe background when frame color schemes disagree.
  await tv.evaluate(() => {
    // Chrome draws a missing plug-in placeholder in place of Samsung's hardware plane.
    document.querySelector("object")!.style.visibility = "hidden";
    document.body.style.backgroundColor = "lime";
  });
  const sample = await tv.screenshot({ clip: { x: 500, y: 460, width: 1, height: 1 } });
  const green = await tv.evaluate(async png => {
    const img = new Image();
    img.src = "data:image/png;base64," + png;
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return g - Math.max(r, b);
  }, sample.toString("base64"));
  assert.equal(green > 90, true, "The iframe must not cover the TV picture");
  await tv.evaluate(() => { document.body.style.backgroundColor = "black"; });
  await tv.screenshot({ path: out + "/native-controls.png" });
  await media(417);
  await media(415);
  await tv.waitForFunction(() => (window as any).test.position > 10000 && (window as any).test.playing);
  const result = await tv.evaluate(() => {
    const { rect, audio, overlaps } = (window as any).test;
    return { rect, audio, overlaps };
  });
  assert.deepEqual(result, { rect: [0, 0, 1920, 1080], audio: 7, overlaps: 0 });
  console.log("PASS packaged AVPlay bridge, authenticated MKV range, screen geometry, late audio track, pause, seek and resume");
  await tv.evaluate(() => (window as any).test.fail());
  await app.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && v.currentTime > 9 && !v.paused && v.readyState >= 2;
  });
  assert.equal(await tv.evaluate(() => (window as any).test.closes), 1);
  await media(19);
  await page.getByText(/Converted stream/).waitFor();
  await tv.screenshot({ path: out + "/fallback-controls.png" });
  console.log("PASS decoder failure closes AVPlay and continues in HLS at the saved position");
  await media(10009);
  await page.locator("[data-tv-actions]").first().waitFor();
  rejectHost = true;
  await page.locator('[data-tv-actions] button[data-variant="primary"]').first().click();
  await app.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && !v.paused && v.readyState >= 2;
  });
  assert.equal(links, 2);
  assert.equal(await tv.evaluate(() => (window as any).test.opens), 1);
  assert.deepEqual(errors, []);
  console.log("PASS untrusted provider hostname cannot reach the decoder");
  await media(10009);
  await page.locator("[data-tv-actions]").first().waitFor();
  rejectHost = false;
  await page.locator('[data-tv-actions] button[data-variant="primary"]').first().click();
  await tv.waitForFunction(() => (window as any).test.playing && (window as any).test.position > 0);
  await media(19);
  await tv.waitForFunction(() => !(window as any).test.playing);
  await media(417);
  await tv.waitForFunction(() => (window as any).test.position > 9000 && !(window as any).test.busy);
  await tv.keyboard.press("ArrowDown");
  await page.locator("[data-player-play]:focus").waitFor();
  await tv.keyboard.press("ArrowRight");
  await tv.keyboard.press("ArrowRight");
  await page.locator('[aria-label="Picture"]:focus').waitFor();
  await tv.keyboard.press("Enter");
  await page.getByRole("button", { name: "Use converted stream" }).and(page.locator(":focus")).waitFor();
  await page.getByRole("dialog", { name: "Picture" }).evaluate(el =>
    Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))));
  await tv.screenshot({ path: out + "/picture.png" });
  const pausedAt = await tv.evaluate(() => (window as any).test.position / 1000);
  await tv.keyboard.press("Enter");
  await app.waitForFunction(at => {
    const v = document.querySelector("video");
    return v && v.paused && v.readyState >= 2 && Math.abs(v.currentTime - at) < 1;
  }, pausedAt);
  assert.equal(await tv.evaluate(() => (window as any).test.closes), 2);
  assert.deepEqual(errors, []);
  console.log("PASS Picture switches to the converted stream without losing pause or seek position");
} finally {
  await browser.close();
}
