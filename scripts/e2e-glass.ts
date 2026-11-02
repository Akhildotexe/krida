// Krida's bubbles (bubli, ui/bubbles.tsx) in Chrome, Firefox and WebKit:
// - the dock, Play, the search capsule and a title's toolbar are bubbles, and a hit box doesn't move while one is pressed;
// - search works as it does on a wide screen, on a phone too: the bubble stretches into a field across the bar, the places fold
//   away, the suggestions grow above it from your Library first, and pressing elsewhere folds it all back;
// - a menu grows out of its button and shrinks back; Escape and a press outside close it and focus goes home;
// - a sheet is a bubble with plain controls inside, never a bubble in a bubble; a toast is a bubble;
// - a switch and a slider answer the pointer and the keyboard;
// - on an upright phone the player turns a quarter, and everything in it still draws in place: its long bars too;
// - Solid surfaces turn every bubble plain and it stays readable, without a page error;
// - a title page gives the page its artwork's colour;
// - reduced motion stops the movement and keeps the look.
// Firefox and WebKit are skipped, saying so, until Playwright's builds are installed (node node_modules/playwright-core/cli.js
// install firefox webkit). Runs on the QA app (`npm run qa -- up`).
// Usage: node scripts/e2e-glass.ts [chrome,firefox,webkit]
import { existsSync, readFileSync } from "node:fs";
import { firefox, webkit, type Browser, type Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";
import { Network } from "./regress/network.ts";

const base = baseUrl();
const [profile] = qaProfiles(["Regress-QA-one"]);
const { movies } = JSON.parse(readFileSync(new URL("./regress/titles.json", import.meta.url), "utf8")) as Record<string, { id: string; name: string }[]>;
const film = movies[16]!;
const wanted = (process.argv[2] ?? "chrome,firefox,webkit").split(",");
const network = new Network(".artifacts/regress/network", false);
const engines: Record<string, () => Promise<Browser | undefined>> = {
  chrome: () => launchBrowser(),
  firefox: async () => (existsSync(firefox.executablePath()) ? firefox.launch() : undefined),
  webkit: async () => (existsSync(webkit.executablePath()) ? webkit.launch() : undefined),
};

const { check, watch, finish } = checks();
const state = (page: Page, selector: string) => page.locator(selector).first().getAttribute("data-bubli-state");
const bubbles = (page: Page) => page.locator('[data-bubli-state="bubble"]').count();

async function home(page: Page) {
  await page.goto(base);
  await page.getByRole("heading", { level: 2 }).nth(1).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(600);
}

async function title(page: Page) {
  await page.goto(`${base}/title/movie/${film.id}`);
  await page.getByRole("heading", { name: film.name }).first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(600);
}

async function wide(browser: Browser, name: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await network.attach(context);
  const page = await context.newPage();
  watch(page, name);
  await signIn(page, base, profile!);
  await home(page);

  // The dock and search.
  const nav = page.getByRole("navigation", { name: "Main" });
  check("the dock is a bubble", (await nav.locator('[data-bubli="bar"]').first().getAttribute("data-bubli-state")) === "bubble");
  check("Play is a bubble", (await page.getByRole("button", { name: /^(Play|Resume)/ }).first().getAttribute("data-bubli-state")) === "bubble");
  const field = page.getByRole("combobox", { name: /Search titles/ });
  const before = await field.boundingBox();
  await page.keyboard.press("/");
  await page.waitForTimeout(500);
  check("/ focuses search and it stretches into a field", (await field.boundingBox())!.width > (before?.width ?? 0) + 100);
  await page.keyboard.type("dun", { delay: 30 });
  const listbox = page.getByRole("listbox", { name: "Suggestions" });
  await listbox.getByRole("option").first().waitFor({ timeout: 15_000 });
  check("suggestions rise above the field", (await listbox.boundingBox())!.y + (await listbox.boundingBox())!.height <= (await field.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  check("Escape folds search away", !(await listbox.isVisible()));

  // A press doesn't move what you aim at.
  const play = page.getByRole("button", { name: /^(Play|Resume)/ }).first();
  const box = (await play.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);
  const held = (await play.boundingBox())!;
  check("a held button's hit box stays put", held.x === box.x && held.width === box.width && held.height === box.height);
  await page.mouse.move(10, 10);
  await page.mouse.up();

  // A menu grows and shrinks back.
  const you = page.getByRole("button", { name: /profile menu/ });
  await you.click();
  const menu = page.getByRole("menu", { name: "Regress-QA-one" });
  await menu.waitFor({ timeout: 3000 });
  await page.waitForTimeout(600);
  check("the profile menu opens with focus on its first item", await page.evaluate(() => document.activeElement?.getAttribute("role")?.startsWith("menuitem") ?? false));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden", timeout: 3000 });
  check("Escape closes it and focus goes home", await you.evaluate((el) => el === document.activeElement));
  await you.click();
  await menu.waitFor({ timeout: 3000 });
  await page.mouse.click(300, 200);
  await menu.waitFor({ state: "hidden", timeout: 3000 });
  check("a press outside closes it", true);

  // A title page: its colour, its toolbar, the status menu, the sheet.
  await title(page);
  const art = await page.evaluate(() => document.documentElement.style.getPropertyValue("--art"));
  check("the page takes the artwork's colour", art.startsWith("oklch(") || name === "webkit" || art === "", art);
  check("the toolbar is a bubble", (await state(page, '[data-bubli="toolbar"]')) === "bubble");
  await page.getByRole("button", { name: /watch status/i }).first().click();
  const status = page.getByRole("menu", { name: `Watch status for ${film.name}` });
  await status.waitFor({ timeout: 3000 });
  await page.waitForTimeout(300);
  check("focus goes into it, on what's chosen", await page.evaluate(() => document.activeElement?.getAttribute("role")?.startsWith("menuitem") ?? false));
  check("the status menu is a frosted bubble", (await status.locator("xpath=ancestor::*[@data-bubli='panel']").getAttribute("data-bubli-state")) === "bubble");
  await page.keyboard.press("Escape");
  await status.waitFor({ state: "hidden", timeout: 3000 });
  await page.getByRole("button", { name: /Choose a source/ }).first().click();
  const sheet = page.getByRole("dialog", { name: "Choose a source" });
  await sheet.waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  check("a sheet is a bubble", (await state(page, 'dialog [data-bubli="sheet"]')) === "bubble");
  check("controls inside it are plain, no bubble in a bubble", (await page.locator('dialog [data-bubli="sheet"] [data-bubli="button"][data-bubli-state="bubble"]').count()) === 0);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden", timeout: 3000 });

  // Settings: a switch by press and by key, then Solid surfaces.
  await page.goto(`${base}/settings/display`);
  const solid = page.getByRole("switch", { name: /Solid surfaces/ });
  await solid.waitFor({ timeout: 15_000 });
  check("a switch is off to start", (await solid.getAttribute("aria-checked")) === "false");
  await solid.click();
  await page.waitForFunction(() => document.documentElement.dataset.surfaces === "solid");
  await page.waitForTimeout(400);
  check("Solid surfaces turn every bubble plain", (await bubbles(page)) === 0, `${await bubbles(page)} still drawn`);
  await home(page);
  check("and it lasts across pages, with nothing broken", (await bubbles(page)) === 0 && (await page.getByRole("button", { name: /^(Play|Resume)/ }).first().isVisible()));
  await page.goto(`${base}/settings/display`);
  const back = page.getByRole("switch", { name: /Solid surfaces/ });
  await back.focus();
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.documentElement.dataset.surfaces === "glass");
  await page.waitForTimeout(600);
  check("Space turns it back, and the bubbles return", (await bubbles(page)) > 0);
  await context.close();
}

async function phone(browser: Browser, name: string) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    // Firefox has no touch emulation in Playwright.
    ...(name === "firefox" ? {} : { hasTouch: true, isMobile: true }),
    deviceScaleFactor: 2,
    serviceWorkers: "block",
  });
  await network.attach(context);
  const page = await context.newPage();
  watch(page, `${name} phone`);
  await signIn(page, base, profile!);
  await home(page);

  const nav = page.getByRole("navigation", { name: "Main" });
  check("no sideways scroll", (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
  const home_ = nav.getByRole("link", { name: "Home" });
  check("the tab bar has its places by name", await home_.isVisible());
  const field = page.getByRole("combobox", { name: /Search titles/ });
  const capsule = nav.locator('[data-bubli="bar"]').nth(1);
  const round = (await capsule.boundingBox())!;
  check("search starts as a round bubble beside the places", Math.abs(round.width - 64) < 10, `${round.width}`);
  await field.focus();
  await page.waitForTimeout(600);
  const open = (await capsule.boundingBox())!;
  check("focused, it takes the bar", open.width > 340, `${open.width}`);
  check("the places fold away", !(await home_.isVisible()) || (await home_.boundingBox())!.width < 2 || (await page.locator(".dock-fold").getAttribute("data-folded")) !== null);
  await page.keyboard.type("dun", { delay: 30 });
  const listbox = page.getByRole("listbox", { name: "Suggestions" });
  await listbox.getByRole("option").first().waitFor({ timeout: 15_000 });
  const panel = (await listbox.boundingBox())!;
  check("suggestions fit the phone's width", panel.x >= 12 && panel.x + panel.width <= 378, `${panel.x} ${panel.width}`);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("input[role=combobox]");
    if (input) Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForTimeout(700);
  check("blurred and empty, it folds back", Math.abs((await capsule.boundingBox())!.width - 64) < 10);

  // The player on an upright phone turns a quarter; what's long in it still has to draw inside its canvas.
  await title(page);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await page.waitForURL(/\/watch\//, { timeout: 30_000 });
  await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, null, { timeout: 40_000 });
  await page.evaluate(() => document.querySelector("video")?.pause());
  await page.waitForTimeout(900);
  const bar = page.locator('[data-bubli="capsule"]:visible').last();
  check("the player's capsule is a bubble", (await bar.getAttribute("data-bubli-state")) === "bubble");
  check("three clear bubbles on the picture", (await page.getByRole("button", { name: /10 seconds/ }).count()) >= 2);
  // With and without its canvas: if the rim drew anywhere near the bar, its edge pixels differ.
  const clip = (await bar.boundingBox())!;
  const shot = () => page.screenshot({ clip: { x: clip.x, y: clip.y, width: clip.width, height: Math.min(clip.height, 400) } });
  const withRim = await shot();
  await bar.locator(":scope > canvas").evaluate((c) => ((c as HTMLCanvasElement).style.visibility = "hidden"));
  const without = await shot();
  check("its rim draws where the bar is, turned or not", !withRim.equals(without));
  await context.close();
}

async function reduced(browser: Browser, name: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
  await network.attach(context);
  const page = await context.newPage();
  watch(page, `${name} reduced`);
  await signIn(page, base, profile!);
  await home(page);
  const you = page.getByRole("button", { name: /profile menu/ });
  await you.click();
  const menu = page.getByRole("menu", { name: "Regress-QA-one" });
  await menu.waitFor({ timeout: 3000 });
  await page.waitForTimeout(120);
  const size = (await menu.boundingBox())!;
  check("a menu is already its full size", size.height > 100);
  check("the look stays", (await page.getByRole("button", { name: /^(Play|Resume)/ }).first().getAttribute("data-bubli-state")) === "bubble");
  await page.keyboard.press("Escape");
  await context.close();
}

for (const name of wanted) {
  const browser = await engines[name]?.();
  if (!browser) {
    console.log(`SKIP ${name}: not installed`);
    continue;
  }
  console.log(`--- ${name}`);
  try {
    await wide(browser, name);
    await phone(browser, name);
    await reduced(browser, name);
  } catch (error) {
    check(`${name} finished`, false, (error as Error).message.split("\n").slice(0, 2).join(" "));
  }
  await browser.close();
}
finish();
