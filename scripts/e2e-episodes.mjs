// Episodes in the player: the capsule's Episodes button and its panel (current episode in view, seasons, focus
// in and back, Escape, E), picking an episode, Shift+N, and the controls fitting from 360px to wide screens
// with Episodes folded into More where there's no room. Plays real TorBox streams on a disposable dev profile.
// Usage: node scripts/e2e-episodes.mjs <base> <profile> <password> <screenshotDir>
import { chromium } from "playwright-core";

const [base, profile, pw, outDir] = process.argv.slice(2);
if (!base || !profile || !pw || !outDir) throw new Error("Usage: e2e-episodes.mjs <base> <profile> <password> <screenshotDir>");
const SHOW = "/title/series/tt0903747"; // Breaking Bad: five seasons
const br = await chromium.launch({ channel: "chrome" });
const errors = [];
let failed = false;
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed = true;
};

const page = await (await br.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
await page.goto(base);
await page.getByRole("button", { name: profile, exact: true }).click();
await page.fill("#password", pw);
await page.keyboard.press("Enter");
await page.getByRole("link", { name: "Krida home" }).waitFor();
await page.goto(base + SHOW);
await page.getByRole("button", { name: /^Play S1 E2,/ }).click();

const episodesButton = page.getByRole("button", { name: "Episodes (E)" });
const panel = page.getByRole("complementary", { name: "Episodes" });
/** Wakes the controls, which hide after a few seconds without the pointer moving. */
const wake = async () => {
  await page.mouse.move(400, 300);
  await page.mouse.move(420, 320);
};
const playing = async (label) => {
  await page.waitForFunction((l) => document.title.includes(l), label, { timeout: 120_000 });
  await episodesButton.waitFor({ state: "attached", timeout: 120_000 });
  await wake();
};

await playing("S1 E2");
check(await episodesButton.isVisible(), "1280: Episodes sits in the capsule");

// Opening: the episode on now is in view, marked, and can't be picked again.
await episodesButton.click();
await panel.waitFor();
const now = panel.getByRole("listitem").filter({ hasText: "Watching now" });
await now.waitFor();
check(await now.isVisible(), "the current episode is in view");
check(await now.getByRole("button").isDisabled(), "the current episode can't be picked again");
check((await panel.getByRole("tab").count()) >= 5, "seasons are tabs");
check((await panel.getByRole("tab", { selected: true }).textContent()) === "Season 1", "the season on now is selected");
check(await episodesButton.getAttribute("aria-pressed") === "true", "the button shows the panel is open");
await page.screenshot({ path: `${outDir}/episodes-open.png` });

// Closing gives focus back.
await page.keyboard.press("Escape");
await panel.waitFor({ state: "detached" });
check(await episodesButton.evaluate((el) => el === document.activeElement), "Escape closes and focus returns to Episodes");

// From the keyboard, focus goes in, to the next episode.
await wake();
await episodesButton.focus();
await page.keyboard.press("Enter");
await panel.waitFor();
await page.waitForTimeout(300);
const focused = await page.evaluate(() => document.activeElement?.textContent ?? "");
check(/^\s*3\./.test(focused), `keyboard focus lands on the next episode (${focused.slice(0, 40)})`);
await panel.getByRole("button", { name: "Close" }).click();
await panel.waitFor({ state: "detached" });

// E toggles it.
await page.locator("video").focus();
await page.keyboard.press("e");
await panel.waitFor();
await page.keyboard.press("e");
await panel.waitFor({ state: "detached" });
check(true, "E opens and closes Episodes");

// Picking another episode: it opens to Play now, starts, and the panel gets out of the way.
await wake();
await episodesButton.click();
const first = panel.getByRole("listitem").filter({ hasText: "Pilot" });
await first.getByRole("button").first().click();
check(await first.getByRole("button", { name: /Play now/ }).isVisible(), "an episode opens to Play now");
check(await first.getByRole("button", { name: "Play after this" }).isVisible(), "and Play after this");
await page.screenshot({ path: `${outDir}/episodes-picked.png` });
await first.getByRole("button", { name: /Play now/ }).click();
await panel.waitFor({ state: "detached" });
check(true, "Play now closes the panel");
await playing("S1 E1");
check(true, "S1 E1 plays");

// Shift+N moves on to the next one.
await page.locator("video").focus();
await page.keyboard.press("Shift+N");
await playing("S1 E2");
check(true, "Shift+N plays S1 E2");

// The controls fit at every width, with and without the panel; below 672px Episodes is in More.
for (const [width, height] of [
  [360, 740],
  [390, 844],
  [600, 800],
  [700, 800],
  [800, 800],
  [1024, 768],
  [1280, 800],
]) {
  await page.setViewportSize({ width, height });
  for (const open of width >= 768 ? [false, true] : [false]) {
    if (open) {
      await wake();
      await episodesButton.click();
      await panel.waitFor();
    }
    await wake();
    await page.waitForTimeout(250);
    const fit = await page.evaluate(() => {
      const caps = [...document.querySelectorAll(".refract.rounded-full")].filter((el) => el.querySelector("button"));
      const [left, right] = caps.map((el) => el.getBoundingClientRect());
      return { left: left?.right, right: right?.left, rightEdge: right?.right, width: innerWidth };
    });
    const fits = fit.left !== undefined && fit.right - fit.left >= 8 && fit.rightEdge <= fit.width;
    check(fits, `${width}px${open ? " with the panel" : ""}: capsules fit (${JSON.stringify(fit)})`);
    const inCapsule = await episodesButton.isVisible();
    if (!open) check(inCapsule === width >= 720, `${width}px: Episodes ${inCapsule ? "in the capsule" : "in More"}`);
    if (open) {
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "detached" });
    }
  }
  if (width === 390) {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Episodes" }).click();
    await panel.waitFor();
    check(await panel.getByRole("listitem").filter({ hasText: "Watching now" }).isVisible(), "phone: More → Episodes opens the list");
    await page.screenshot({ path: `${outDir}/episodes-phone.png` });
    await panel.getByRole("button", { name: "Close" }).click();
    await panel.waitFor({ state: "detached" });
  }
}

check(errors.length === 0, `no page errors ${errors.length ? JSON.stringify(errors) : ""}`);
await br.close();
process.exit(failed ? 1 : 0);
