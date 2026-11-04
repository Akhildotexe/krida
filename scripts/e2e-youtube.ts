// Watch on YouTube, as a person uses it: a film with no copy anywhere offers its YouTube upload on the title page, and
// the player plays it under Krida's own controls, which pause it. Needs the QA app (`npm run qa -- up`) and
// TMDB_API_KEY in .env.local (the backend asks TMDB for the film's length and language), and reaches YouTube.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";
import { setBackendEnv } from "./regress/backend.ts";
import { FAULT_FILE } from "./regress/providers.ts";

const out = ".artifacts/youtube";
mkdirSync(out, { recursive: true });
const s = qaSession();
const key = process.env.TMDB_API_KEY ?? parseEnv(readFileSync(".env.local", "utf8")).TMDB_API_KEY;
if (!key) throw new Error("Set TMDB_API_KEY (or put it in .env.local): the backend asks TMDB for the film's length.");
setBackendEnv(s.tree, ".qa/backend", { TMDB_API_KEY: key });
// Every source list comes back empty: nothing on TorBox, nothing to download.
writeFileSync(FAULT_FILE, "no-sources");

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const { check, finish } = checks(page);
// The live site's pages say "no referrer" (vercel.json); Vite's don't. YouTube refuses an embed that doesn't say
// where it is (error 153), so the pages here say it too, as a meta tag (rewriting the response's header would make
// Chrome treat the page as public and block the local backend).
await page.addInitScript(() => {
  if (window !== window.top) return;
  const add = () => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.prepend(meta);
  };
  if (document.head) add();
  else document.addEventListener("DOMContentLoaded", add);
});
try {
  await signIn(page, s.url, s.profiles[0]);
  await page.goto(`${s.url}/title/movie/tt0813548`);
  const watch = page.getByRole("button", { name: "Watch on YouTube" });
  await watch.waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/title.png` });
  const title = await page.locator("body").ariaSnapshot();
  writeFileSync(`${out}/title.aria.txt`, title);
  check("the title page names where the upload is", /It’s up in full on YouTube, on /.test(title));

  await watch.click();
  await page.waitForURL(/\/watch\//, { timeout: 15_000 });
  const frame = page.locator('iframe[src*="youtube-nocookie.com/embed/"]');
  await frame.waitFor({ timeout: 15_000 });
  check("the player is YouTube's, under Krida's controls", (await frame.getAttribute("class"))?.includes("pointer-events-none") ?? false);
  // It starts by itself for whoever pressed it; the time under the bar moves.
  const timeNow = async () => (await page.locator("body").ariaSnapshot()).match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/)?.[0];
  await page.waitForTimeout(12_000);
  await page.mouse.move(700, 450);
  const first = await timeNow();
  await page.waitForTimeout(4_000);
  await page.mouse.move(720, 460);
  const later = await timeNow();
  await page.screenshot({ path: `${out}/playing.png` });
  writeFileSync(`${out}/playing.aria.txt`, await page.locator("body").ariaSnapshot());
  const playing = await page.locator("body").ariaSnapshot();
  check("YouTube didn't refuse it", !/YouTube couldn’t play it|YouTube only lets it play/.test(playing));
  check(`it plays: the time moved from ${first} to ${later}`, !!first && !!later && first !== later);

  await page.keyboard.press("Space");
  await page.waitForTimeout(1500);
  const paused = await timeNow();
  await page.waitForTimeout(3000);
  await page.mouse.move(700, 450);
  check(`Space pauses it: the time stays at ${paused}`, (await timeNow()) === paused);
  await page.screenshot({ path: `${out}/paused.png` });
} finally {
  rmSync(FAULT_FILE, { force: true });
  await browser.close();
}
finish();
