// One browser: play a show's first episode, change the audio track, switch source, go to the next episode.
import { chromium } from "playwright-core";
const [base, name, pw, outDir] = process.argv.slice(2);
const br = await chromium.launch({ channel: "chrome" });
const page = await (await br.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
const t0 = Date.now(); const secs = () => ((Date.now() - t0) / 1000).toFixed(1) + "s";
const st = () => page.evaluate(() => { const v = document.querySelector("video"); return v && { t: +v.currentTime.toFixed(1), paused: v.paused, w: v.videoWidth, h: v.videoHeight, audio: v.webkitAudioDecodedByteCount }; });
const ready = () => page.waitForFunction(() => { const v = document.querySelector("video"); return v && v.readyState >= 3 && !v.paused; }, null, { timeout: 120000 });
const wake = async () => { await page.mouse.move(600, 300); await page.mouse.move(640, 360); await page.waitForTimeout(150); };
await page.goto(base); await page.getByRole("button", { name }).click();
await page.fill("#password", pw); await page.keyboard.press("Enter"); await page.getByRole("link", { name: "Krida home" }).waitFor();
await page.goto(base + "/title/series/tt0903747"); await page.getByRole("button", { name: /^(Play|Resume) S\d+ E\d+$/ }).click();
await page.waitForURL(/\/watch\//); await ready(); console.log(secs(), "S1E1 playing", JSON.stringify(await st()));
console.log("title:", await page.title());
// audio track menu
await wake(); const audioBtn = page.getByRole("button", { name: "Audio", exact: true });
if (await audioBtn.isVisible()) {
  await audioBtn.click(); const rows = page.getByRole("dialog", { name: "Audio" }).getByRole("button");
  console.log("audio tracks:", (await rows.allTextContents()).join(" | "));
  await rows.last().click(); await ready(); console.log(secs(), "after audio switch", JSON.stringify(await st()));
} else console.log("single audio track, no menu");
// change source
await wake(); await page.getByRole("button", { name: "Change source" }).click();
await page.waitForSelector("text=Asking AIOStreams", { state: "detached", timeout: 30000 });
const rows = page.getByRole("dialog").locator("ul > li > button"); console.log("sources listed:", await rows.count());
await rows.nth(3).click(); await page.waitForTimeout(500); await page.screenshot({ path: `${outDir}/series-switching.png` });
await ready(); console.log(secs(), "after source switch", JSON.stringify(await st()));
// next episode
await wake(); await page.getByRole("button", { name: "Next episode" }).click();
await page.waitForFunction(() => document.title.includes("S1 E2"), null, { timeout: 30000 }); await ready();
console.log(secs(), "next episode playing:", await page.title(), JSON.stringify(await st()));
await wake(); await page.screenshot({ path: `${outDir}/series-playing.png` });
await br.close();
