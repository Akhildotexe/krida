// Drive the Samsung widget against the local QA site. Only the TV's native APIs are simulated.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { strFromU8, unzipSync } from "fflate";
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
  const native = { keys: [] as string[], exits: 0 };
  await tv.exposeFunction("registered", (key: string) => native.keys.push(key));
  await tv.exposeFunction("exitWidget", () => native.exits++);
  await tv.addInitScript(() => {
    if (parent !== window) return;
    Object.assign(window, { tizen: {
      tvinputdevice: { getKey: (key: string) => key, registerKey: (window as any).registered },
      application: { getCurrentApplication: () => ({ exit: (window as any).exitWidget }) },
    } });
  });
  // Test the files actually shipped. Tizen can reject inline styles that Chrome accepts on file://.
  execFileSync(process.execPath, ["scripts/tizen.mjs"]);
  const files = unzipSync(readFileSync(out + "/Krida.wgt"));
  const widget = out + "/packaged";
  mkdirSync(widget, { recursive: true });
  for (const name of ["index.html", "widget.js", "widget.css"]) {
    assert.ok(files[name], name + " missing from Krida.wgt");
    const body = strFromU8(files[name])
      .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="style-src 'self'; script-src 'self'; object-src 'none'">`)
      .replace("https://krida-tv.vercel.app", base);
    writeFileSync(widget + "/" + name, body);
  }
  // A deterministic muted clip exercises the real preview decoder without depending on IMDb availability.
  const trailers: string[] = [];
  await tv.route(base + "/api/trailers?*", route => {
    const ids = new URL(route.request().url()).searchParams.get("ids")!.split(",");
    trailers.push(...ids);
    return route.fulfill({ json: ids.map(id => ({ id, files: [{ height: 360, url: base + "/test-trailer.mp4" }], expires: Date.now() + 60000 })) });
  });
  await tv.route(base + "/test-trailer.mp4", route => route.fulfill({ path: ".artifacts/regress/media/test.mp4", contentType: "video/mp4" }));
  await tv.goto(pathToFileURL(widget + "/index.html").href);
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
  for (const width of [1280, 1920, 1280]) {
    const height = width * 9 / 16;
    await tv.setViewportSize({ width, height });
    assert.deepEqual(await tv.locator("iframe").boundingBox(), { x: 0, y: 0, width, height });
    assert.deepEqual(await page.locator("body").evaluate(() => [innerWidth, innerHeight]), [width, height]);
    for (const profile of await page.locator("main li button").all()) {
      const visible = await profile.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0 && r.height > 0;
      });
      assert.equal(visible, true, "Every profile must fit on the TV");
    }
    if (width === 1920) await capture("profiles-uhd");
  }
  console.log("PASS packaged widget fills the TV with inline CSS disabled at 720p and 1080p");
  const shared = (await button("Changal").count()) === 1;
  if (process.argv.includes("--shared-viewers")) assert.equal(shared, true);
  assert.equal(await button(profile.name).evaluate(el => el.matches(":focus")), true);
  await press("ArrowRight");
  if (shared) {
    await press("ArrowRight");
    await press("Enter");
    await page.getByText(/Use a personal profile and password/).waitFor();
    await press("ArrowRight");
    assert.equal(await button("Guest").evaluate(el => el.matches(":focus")), true);
    await press("Enter");
    await page.getByText(/Use a personal profile and password/).waitFor();
    await press("ArrowLeft");
    await press("ArrowLeft");
  }
  assert.deepEqual(native.keys, ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaRewind", "MediaFastForward", "Caption"]);
  await press("ArrowLeft");
  assert.equal(await button(profile.name).evaluate(el => el.matches(":focus")), true);
  await press("Enter");
  const password = page.getByLabel("Password", { exact: true });
  await password.waitFor();
  for (const height of [1080, 540]) {
    await tv.setViewportSize({ width: 1920, height });
    await capture(height === 540 ? "keyboard-after" : "password-after");
    const field = (await password.boundingBox())!;
    assert.equal(field.width >= 670 && field.height >= 90 && field.y + field.height < 540, true);
  }
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await password.fill(profile.password);
  await press("Enter");
  const home = page.getByRole("heading", { name: "Continue watching", exact: true });
  await home.waitFor();
  assert.equal(await button("YouTube").count(), 0);
  const card = page.locator("[data-tv-start]:focus");
  const resume = page.getByRole("region", { name: "Continue watching" }).locator("[data-tv-start]:focus");
  await resume.waitFor();
  await page.locator(".tv-shelves section:nth-child(2)").waitFor();
  await capture("home");
  await press("ArrowUp");
  await button("Resume").and(page.locator(":focus")).waitFor();
  await press("ArrowDown");
  await resume.waitFor();
  for (const width of [1920, 1280]) {
    await tv.setViewportSize({ width, height: width * 9 / 16 });
    await capture(width === 1920 ? "row-after" : "row-720");
    const box = (await resume.boundingBox())!;
    assert.equal(box.y > 0 && box.y + box.height <= width * 9 / 16 * 0.96, true, "The whole Continue watching card must be visible");
    const nav = (await page.locator('.tv-tabs [href="/"]').boundingBox())!;
    assert.equal(nav.height >= width * 0.035 && nav.y > 0, true);
    assert.equal((await page.locator(".tv-tabs").boundingBox())!.width, width);
    const strips = page.locator(".tv-strip");
    assert.equal(await strips.count(), 2);
    assert.equal(await strips.first().locator("button").count(), 4);
    for (const strip of await strips.all()) {
      const bounds = (await strip.boundingBox())!;
      assert.equal(bounds.y + bounds.height <= width * 9 / 16 * 0.96, true, "Both rows fit above the TV safe edge");
    }
    assert.match(await resume.innerText(), /S1 E2.+15 min left/);
    assert.equal(await resume.locator(".tv-progress > span").evaluate(el => (el as HTMLElement).style.width), "40%");
    assert.equal(await page.locator(".tv-cue:visible").count(), 1);
  }
  await press("ArrowLeft");
  await page.locator('.tv-tabs [href="/"]:focus').waitFor();
  await capture("nav-after");
  await press("ArrowLeft");
  await page.locator('.tv-tabs [href="/search"]:focus').waitFor();
  await press("ArrowDown");
  await resume.waitFor();
  const selected = () => page.locator("[data-tv-home] h1").getAttribute("aria-label");
  const initial = await selected();
  const originalX = (await card.boundingBox())!.x;
  const originalArt = await page.locator(".tv-strip img").elementHandles();
  await press("ArrowRight");
  const moved = await selected();
  assert.notEqual(initial, moved);
  assert.equal(await card.getAttribute("aria-label"), "Resume " + moved);
  await capture("next-card");
  assert.equal((await card.boundingBox())!.x > originalX + 200, true, "Right moves across the visible artwork");
  await page.locator(".tv-shelves section:nth-child(2)").waitFor();
  await press("ArrowDown");
  await card.waitFor();
  const second = await selected();
  assert.equal((await card.boundingBox())!.y > 480, true);
  for (const img of originalArt) assert.equal(await img.evaluate(el => el.isConnected), true, "Browsing visible cards keeps the same artwork");
  await press("ArrowRight");
  const other = await selected();
  assert.notEqual(second, other);
  await capture("lower-after");
  await press("ArrowUp");
  await resume.waitFor();
  assert.equal(await selected(), moved);
  await press("ArrowDown");
  assert.equal(await selected(), other);
  await back();
  await page.getByRole("heading", { name: second!, exact: true }).waitFor();
  assert.equal(await selected(), second);
  await back();
  await resume.waitFor();
  assert.equal(await selected(), initial);
  const clip = page.locator(".tv-scene video");
  await clip.waitFor({ state: "attached" });
  const frame = tv.frames().find(f => f.url().startsWith(base + "/"))!;
  await frame.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 0);
  assert.equal(await clip.evaluate(v => (v as HTMLVideoElement).muted), true);
  const beforeSwipe = trailers.length;
  for (let i = 0; i < 5; i++) await press("ArrowRight");
  assert.equal(await clip.count(), 0);
  assert.equal(trailers.length, beforeSwipe);
  await back();
  await page.getByRole("heading", { name: initial!, exact: true }).waitFor();
  assert.equal(await selected(), initial);
  console.log("PASS preview plays muted and stops on the first move, fast browsing starts no trailer");
  const jumpPage = (code: number) => card.dispatchEvent("keydown", { keyCode: code, bubbles: true });
  await jumpPage(417);
  assert.equal(await page.locator(".tv-shelves header span").innerText(), "5 / 8");
  await jumpPage(417);
  assert.equal(await page.locator(".tv-shelves header span").innerText(), "8 / 8");
  assert.equal(await page.locator(".tv-strip").first().locator("button").count(), 4);
  await capture("last-card");
  await jumpPage(412);
  assert.equal(await page.locator(".tv-shelves header span").innerText(), "4 / 8");
  await back();
  assert.equal(await selected(), initial);
  console.log("PASS two full rows, resume progress, stable artwork, forward and rewind by page and full last page");
  const returned = (await resume.boundingBox())!;
  assert.equal(returned.y > 0 && returned.y + returned.height <= 720, true);
  console.log("PASS sign-in above keyboard, full focused row, top navigation and return from recommendations");
  await press("ArrowLeft");
  await press("ArrowLeft");
  await press("Enter");
  const letterA = button("A").and(page.locator(":focus"));
  await letterA.waitFor();
  await capture("search-keys");
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "Enter", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowLeft", "Enter",
    "ArrowUp", "ArrowLeft", "Enter", "ArrowUp", "ArrowUp", "ArrowRight", "ArrowRight", "ArrowRight", "Enter"]) await press(key);
  const searchField = page.getByLabel("Search titles, people, genres and languages");
  assert.equal(await searchField.inputValue(), "dune");
  const firstMatch = page.locator('.tv-results a[href="/title/movie/tt1160419"]');
  await firstMatch.waitFor();
  await press("ArrowRight");
  await press("ArrowRight");
  await firstMatch.and(page.locator(":focus")).waitFor();
  await capture("search-results");
  await press("Enter");
  await page.locator("[data-tv-actions] button:focus").first().waitFor();
  assert.equal(await page.locator("[data-tv-actions] button:focus").getAttribute("data-variant"), "primary");
  await capture("title-ready");
  await back();
  await firstMatch.and(page.locator(":focus")).waitFor();
  await back();
  await page.locator(".tv-keys button:focus").waitFor();
  await back();
  await letterA.waitFor();
  assert.equal(await searchField.inputValue(), "");
  await back();
  await home.waitFor();
  console.log("PASS D-pad searches Dune, opens details and restores focus to the same result");

  // Playback unmounts the browsing shell. Check real video progress before Back,
  // then the exact selection including the remembered column on the lower row.
  const playAndReturn = async () => {
    await page.locator(":focus").dispatchEvent("keydown", { keyCode: 10252, bubbles: true, cancelable: true });
    await frame.waitForFunction(() => {
      const video = document.querySelector("video");
      return location.pathname.startsWith("/watch/") && video && !video.paused && video.currentTime > 0;
    }, null, { timeout: 30000 });
    await back();
  };
  await resume.waitFor();
  await press("ArrowDown");
  await press("ArrowRight");
  const pick = await card.getAttribute("aria-label");
  await playAndReturn();
  await card.waitFor();
  assert.equal(await card.getAttribute("aria-label"), pick);
  await back();
  await back();
  await resume.waitFor();
  await press("ArrowLeft");
  await press("ArrowRight");
  await page.locator('.tv-tabs [href="/library"]:focus').waitFor();
  await press("Enter");
  await page.locator('nav[aria-label="Library"] a:focus').waitFor();
  await press("ArrowRight");
  const poster = page.locator('main a[href^="/title/"]:focus');
  await poster.waitFor();
  const savedTitle = await poster.getAttribute("href");
  await capture("library-selected");
  await playAndReturn();
  await poster.waitFor();
  assert.equal(await poster.getAttribute("href"), savedTitle);
  await back();
  await resume.waitFor();
  console.log("PASS Play/Pause from Discover and Library starts playback and Back restores the selection");
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await signIn(phone, base, profile);
  await phone.getByRole("link", { name: "Control TV" }).waitFor();
  await phone.screenshot({ path: out + "/phone-home.png" });
  await phone.getByRole("link", { name: "Control TV" }).tap();
  const picker = phone.getByRole("combobox", { name: "Choose TV" });
  const samsungHeading = phone.getByRole("heading", { name: "Samsung TV" });
  const selectSamsung = async () => {
    await samsungHeading.or(picker).first().waitFor();
    if (await picker.count()) {
      const option = picker.locator("option").filter({ hasText: "Samsung TV" }).first();
      await option.waitFor({ state: "attached" });
      await picker.selectOption({ label: await option.innerText() });
    }
    await samsungHeading.waitFor();
  };
  await selectSamsung();
  await phone.screenshot({ path: out + "/phone.png" });
  await page.getByRole("link", { name: "Search", exact: true }).focus();
  await phone.getByRole("button", { name: "OK", exact: true }).tap();
  await page.getByLabel("Search titles, people, genres and languages").waitFor();
  await phone.getByLabel("Search on TV").fill("Dune");
  await phone.getByRole("button", { name: "Send search to TV" }).tap();
  const results = page.getByLabel("Search titles, people, genres and languages");
  await results.waitFor();
  // Search is already visible. Wait for the phone's command to arrive over the network.
  const player = tv.frames().find(frame => frame.url().startsWith(base + "/"))!;
  await player.waitForFunction(() => new URLSearchParams(location.search).get("q") === "Dune");
  await player.waitForFunction(() => Array.from(document.querySelectorAll("input")).some(input => input.value === "Dune"));
  assert.equal(await results.inputValue(), "Dune");
  await firstMatch.and(page.locator(":focus")).waitFor();
  console.log("PASS phone search focuses the top result for one-press selection");
  await page.getByRole("link", { name: profile.name, exact: true }).click();
  await page.locator('a[href="/settings/pin"]:visible').first().focus();
  await press("Enter");
  await page.locator("#pin").fill("2580");
  await press("Enter");
  await page.getByRole("button", { name: "Change PIN" }).waitFor();
  await phone.getByRole("button", { name: "Home", exact: true }).tap();
  await home.waitFor();
  await back();
  await button(profile.name).waitFor();
  assert.equal(await page.getByText("Continue watching").count(), 0);
  if (shared) {
    await button("Changal").click();
    await page.getByRole("link", { name: "Changal", exact: true }).waitFor();
    await capture("changal");
    await samsungHeading.waitFor({ state: "detached" });
    assert.equal(await page.getByText(/^PIN (set|changed)\./).count(), 0);
    assert.equal(await page.getByText("Continue watching").count(), 0);
    await button("Switch profile").focus();
    await press("Enter");
    await button("Guest").waitFor({ timeout: 4000 }).catch(async error => {
      await capture("switch-failure");
      throw error;
    });
    await button("Guest").click();
    await page.getByRole("link", { name: "Guest", exact: true }).waitFor();
    assert.equal(await button("YouTube").count(), 0);
    await back();
    await button(profile.name).waitFor();
    console.log("PASS trusted Changal and Guest go straight to their own Krida Home");
  }
  await button(profile.name).click();
  await page.getByRole("group", { name: "PIN pad" }).waitFor();
  await capture("pin");
  for (const digit of "2580") await press(digit);
  await home.waitFor();
  // Switching viewers revokes the previous screen ID. Pick the new one before sending a title.
  if (shared) await selectSamsung();
  await phone.goto(base + "/title/series/tt0903747");
  await phone.getByRole("button", { name: "Play on TV" }).tap();
  await player.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 1, null, { timeout: 30000 });
  const media = (code: number) => page.locator("body").dispatchEvent("keydown", { keyCode: code, bubbles: true });
  await media(19);
  await player.waitForFunction(() => document.querySelector("video")?.paused);
  const pausedAt = await page.locator("video").first().evaluate(v => (v as HTMLVideoElement).currentTime);
  await media(417);
  await player.waitForFunction(at => document.querySelector("video")!.currentTime > at + 8, pausedAt);
  await media(415);
  await player.waitForFunction(() => document.querySelector("video")?.paused === false);
  await press("Enter");
  await player.waitForFunction(() => document.querySelector("video")?.paused);
  const position = () => page.locator("video").first().evaluate(v => (v as HTMLVideoElement).currentTime);
  const start = await position();
  const seek = page.locator('[role="slider"][aria-label=Seek]:focus');
  await press("ArrowUp");
  await seek.waitFor();
  await press("ArrowRight");
  await capture("seek");
  assert.equal(await page.locator("[data-tv-transport]").isVisible(), false);
  const seekBox = (await page.locator("[data-tv-preview]").boundingBox())!;
  const hintBox = (await page.locator("[data-tv-hint]").boundingBox())!;
  assert.equal(seekBox.y + seekBox.height < hintBox.y, true);
  assert.equal(seekBox.x >= 0 && seekBox.x + seekBox.width <= 1280, true);
  assert.equal(await position(), start);
  await back();
  assert.equal(await position(), start);
  await press("ArrowUp");
  await seek.waitFor();
  await press("ArrowRight");
  await press("Enter");
  await player.waitForFunction(at => document.querySelector("video")!.currentTime > at + 8, start);
  await press("ArrowDown");
  await page.locator("[data-player-play]:focus").waitFor();
  await press("ArrowRight");
  const change = page.locator('[aria-label="Change source"]:focus');
  await change.waitFor();
  await capture("player-controls");
  await press("Enter");
  const current = page.locator(".source-list button[aria-current]:focus");
  await current.waitFor();
  await capture("sources");
  await press("ArrowRight");
  await page.locator('.source-list button[aria-expanded="true"]').waitFor();
  await current.waitFor();
  await press("ArrowLeft");
  assert.equal(await page.locator('.source-list button[aria-expanded="true"]').count(), 0);
  await press("ArrowDown");
  await page.locator(".source-list button:focus:not([aria-current])").waitFor();
  await back();
  await change.waitFor();
  await press("ArrowRight");
  await press("ArrowRight");
  await page.locator('[aria-label="Episodes"]:focus').waitFor();
  await press("Enter");
  await page.locator("[data-tv-panel] button:focus").waitFor();
  await capture("episode-panel");
  await back();
  await page.locator('[aria-label="Episodes"]:focus').waitFor();
  await press("ArrowLeft");
  await press("ArrowLeft");
  await change.waitFor();
  await press("Enter");
  await current.waitFor();
  await press("ArrowDown");
  const alternative = await page.locator(".source-list button:focus").innerText();
  await press("Enter");
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  await player.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2);
  await press("ArrowDown");
  await page.locator("[data-player-play]:focus").waitFor();
  await press("ArrowRight");
  await press("Enter");
  await current.waitFor();
  assert.equal(await current.innerText(), alternative);
  await back();
  await change.waitFor();
  console.log("PASS OK pauses, seek preview cancels and commits, Episodes restores focus, source switches");
  await back();
  await button("Automatic").focus();
  await press("Enter");
  const intro = page.locator("label").filter({ hasText: "Skip intros" }).getByRole("switch");
  await intro.focus();
  await press("Enter");
  await player.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute("aria-checked") === "false");
  await back();
  await back();
  const jump = (time: number) => player.evaluate(t => { document.querySelector("video")!.currentTime = t; }, time);
  await jump(3);
  await media(415);
  await page.locator("[data-tv-skip]:focus").waitFor();
  await capture("skip-intro");
  await press("Enter");
  await player.waitForFunction(() => document.querySelector("video")!.currentTime >= 12);
  await page.locator("[data-tv-skip]").waitFor({ state: "detached" });
  await press("ArrowUp");
  await seek.waitFor();
  for (let i = 0; i < 4; i++) await press("ArrowRight");
  await press("Enter");
  await page.locator("[data-tv-play-next]:focus").waitFor({ timeout: 3000 }).catch(async error => {
    await capture("next-failed");
    console.log(await player.evaluate(() => [document.activeElement?.tagName, document.activeElement?.getAttribute("aria-label"), document.querySelector("video")?.currentTime, document.querySelector("video")?.paused]));
    throw error;
  });
  await capture("next-episode");
  assert.equal(await page.locator("[data-tv-hint]").isVisible(), false);
  await press("Enter");
  await page.locator("[data-tv-controls]").getByText(/S1 E2/).first().waitFor({ state: "attached" });
  console.log("PASS one OK skips the intro and one OK starts episode 2 at the credits");
  assert.deepEqual(errors, []);
  console.log("PASS Samsung widget, Back, phone search, OK, Home, sign-out, PIN, Play on TV and media keys");
} finally {
  await browser.close();
}
