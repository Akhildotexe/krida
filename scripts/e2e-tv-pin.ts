// A PIN on the TV, driven like a remote: at the TV's 960×540 with `?tv`, only arrows, OK (Enter) and digit keys. The
// profile picker's focused avatar glows; the first sign-in with the password trusts the browser; Settings sets a PIN
// (2580, so the arrows can walk it down the middle column); after signing out, the profile opens the number pad, a
// wrong PIN shakes and says so, and the right one lands on Home. Then the same pad on a computer and a phone, by pointer.
// Needs the QA app (npm run qa -- up). Running it again on the same app is fine: each run starts in a fresh browser.
// Usage: node scripts/e2e-tv-pin.ts [base] [profile] [outDir]
import { mkdir } from "node:fs/promises";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles } from "./lib/qa.ts";

const [baseArg, name, out = ".artifacts/tv-pin"] = process.argv.slice(2);
const base = baseUrl(baseArg);
const [profile] = qaProfiles([name]);
const PIN = "2580";
await mkdir(out, { recursive: true });

const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const { check, finish } = checks(page);
  const tv = (path: string) => `${base}${path}?tv`;
  const focused = () => page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    // The accessible name, near enough: a label, else the last line of text (an avatar's initial comes first).
    const label = el?.getAttribute("aria-label") ?? el?.innerText.trim().split("\n").at(-1) ?? "";
    return { label, id: el?.id ?? "", visible: !!el?.matches(":focus-visible") };
  });
  /** Presses one arrow until focus lands on the control `is` picks, as a person walks a remote; null when it never does. */
  const walk = async (key: string, is: (f: Awaited<ReturnType<typeof focused>>) => boolean, most = 20) => {
    for (let i = 0; i < most; i++) {
      if (is(await focused())) return true;
      await page.keyboard.press(key);
    }
    return is(await focused());
  };
  const gate = page.getByRole("heading", { name: "Who’s watching?" });

  // 1. The picker, focus on the avatar.
  await page.goto(tv("/"), { waitUntil: "domcontentloaded", timeout: 180_000 });
  await gate.waitFor({ timeout: 60_000 });
  await page.keyboard.press("Enter");
  check("OK on the picker focuses a profile", await walk("ArrowRight", (f) => f.label === profile.name, 4), JSON.stringify(await focused()));
  const ring = await page.evaluate(() => {
    const avatar = document.activeElement?.querySelector<HTMLElement>("span[aria-hidden]");
    const style = avatar && getComputedStyle(avatar);
    return style ? `${style.outlineStyle} ${style.outlineWidth} ${style.filter}` : "";
  });
  check("the focused avatar shows a ring and a glow", (await focused()).visible && /^solid 3px drop-shadow/.test(ring), ring);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/gate-focus.png` });

  // 2. The password once: the browser keeps a device token.
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Password" }).waitFor();
  check("the password field takes focus", (await focused()).id === "password");
  await page.keyboard.type(profile.password);
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 60_000 });
  const device = await page.evaluate(() => localStorage.getItem("krida.device"));
  check("a password sign-in stores a device token", /^[0-9a-f]{64}$/.test(device ?? ""), device ?? "none");

  // 3. Settings → PIN, from the remote.
  await page.goto(tv("/settings/pin"));
  await page.getByRole("heading", { level: 1, name: "PIN", exact: true }).waitFor();
  // OK lands on the top bar's Krida home; right from there is the field. (Right from the section list stays in the
  // list: tv.ts keeps sideways moves inside a nav, for the dock.)
  await page.keyboard.press("Enter");
  check("the arrows reach the PIN field", await walk("ArrowRight", (f) => f.id === "pin", 4), JSON.stringify(await focused()));
  await page.keyboard.type(PIN);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Change PIN" }).waitFor();
  check("Settings says the PIN is on", await page.getByText("Your PIN is on. Enter 4 new digits to change it.").isVisible());
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/settings-pin.png` });
  // A toast can take focus (tv.ts lands OK on it), so wait for it to go, as a person would.
  await page.getByText(/^PIN (set|changed)/).waitFor({ state: "detached", timeout: 15_000 });

  // 4. Sign out with the remote: left out of the field, down the list.
  await page.keyboard.press("ArrowLeft");
  check("the arrows reach Sign out", await walk("ArrowDown", (f) => f.label === "Sign out"), JSON.stringify(await focused()));
  await page.keyboard.press("Enter");
  await gate.waitFor();
  check("signing out keeps the device token", (await page.evaluate(() => localStorage.getItem("krida.device"))) === device);

  // 5. Opening Krida on the TV again (signing out leaves the gate on Settings' address, and signing in returns there).
  // The pad: a wrong PIN by the remote's digits, the right one by arrows and OK.
  await page.goto(tv("/"));
  await page.getByRole("button", { name: profile.name, exact: true }).waitFor();
  await page.keyboard.press("Enter");
  check("OK focuses the profile again", await walk("ArrowRight", (f) => f.label === profile.name, 4), JSON.stringify(await focused()));
  await page.keyboard.press("Enter");
  const pad = page.getByRole("group", { name: "PIN pad" });
  await pad.waitFor();
  check("the profile opens the number pad, not the password", (await page.getByRole("textbox", { name: "Password" }).count()) === 0);
  check("the pad starts on 1", (await focused()).label === "1", JSON.stringify(await focused()));
  const keys = await pad.getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? (el as HTMLElement).innerText));
  check("the keys are 1 to 9, then Back, 0, Delete", JSON.stringify(keys) === JSON.stringify(["1", "2", "3", "4", "5", "6", "7", "8", "9", "Switch profile", "0", "Delete"]), keys.join(" "));
  check("the pad fits the TV's screen", await fits(page));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/tv-pin-pad.png` });

  await page.keyboard.type("1111");
  const wrong = page.getByText("Wrong PIN. Try again.");
  await wrong.waitFor();
  check("the dots shake on a wrong PIN", (await page.locator(".shake").count()) === 1);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/tv-pin-wrong.png` });
  check("a wrong PIN leaves focus on the pad", (await focused()).label === "1");

  const steps: [string, string][] = [["ArrowRight", "2"], ["ArrowDown", "5"], ["ArrowDown", "8"], ["ArrowDown", "0"]];
  for (const [arrow, digit] of steps) {
    await page.keyboard.press(arrow);
    check(`${arrow} moves to ${digit}`, (await focused()).label === digit, JSON.stringify(await focused()));
    await page.keyboard.press("Enter");
  }
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 30_000 });
  check("the right PIN lands on Home", new URL(page.url()).pathname === "/", page.url());
  await page.screenshot({ path: `${out}/tv-home.png` });

  // 6. The same pad by pointer, on a computer and a phone.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto(base);
  await page.getByRole("button", { name: profile.name, exact: true }).click();
  await pad.waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/desktop-pin-pad.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  check("the pad fits a phone", await fits(page));
  await page.screenshot({ path: `${out}/phone-pin-pad.png` });
  for (const digit of PIN) await pad.getByRole("button", { name: digit, exact: true }).click();
  await page.getByRole("link", { name: "Krida home" }).first().waitFor({ timeout: 30_000 });
  check("tapping the right PIN signs in on a phone", new URL(page.url()).pathname === "/");

  // 7. A device token the server doesn't know (its devices were cleared): the pad hands over to the password.
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.evaluate(() => localStorage.setItem("krida.device", "f".repeat(64)));
  await page.goto(base);
  await page.getByRole("button", { name: profile.name, exact: true }).click();
  for (const digit of PIN) await pad.getByRole("button", { name: digit, exact: true }).click();
  await page.getByRole("textbox", { name: "Password" }).waitFor();
  check("an unknown device token falls back to the password, saying why",
    await page.getByText("Sign in with your password once on this device to use your PIN").isVisible());
  check("and the browser forgets it", (await page.evaluate(() => localStorage.getItem("krida.device"))) === null);

  finish();
} finally {
  await browser.close();
}

/** Nothing past the screen's edges: no sideways scroll, and the pad's last row on screen. */
async function fits(page: Page) {
  return page.evaluate(() => {
    const keys = [...document.querySelectorAll('[aria-label="PIN pad"] button')];
    const last = keys.at(-1)?.getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && !!last && last.bottom <= innerHeight;
  });
}
