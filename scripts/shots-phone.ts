import { mkdirSync, readFileSync } from "node:fs";
import { launchBrowser } from "./lib/browser.ts";
import { checks, qaSession, signIn } from "./lib/qa.ts";
import { Network } from "./regress/network.ts";

// A phone held upright, on every main screen: Home, a title, Search, Library, Settings and the player, plus the peek a
// long press on a poster opens, and Settings' Install row as an iPhone shows it. The sideways phone has its own
// script (shots-landscape.ts).
// Run against the QA app (`npm run qa -- up`); screenshots go to .artifacts/phone/. Outside data comes from the
// regress store, so pages show real artwork without the /api keys.
// Usage: node scripts/shots-phone.ts [width] [height]

const width = Number(process.argv[2]) || 390;
const height = Number(process.argv[3]) || 844;
const out = `.artifacts/phone/${width}x${height}`;
mkdirSync(out, { recursive: true });

const { movies, shows } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as Record<string, { id: string; name: string }[]>;
const s = qaSession();
const network = new Network(".artifacts/regress/network", false);
const browser = await launchBrowser();
const context = await browser.newContext({
  viewport: { width, height },
  screen: { width, height },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
  serviceWorkers: "block",
});
await network.attach(context);
const page = await context.newPage();
const { check, finish } = checks(page);

const shot = async (name: string) => {
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${name}.png` });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(`${name}: no sideways scroll`, over <= 0, `${over}px too wide`);
};
const scroll = async (y: number) => {
  await page.evaluate((y) => scrollBy(0, y), y);
};

await signIn(page, s.url, s.profiles[0]!);
await page.getByRole("heading", { level: 2 }).nth(1).waitFor({ timeout: 60_000 });
await shot("home");
// The banner clips what overflows it, so a button pushed off the edge never shows up as sideways scroll.
const clipped = await page.evaluate(() =>
  [...document.querySelectorAll("[aria-label=Featured] button")].filter((b) => b.getBoundingClientRect().right > innerWidth).map((b) => b.textContent),
);
check("the banner's buttons fit on the screen", clipped.length === 0, clipped.join(", "));
await scroll(700);
await shot("home-rows");

// A long press on a poster: the peek rises, and the poster's link doesn't open.
const poster = page.locator("[data-card] a[href^='/title/']").nth(3);
const cdp = await context.newCDPSession(page);
async function longPress(target: typeof poster) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.width * 0.6 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(700);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
await longPress(poster);
const peek = page.getByRole("dialog");
await peek.waitFor({ timeout: 5_000 });
check("a long press opens the peek", await peek.isVisible());
check("and stays on Home", new URL(page.url()).pathname === "/");
check("the peek has Details", await peek.getByRole("link", { name: "Details" }).isVisible());
await shot("home-peek");
await peek.getByRole("button", { name: "Close" }).click();
await peek.waitFor({ state: "hidden" });

// Play in the peek starts the title, and the peek doesn't stay open over the player.
await longPress(poster);
await peek.getByRole("button", { name: "Play", exact: true }).click();
await page.waitForURL(/\/watch\//, { timeout: 30_000 });
check("Play in the peek opens the player", true);
await page.waitForTimeout(500);
check("and the peek is gone", !(await page.getByRole("dialog").isVisible()));
await page.getByRole("button", { name: "Back", exact: true }).click({ force: true }).catch(() => page.goBack());
await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });

// A plain tap still opens the title page.
await poster.scrollIntoViewIfNeeded();
const href = await poster.getAttribute("href");
await poster.tap();
await page.waitForURL((url) => url.pathname === href, { timeout: 30_000 });
check("a tap opens the title page", true);
await page.goBack();
await page.waitForURL((url) => url.pathname === "/");
await scroll(900);
await shot("home-rows-more");
await page.goto(`${s.url}/title/movie/${movies[16]!.id}`);
await page.getByRole("heading", { name: movies[16]!.name }).first().waitFor({ timeout: 30_000 });
await shot("title-movie");
await scroll(800);
await shot("title-movie-more");
await page.goto(`${s.url}/title/series/${shows[16]!.id}`);
await page.getByRole("heading", { name: shows[16]!.name }).first().waitFor({ timeout: 30_000 });
await shot("title-show");
await scroll(700);
await shot("title-show-episodes");
await page.goto(`${s.url}/search`);
await shot("search-empty");
await page.goto(`${s.url}/search?q=${encodeURIComponent(movies[0]!.name)}`);
await page.getByRole("link", { name: new RegExp(movies[0]!.name) }).first().waitFor({ timeout: 30_000 });
await shot("search");
await page.goto(`${s.url}/library`);
await page.getByRole("navigation", { name: "Library" }).first().waitFor({ timeout: 30_000 });
await shot("library");
await scroll(700);
await shot("library-more");
await page.goto(`${s.url}/settings`);
await shot("settings");
await scroll(900);
await shot("settings-more");

// Settings on an iPhone: Install explains Share, then Add to Home Screen.
const iphone = await browser.newContext({
  viewport: { width, height },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
  serviceWorkers: "block",
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
});
await network.attach(iphone);
const ios = await iphone.newPage();
await signIn(ios, s.url, s.profiles[0]!);
await ios.goto(`${s.url}/settings`);
const install = ios.getByText("Install Krida");
await install.waitFor({ timeout: 30_000 });
await install.scrollIntoViewIfNeeded();
await ios.evaluate(() => scrollBy(0, 200));
await ios.waitForTimeout(800);
await ios.screenshot({ path: `${out}/settings-install-iphone.png` });
check("an iPhone is told how to install", await ios.getByText("Add to Home Screen", { exact: false }).isVisible());
await iphone.close();

// The player, upright, with its controls showing.
await page.goto(`${s.url}/title/movie/${movies[16]!.id}`);
await page.getByRole("button", { name: "Play", exact: true }).first().click();
await page.waitForURL(/\/watch\//);
await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 3, null, { timeout: 60_000 }).catch(() => {});
await page.touchscreen.tap(width / 2, height / 2);
await shot("player");

network.save();
await browser.close();
finish();
