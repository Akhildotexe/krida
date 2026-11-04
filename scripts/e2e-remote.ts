// The phone as the TV's remote, with two browsers on one profile: a TV (960×540, with a stand-in for the TV app's
// bridge, so the page takes the remote as it does in app 1.7) and a phone (390×844, touch). Settings on the phone
// offers TV remote once the TV is on; the pad moves the TV's focus row by row and OK opens the title; Home goes Home;
// Play on TV on a phone's title page starts it on the TV; while it plays the phone shows it, and pause and +10 s
// reach the TV's video. Needs the QA app (npm run qa -- up), whose stand-in providers play a one-minute video.
// Usage: node scripts/e2e-remote.ts [base] [profile] [outDir]
import { mkdir } from "node:fs/promises";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, checks, qaProfiles, signIn } from "./lib/qa.ts";

const [baseArg, name, out = ".artifacts/remote"] = process.argv.slice(2);
const base = baseUrl(baseArg);
const [profile] = qaProfiles([name]);
await mkdir(out, { recursive: true });

const browser = await launchBrowser();
try {
  const tvContext = await browser.newContext({ viewport: { width: 960, height: 540 } });
  await tvContext.addInitScript(() => {
    const bridge: Record<string, unknown> = {
      isTv: () => true,
      tvApps: () => '["youtube","settings"]',
      takeRemote: () => {},
      insets: () => '{"top":0,"right":0,"bottom":0,"left":0}',
      getBrightness: () => 1,
      getVolume: () => 1,
      setVolume: (v: number) => v,
      canPictureInPicture: () => false,
      version: () => "1.8",
      notes: () => "",
      updateStatus: () => JSON.stringify({ state: "idle", version: null, notes: "" }),
    };
    (window as { KridaAndroid?: unknown }).KridaAndroid = new Proxy(bridge, { get: (t, k: string) => (k in t ? t[k] : () => {}) });
  });
  const tv = await tvContext.newPage();
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  const { check, finish, watch } = checks(tv);
  watch(phone, "phone");

  /** What has focus on the TV: its name, the row it's in, and the page. */
  const onTv = () =>
    tv.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const row = el.closest("section")?.querySelector("h2")?.textContent?.trim() ?? "";
      return { label: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim(), row, path: location.pathname };
    });
  /** Taps a button on the phone and waits for the TV to change. */
  const tap = async (label: string) => {
    const before = JSON.stringify(await onTv());
    await phone.getByRole("button", { name: label, exact: true }).tap();
    for (let i = 0; i < 40 && JSON.stringify(await onTv()) === before; i++) await tv.waitForTimeout(100);
    return onTv();
  };

  await signIn(tv, base, profile);
  await tv.goto(`${base}/`);
  await tv.getByText("Continue watching").first().waitFor();
  await tv.waitForTimeout(3000);
  await signIn(phone, base, profile);
  await phone.goto(`${base}/settings`);
  const entry = phone.getByRole("link", { name: /TV remote/ });
  await entry.waitFor({ timeout: 20_000 }).catch(() => {});
  check("Settings on the phone offers TV remote while the TV is on", (await entry.count()) === 1);
  await phone.screenshot({ path: `${out}/phone-settings.png` });
  await entry.tap();
  await phone.getByRole("group", { name: "Move around the TV" }).waitFor();
  await phone.screenshot({ path: `${out}/phone-remote.png` });

  const first = await tap("Down");
  check("Down on the phone moves the TV to the first row", first.row === "Continue watching", first.row);
  const second = await tap("Down");
  check("the next Down moves it to the next row", second.row !== first.row && second.row !== "", second.row);
  const right = await tap("Right");
  check("Right moves along that row", right.row === second.row && right.label !== second.label, right.label);
  await tap("Left");
  await phone.getByRole("button", { name: "OK", exact: true }).tap();
  await tv.waitForURL(/\/title\//, { timeout: 10_000 }).catch(() => {});
  check("OK opens what's focused on the TV", tv.url().includes("/title/"), tv.url());
  await tv.getByRole("button", { name: /^(Play|Resume)/ }).first().waitFor();
  await phone.getByRole("button", { name: "Home", exact: true }).tap();
  await tv.waitForURL((url) => url.pathname === "/", { timeout: 10_000 }).catch(() => {});
  check("Home goes to the TV's Home", new URL(tv.url()).pathname === "/", tv.url());

  await phone.goto(`${base}/title/series/tt0903747`);
  const playOnTv = phone.getByRole("button", { name: "Play on TV" });
  await playOnTv.waitFor();
  await phone.screenshot({ path: `${out}/phone-title.png` });
  await playOnTv.tap();
  await tv.waitForURL(/\/watch\//, { timeout: 30_000 }).catch(() => {});
  check("Play on TV starts the title on the TV", tv.url().includes("/watch/"), tv.url());
  await tv.locator("video").waitFor({ timeout: 30_000 });
  await tv.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 1, null, { timeout: 30_000 });

  await phone.goto(`${base}/remote`);
  const header = phone.locator("main header p");
  await phone.waitForFunction(() => document.querySelector("main header p")?.textContent?.startsWith("Watching"), null, { timeout: 20_000 }).catch(() => {});
  check("the phone says what the TV plays", ((await header.textContent()) ?? "").startsWith("Watching Breaking Bad"), (await header.textContent()) ?? "");
  await phone.screenshot({ path: `${out}/phone-watching.png` });
  const video = () => tv.evaluate(() => ({ paused: document.querySelector("video")!.paused, at: document.querySelector("video")!.currentTime }));
  await phone.getByRole("button", { name: "Pause", exact: true }).tap();
  await tv.waitForFunction(() => document.querySelector("video")?.paused, null, { timeout: 5_000 }).catch(() => {});
  const paused = await video();
  check("Pause on the phone pauses the TV", paused.paused);
  await phone.getByRole("button", { name: "Forward 10 seconds", exact: true }).tap();
  await tv.waitForFunction((at) => (document.querySelector("video")?.currentTime ?? 0) > at + 8, paused.at, { timeout: 5_000 }).catch(() => {});
  const skipped = await video();
  check("+10 on the phone skips the TV's film 10 seconds", Math.round(skipped.at - paused.at) === 10, `${paused.at.toFixed(1)} → ${skipped.at.toFixed(1)}`);
  finish();
} finally {
  await browser.close();
}
