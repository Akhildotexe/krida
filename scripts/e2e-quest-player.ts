// The player in the Quest's browser, whose controller presses arrive as touch though it points like a mouse
// (src/ui/pointer.ts). A press on the picture brings up the controls, and two presses on a side don't skip, as a
// phone's double tap does: in November 2026 they skipped the film when the owner meant to bring up the controls.
// Runs on the QA app (`npm run qa -- up`). Usage: node scripts/e2e-quest-player.ts
import { readFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";

const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.2.0.5.62 SamsungBrowser/4.0 Chrome/138.0.7204.234 VR Safari/537.36";
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as Record<string, { id: string; name: string }[]>;
const s = qaSession();
const browser = await launchBrowser({ headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, userAgent: QUEST, hasTouch: true });
const page = await context.newPage();
const { check, finish } = checks(page);
try {
  await signIn(page, s.url, s.profiles[0]!);
  await page.goto(`${s.url}/title/movie/${movies[16]!.id}`);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//);
  await page.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 3 && v.currentTime > 1; }, null, { timeout: 60_000 });
  const seek = page.getByRole("slider", { name: "Seek" });
  await seek.waitFor({ state: "hidden", timeout: 15_000 });
  const time = () => page.evaluate(() => document.querySelector("video")!.currentTime);
  const before = await time();
  await page.touchscreen.tap(200, 360);
  await page.waitForTimeout(400);
  check("a press on the picture brings up the controls", await seek.isVisible());
  await page.touchscreen.tap(200, 360);
  await page.waitForTimeout(800);
  const after = await time();
  check("two presses on a side don't skip", Math.abs(after - before) < 5, `${before.toFixed(1)} s → ${after.toFixed(1)} s`);
} finally {
  await browser.close();
}
finish();
