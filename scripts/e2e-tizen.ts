// Drive the Samsung widget against the local QA site. Only the TV's native APIs are simulated.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { launchBrowser } from "./lib/browser.ts";
import { baseUrl, qaProfiles, signIn } from "./lib/qa.ts";

const base = baseUrl();
const [profile] = qaProfiles([undefined]);
const out = ".artifacts/tizen";
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
try {
  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  tv.on("pageerror", (err) => errors.push(err.message));
  tv.setDefaultTimeout(15000);
  const native = { keys: [] as string[], launched: [] as string[] };
  await tv.exposeFunction("registered", (key: string) => native.keys.push(key));
  await tv.exposeFunction("launched", (id: string) => native.launched.push(id));
  await tv.addInitScript(() => {
    if (parent !== window) return;
    Object.assign(window, { tizen: {
      tvinputdevice: { getKey: (key: string) => key, registerKey: (window as any).registered },
      application: {
        getAppsInfo: (success: (apps: object[]) => void) => success([{ name: "YouTube", id: "stock" }, { name: "TizenBrewNextGeneration", id: "brew" }]),
        launch: (window as any).launched,
      },
    } });
  });
  const widget = new URL("../tizen/index.html", import.meta.url);
  await tv.route("**/widget.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: readFileSync(new URL("./widget.js", widget), "utf8").replace("https://krida-tv.vercel.app", base),
  }));
  await tv.goto(widget.href);
  const page = tv.frameLocator("iframe");
  const press = (key: string) => tv.keyboard.press(key);
  const back = () => page.locator("body").dispatchEvent("keydown", { keyCode: 10009, bubbles: true });
  const capture = async (name: string) => {
    await tv.waitForTimeout(400);
    await tv.screenshot({ path: out + "/" + name + ".png" });
    writeFileSync(out + "/" + name + ".yml", await page.locator("body").ariaSnapshot());
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button(profile.name).waitFor();
  await capture("profiles");
  assert.equal(await button(profile.name).evaluate(el => el.matches(":focus")), true);
  await press("ArrowRight");
  await press("ArrowRight");
  await press("Enter");
  await button("Sign in to Krida").waitFor();
  await press("ArrowRight");
  await press("Enter");
  await button("Open YouTube").waitFor();
  await press("Enter");
  await tv.waitForTimeout(200);
  assert.deepEqual(native.launched, ["brew"]);
  assert.deepEqual(native.keys, ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaRewind", "MediaFastForward", "Caption"]);
  await back();
  await button("Sign in to Krida").waitFor();
  await back();
  await button("Guest").waitFor();
  await press("ArrowLeft");
  await press("ArrowLeft");
  assert.equal(await button(profile.name).evaluate(el => el.matches(":focus")), true);
  await press("Enter");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill(profile.password);
  await press("Enter");
  await button("Open Krida").waitFor();
  await capture("apps");
  await press("Enter");
  await page.getByText("Continue watching").first().waitFor();
  await press("Escape");
  await button("Open Krida").waitFor();
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await signIn(phone, base, profile);
  await phone.getByRole("link", { name: "Control TV" }).waitFor();
  await phone.screenshot({ path: out + "/phone-home.png" });
  await phone.getByRole("link", { name: "Control TV" }).tap();
  const picker = phone.getByRole("combobox", { name: "Choose TV" });
  await phone.getByRole("heading", { name: "Samsung TV" }).or(picker).first().waitFor();
  if (await picker.count()) {
    const option = picker.locator("option").filter({ hasText: "Samsung TV" }).first();
    await picker.selectOption({ label: await option.innerText() });
  }
  await phone.getByRole("heading", { name: "Samsung TV" }).waitFor();
  await phone.screenshot({ path: out + "/phone.png" });
  await phone.getByRole("button", { name: "OK", exact: true }).tap();
  await page.getByText("Continue watching").first().waitFor();
  await phone.getByLabel("Search on TV").fill("Dune");
  await phone.getByRole("button", { name: "Send search to TV" }).tap();
  const results = page.getByLabel("Search titles, people, genres and languages");
  await results.waitFor();
  assert.equal(await results.inputValue(), "Dune");
  await page.getByRole("link", { name: profile.name, exact: true }).click();
  await page.locator('a[href="/settings/pin"]:visible').first().click();
  await page.locator("#pin").fill("2580");
  await press("Enter");
  await page.getByRole("button", { name: "Change PIN" }).waitFor();
  await phone.getByRole("button", { name: "Home", exact: true }).tap();
  await button("Open Krida").waitFor();
  await press("ArrowUp");
  await press("Enter");
  await button("Guest").waitFor();
  assert.equal(await page.getByText("Continue watching").count(), 0);
  await button(profile.name).click();
  await page.getByRole("group", { name: "PIN pad" }).waitFor();
  for (const digit of "2580") await press(digit);
  await button("Open Krida").waitFor();
  await phone.goto(base + "/title/series/tt0903747");
  await phone.getByRole("button", { name: "Play on TV" }).tap();
  const player = tv.frames().find(frame => frame.url().startsWith(base + "/"))!;
  await player.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 1, null, { timeout: 30000 });
  const media = (code: number) => page.locator("body").dispatchEvent("keydown", { keyCode: code, bubbles: true });
  await media(19);
  await player.waitForFunction(() => document.querySelector("video")?.paused);
  const pausedAt = await page.locator("video").first().evaluate(v => (v as HTMLVideoElement).currentTime);
  await media(417);
  await player.waitForFunction(at => document.querySelector("video")!.currentTime > at + 8, pausedAt);
  await media(415);
  await player.waitForFunction(() => document.querySelector("video")?.paused === false);
  assert.deepEqual(errors, []);
  console.log("PASS Samsung widget, Guest, YouTube launch request, Back, phone search, OK, Home, sign-out, PIN, Play on TV and media keys");
} finally {
  await browser.close();
}
