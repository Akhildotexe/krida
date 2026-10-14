// The picture above the timeline: pointing at a time shows its segment's first frame (compared with the video
// after seeking there), pictures come from the start of each segment (a Range request, never the whole file), the
// storyboard covers the title with each segment asked for once, a spot already seen shows without asking again, a
// card never shows blank, and on a phone the card stays on screen. Uses the QA app's one-minute test video, cut
// into 6-second segments.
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
// The preview's requests are the ones with a Range header; the player's own carry none.
const asked: { seg: string; range: string }[] = [];
page.on("request", (r) => {
  const seg = /seg\d+\.ts/.exec(r.url())?.[0];
  const range = r.headers()["range"];
  if (seg && range) asked.push({ seg, range });
});
await signIn(page, s.url, s.profiles[0]);
await page.goto(`${s.url}/title/movie/tt0816692`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Play", exact: true }).first().click();
await page.waitForURL(/\/watch\//);
await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 3, null, { timeout: 60_000 });
await page.getByRole("button", { name: /^Pause/ }).click();
check("nothing is asked for before anyone points at the bar", asked.length === 0, JSON.stringify(asked));
const bar = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
const duration = await page.evaluate(() => document.querySelector("video")!.duration);
const xAt = (t: number) => bar.x + (bar.width * t) / duration;
const y = bar.y + bar.height / 2;

const card = () => page.locator("canvas[aria-hidden]:not(.hidden)");
// The card's pixels, to tell a blank card and to wait for the picture to settle.
const pixels = () => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>("canvas[aria-hidden]:not(.hidden)");
  if (!c) return null;
  const a = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += a[i] * 3 + a[i + 1] * 5 + a[i + 2] * 7 + (i % 997);
  return sum;
});
const settled = async () => {
  let last = await pixels();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    const now = await pixels();
    if (now !== null && now === last) return;
    last = now;
  }
};
// Keeps what the card shows, then measures the mean difference (0..255) between it and the main video's frame.
const snapshot = () => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>("canvas[aria-hidden]")!;
  (window as unknown as { card: ImageData }).card = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
});
const diff = () => page.evaluate(() => {
  const card = (window as unknown as { card: ImageData }).card;
  const v = document.querySelector("video")!;
  const o = document.createElement("canvas"); o.width = card.width; o.height = card.height;
  const ctx = o.getContext("2d")!; ctx.drawImage(v, 0, 0, o.width, o.height);
  const a = card.data;
  const b = ctx.getImageData(0, 0, o.width, o.height).data;
  let sum = 0; for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length / 4) / 3;
});
// Puts the video exactly at `t` (on the element: a click can't land on a frame) and waits for that frame.
const frameAt = (t: number) =>
  page.evaluate((t) => new Promise<number>((resolve) => {
    const v = document.querySelector("video")!;
    v.addEventListener("seeked", () => resolve(v.currentTime), { once: true });
    v.currentTime = t;
  }), t);

// Just after a segment starts, so the video there shows nearly the segment's first frame.
for (const t of [36.1, 18.1, 48.1]) {
  const began = Date.now();
  await page.mouse.move(xAt(t), y);
  let blank = false;
  while (!(await card().isVisible()) && Date.now() - began < 10_000) blank ||= (await pixels()) === 0;
  await card().waitFor({ timeout: 10_000 });
  check(`no blank card at ${t}s`, !blank && (await pixels()) !== 0);
  await settled();
  await page.screenshot({ path: `${out}/hover-${Math.floor(t)}.png`, clip: { x: Math.max(0, xAt(t) - 160), y: bar.y - 160, width: 320, height: 190 } });
  await snapshot();
  // The segment's first frame, and the one a segment earlier, which the card must not be. The player's timeline
  // runs a little off the file's own clock (about 0.1 s), so each is the closest frame in the segment's first 0.3 s.
  const start = Math.floor(t / 6) * 6;
  const closest = async (from: number) => {
    let best = Infinity;
    for (let k = 0; k < 8; k++) {
      await frameAt(from + k * 0.042);
      best = Math.min(best, await diff());
    }
    return best;
  };
  const right = await closest(start);
  const wrong = await closest(start - 6);
  console.log(`t=${t}: against ${start}s ${right.toFixed(1)}, against ${start - 6}s ${wrong.toFixed(1)}`);
  check(`the picture at ${t}s is that segment's first frame`, right < 2 && right * 3 < wrong, `${right.toFixed(1)} vs ${wrong.toFixed(1)}`);
  await page.mouse.move(720, 300);
}
await page.screenshot({ path: `${out}/player.png` });

// By now the storyboard has gone over the whole minute.
const segments = [...new Set(asked.map((a) => a.seg))];
check("pictures come from the start of a segment, not the whole file", asked.every((a) => a.range === "bytes=0-524287"), JSON.stringify(asked.slice(0, 3)));
check("the storyboard covers the title", segments.length === 10, segments.join(" "));
check("each segment is asked for once", asked.length === segments.length, `${asked.length} requests for ${segments.length} segments`);
const before = asked.length;
for (const t of [6.1, 30.1, 54.1]) {
  await page.mouse.move(xAt(t), y);
  await card().waitFor();
  await page.waitForTimeout(300);
}
check("spots already seen ask for nothing", asked.length === before, String(asked.length - before));
await page.mouse.move(720, 300);

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const nb = (await page.getByRole("slider", { name: "Seek" }).boundingBox())!;
await page.mouse.move(nb.x + 2, nb.y + nb.height / 2);
await card().waitFor();
const box = (await card().boundingBox())!;
await page.screenshot({ path: `${out}/phone-start.png` });
check("the card stays inside a phone's screen", box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
await browser.close();
finish();
