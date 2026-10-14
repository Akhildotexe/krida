// The picture above the timeline: pointing at a time shows the frame there (compared with the video after seeking
// to it), a spot already seen shows again without loading, passing over the bar loads nothing, a card never shows
// blank, and on a phone the card stays on screen. Uses the QA app's one-minute test video.
// Usage: npm run qa -- up, then node scripts/e2e-timeline-preview.ts [outDir]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const out = process.argv[2] ?? ".artifacts/timeline-preview";
mkdirSync(out, { recursive: true });
const s = qaSession();
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const { check, finish } = checks(page);
const segs: string[] = [];
page.on("request", (r) => { if (/seg\d+\.ts/.test(r.url())) segs.push(r.url().split("/").pop()!); });
await signIn(page, s.url, s.profiles[0]);
await page.goto(`${s.url}/title/movie/tt0816692`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Play", exact: true }).first().click();
await page.waitForURL(/\/watch\//);
await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 3, null, { timeout: 60_000 });
await page.getByRole("button", { name: /^Pause/ }).click();
const bar = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
const duration = await page.evaluate(() => document.querySelector("video")!.duration);
const xAt = (t: number) => bar.x + (bar.width * t) / duration;
const y = bar.y + bar.height / 2;
console.log("duration", duration, "segments before hover", segs.length);

// Mean difference (0..255) between the preview canvas and the main video drawn at the same size.
const diff = () => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>("canvas[aria-hidden]")!;
  const v = document.querySelector("video")!;
  const a = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  const o = document.createElement("canvas"); o.width = c.width; o.height = c.height;
  const ctx = o.getContext("2d")!; ctx.drawImage(v, 0, 0, o.width, o.height);
  const b = ctx.getImageData(0, 0, o.width, o.height).data;
  let sum = 0; for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length / 4) / 3;
});
const shownPreview = () => page.locator("canvas[aria-hidden]:not(.hidden)");
// Whether the card on screen has a picture in it.
const blankShown = () => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>("canvas[aria-hidden]:not(.hidden)");
  if (!c) return false;
  const a = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] > 0) return false;
  return true;
});

for (const t of [40, 20, 52]) {
  const start = Date.now();
  await page.mouse.move(xAt(t), y);
  let blank = false;
  while (!(await shownPreview().isVisible()) && Date.now() - start < 10_000) blank ||= await blankShown();
  check(`no blank card while ${t}s loads`, !(blank || (await blankShown())));
  await shownPreview().waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => !document.querySelector("canvas[aria-hidden]")?.classList.contains("opacity-50"));
  await page.waitForTimeout(300);
  const ms = Date.now() - start;
  await page.screenshot({ path: `${out}/hover-${t}.png` });
  await page.screenshot({ path: `${out}/hover-${t}-crop.png`, clip: { x: Math.max(0, xAt(t) - 160), y: bar.y - 200, width: 320, height: 240 } });
  // Seek there with a click, then compare what the preview showed with the real frame.
  await page.mouse.click(xAt(t), y);
  await page.waitForFunction(() => { const v = document.querySelector("video")!; return !v.seeking && v.readyState >= 2; });
  await page.waitForTimeout(400);
  const vt = await page.evaluate(() => document.querySelector("video")!.currentTime);
  const d = await diff();
  console.log(`t=${t}: preview in ${ms}ms, video at ${vt.toFixed(2)}, mean diff ${d.toFixed(1)}`);
  check(`the preview at ${t}s matches the frame there`, d < 12, d.toFixed(1));
  await page.mouse.move(720, 300);
}
// Back to a spot already seen: instant, no new segment.
const before = segs.length;
const start = Date.now();
await page.mouse.move(xAt(40), y);
await shownPreview().waitFor();
console.log("revisit 40s in", Date.now() - start, "ms; new segments", segs.length - before);
check("a spot already seen loads nothing new", segs.length === before, String(segs.length - before));
// Brushing across the bar loads nothing.
await page.mouse.move(720, 300);
const b2 = segs.length;
await page.mouse.move(xAt(5), y - 40);
await page.mouse.move(xAt(8), y, { steps: 2 });
await page.mouse.move(xAt(8), y - 60);
await page.waitForTimeout(800);
check("passing over the bar loads nothing", segs.length === b2, String(segs.length - b2));
// Narrow window: the card stays on screen at the ends.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const nb = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
await page.mouse.move(nb.x + 2, nb.y + nb.height / 2);
await shownPreview().waitFor();
const box = (await shownPreview().boundingBox())!;
await page.screenshot({ path: `${out}/phone-start.png` });
check("the card stays inside a phone's screen", box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
console.log("segments loaded in all:", segs.length, [...new Set(segs)].join(" "));
await browser.close();
finish();
