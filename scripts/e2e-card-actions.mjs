// Save and rate from a poster: hover shows the buttons, saving updates the badge, removing from Plan to watch
// offers Undo and Undo puts it back, keyboard focus shows them too, and touch screens never see them.
// Use a disposable dev profile named CardActions-*. Removes its test save and rating on success.
// Usage: node scripts/e2e-card-actions.mjs <base> <profile> <password> <screenshotDir>
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const [base, name, pw, outDir] = process.argv.slice(2);
if (!base || !name?.startsWith("CardActions-") || !pw || !outDir)
  throw new Error("Pass a base URL, disposable CardActions-* dev profile, password, and screenshot directory");
await mkdir(outDir, { recursive: true });
const QUERY = "dune part two";
const TITLE = "Dune: Part Two";
const br = await chromium.launch({ channel: "chrome" });
try {
const errors = [];
const check = (ok, what) => {
  console.log(ok ? "ok  " : "FAIL", what);
  if (!ok) process.exitCode = 1;
};

async function open(options) {
  const ctx = await br.newContext(options);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { errors.push(String(e).slice(0, 300)); console.error(e); });
  page.on("console", (m) => { if (m.type() === "error") console.error(m.text().slice(0, 500)); });
  await page.goto(base);
  await page.getByRole("button", { name }).click();
  await page.fill("#password", pw);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).waitFor();
  return page;
}
const card = (page) => page.locator("main li").filter({ hasText: TITLE }).first();
const opacity = (loc) => loc.evaluate((el) => getComputedStyle(el.closest("[class*='aspect-2/3']")).opacity);

const page = await open({ viewport: { width: 1280, height: 800 } });
await page.goto(`${base}/search?q=${encodeURIComponent(QUERY)}`);
await card(page).waitFor({ timeout: 30000 });
const save = card(page).getByRole("button", { name: /Plan to watch$/ });
const rate = card(page).getByRole("button", { name: /^(Rate this|Your rating)/ });
await page.waitForFunction(() => [...document.querySelectorAll('main button[aria-busy]')].every(b => b.getAttribute('aria-busy') === 'false'));

// Start clean: not saved, not rated.
await card(page).hover();
if ((await save.getAttribute("aria-label")) === "Remove from Plan to watch") await save.click();
if ((await rate.getAttribute("aria-label")).startsWith("Your rating")) {
  await rate.click();
  await card(page).locator("[role=group] [aria-pressed=true]").click();
  await card(page).getByRole("button", { name: "Rate this" }).waitFor();
}
check((await opacity(save)) === "1", "hover shows the buttons");
await page.mouse.move(5, 5);
check((await opacity(save)) === "0", "moving away hides them");

await card(page).hover();
await save.click();
await card(page).getByRole("button", { name: "Remove from Plan to watch" }).waitFor();
check(await card(page).getByText("In Plan to watch").isVisible(), "saving shows the In Plan to watch badge");

await rate.click();
await card(page).getByRole("button", { name: "I like this", exact: true }).click();
await card(page).getByRole("button", { name: "Your rating: I like this. Change it" }).waitFor();
check(true, "rating from the card");
check(await rate.evaluate(el => el === document.activeElement), "choosing a rating returns focus to its button");
await page.screenshot({ path: `${outDir}/card-saved-rated.png` });

// Keyboard: Tab from the poster's link lands on the buttons and shows them.
await page.mouse.move(5, 5);
await card(page).getByRole("link").focus();
await page.keyboard.press("Tab");
check((await opacity(save)) === "1", "keyboard focus shows the buttons");
check(await save.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), "Tab reaches Save with visible focus");
await page.keyboard.press("Tab");
await page.keyboard.press("Enter");
await card(page).getByRole("group", { name: "Rate", exact: true }).waitFor();
await page.keyboard.press("Escape");
check(await rate.evaluate(el => el === document.activeElement && el.getAttribute('aria-expanded') === 'false'), "Escape closes ratings and restores focus");

// Plan to watch: removing makes the card leave, Undo brings it back.
await page.goto(`${base}/library`);
await card(page).waitFor({ timeout: 20000 });
await card(page).hover();
await card(page).getByRole("button", { name: "Remove from Plan to watch" }).click();
await page.getByText(`Removed ${TITLE} from Plan to watch`).waitFor();
check((await card(page).count()) === 0, "removed card leaves Plan to watch");
await page.getByRole("button", { name: "Undo" }).click();
await card(page).waitFor({ timeout: 10000 });
check(true, "Undo puts it back");
await page.reload();
await card(page).waitFor({ timeout: 10000 });
check(true, "Undo persists after reload");
await page.screenshot({ path: `${outDir}/card-undo.png` });

// Clean up.
await card(page).hover();
await card(page).getByRole("button", { name: /^Your rating/ }).click();
await card(page).getByRole("button", { name: "I like this", exact: true }).click();
await card(page).getByRole("button", { name: "Rate this" }).waitFor();
await card(page).getByRole("button", { name: "Remove from Plan to watch" }).click();
await page.waitForTimeout(1500);

// Touch: no hover, so the buttons stay hidden and can't be tapped by accident; a tap opens the title.
const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await phone.goto(`${base}/search?q=${encodeURIComponent(QUERY)}`);
await card(phone).waitFor({ timeout: 30000 });
const phoneSave = card(phone).getByRole("button", { name: /Plan to watch$/ });
check((await opacity(phoneSave)) === "0", "touch: buttons hidden");
const box = await phoneSave.boundingBox();
await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
await phone.waitForURL(/\/title\//, { timeout: 10000 });
check(true, "touch: tapping where the button sits opens the title");
await phone.getByRole("heading", { name: TITLE, exact: true }).waitFor({ timeout: 30000 });
check(await phone.getByRole("button", { name: "Add to Plan to watch", exact: true }).first().isVisible(), "touch: title page retains Save");

await page.goto(base);
const homeCard = page.locator('main [class~="group/card"]').first();
await homeCard.waitFor({ timeout: 30000 });
await homeCard.hover();
check((await opacity(homeCard.getByRole("button", { name: /Plan to watch$/ }))) === "1", "Home rails show shared hover actions");
await page.goto(`${base}/title/movie/tt15239678`);
const related = page.locator('main [class~="group/card"]').first();
await related.waitFor({ timeout: 30000 });
await related.hover();
check((await opacity(related.getByRole("button", { name: /Plan to watch$/ }))) === "1", "More like this shows shared hover actions");

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await br.close();
}
