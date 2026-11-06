// My files (docs/my-files.md) on the QA app (`npm run qa -- up`), whose first profile owns the account and whose
// stand-in TorBox holds three files (scripts/regress/providers.ts): a flat film; a 180° side-by-side scene whose left
// eye has a white square straight ahead and right eye a black one; and a 360° top-and-bottom one that is green ahead,
// red to the left and blue to the right, its top (left) eye bright and bottom one dim.
// - The owner: Library's My files row, the list with a picture of each file, the grid (remembered), a file playing as
//   itself and as TorBox's stream.
// - The VR view on a desktop: the layout guessed from the name, a paused frame drawn, the layout menu.
// - The 360° one: straight ahead is ahead, left is left and right is right.
// - A file whose own link fails: the player falls back to TorBox's stream and says so; one whose stream never starts
//   (TorBox's over 4K) gives way to the file itself.
// - A Quest 3 emulated by Meta's IWER: Watch in VR enters the headset; each eye sees its own half of the frame, the
//   left eye the left (or top) half; either stick seeks and zooms, grip and stick move the picture, the trigger shows
//   and hides the controls, A plays and pauses, clicking the stick recentres, B leaves.
// - Adding a file from this computer, with GoFile's upload answered in the page (nothing leaves the machine).
// - The other profile: no row, /files sends them to the Library, and the backend refuses them the stream and the link.
// Usage: node scripts/e2e-my-files.ts [outDir]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import type { Page } from "playwright-core";
import { launchBrowser } from "./lib/browser.ts";
import { checks, convexSignIn, qaSession, signIn } from "./lib/qa.ts";

const out = process.argv[2] ?? ".artifacts/my-files-e2e";
mkdirSync(out, { recursive: true });
const s = qaSession();
const [owner, other] = s.profiles;
const shot = (page: Page, name: string) => page.screenshot({ path: `${out}/${name}.png` });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The Quest's own WebXR, emulated, installed before the app loads; window.__quest moves its controllers.
const IWER = `${readFileSync(new URL("../node_modules/iwer/build/iwer.min.js", import.meta.url), "utf8")}
  window.__quest = new IWER.XRDevice(IWER.metaQuest3);
  window.__quest.installRuntime({ forceInstall: true });`;

/** How bright, and how coloured, the screen is in a box, measured on a screenshot (a WebGL canvas reads back blank). */
async function look(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 48;
    c.height = 48;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, 48, 48);
    const d = g.getImageData(0, 0, 48, 48).data;
    const px: number[] = [];
    for (let i = 0; i < d.length; i += 4) px.push(d[i], d[i + 1], d[i + 2]);
    return px;
  }, png);
}
const brightness = (px: number[]) => px.reduce((a, b) => a + b, 0) / px.length;
/** The colour that leads in a box: "red", "green" or "blue". */
const leading = (px: number[]) => {
  const sum = [0, 0, 0];
  px.forEach((v, i) => (sum[i % 3] += v));
  return ["red", "green", "blue"][sum.indexOf(Math.max(...sum))];
};
const box = (x: number, y: number, size = 100) => ({ x: x - size / 2, y: y - size / 2, width: size, height: size });

const browser = await launchBrowser({ args: ["--autoplay-policy=no-user-gesture-required", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const { check, watch, finish } = checks(page);
try {
  // ---------- the owner: the list and the player
  await signIn(page, s.url, owner);
  await page.goto(`${s.url}/library`);
  const row = page.getByRole("link", { name: "My files" }).first();
  await row.waitFor({ timeout: 30_000 });
  await row.click();
  await page.getByRole("heading", { name: /My files/, level: 1 }).waitFor();
  const scene = page.locator("main:visible ul li a").filter({ hasText: "Regress Scene 180 LR" });
  await scene.waitFor({ timeout: 30_000 });
  check("the list shows all six files, the VR ones marked VR", (await page.locator("main:visible ul li a").count()) === 6 && /VR/.test(await scene.innerText()));
  // Each playable file gets a picture, grabbed once (thumbs.ts): the 180° one shows its left eye's white square ahead,
  // the 360° one its green front; the one whose own link fails has none.
  const thumbOf = (name: string) => page.locator("main:visible ul li a").filter({ hasText: name }).locator("img");
  await thumbOf("Regress Scene 180 LR").waitFor({ timeout: 60_000 });
  await thumbOf("Regress Pano 360 TB").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  const tone = async (name: string) => {
    const box = (await thumbOf(name).boundingBox())!;
    return look(page, { x: box.x + box.width * 0.3, y: box.y + box.height * 0.3, width: box.width * 0.4, height: box.height * 0.4 });
  };
  check("a VR file's picture is the middle of its left eye", brightness(await tone("Regress Scene 180 LR")) > 200);
  check("a 360° file's picture is what's ahead", leading(await tone("Regress Pano 360 TB")) === "green");
  check("a file that won't open has no picture", (await thumbOf("Regress Broken Original").count()) === 0);
  const wide = await thumbOf("Regress Scene 180 LR").evaluate((img: HTMLImageElement) => img.naturalWidth);
  check("pictures are sharp enough for a grid card", wide === 640, `${wide} px wide`);
  await shot(page, "1-my-files");
  // Grid: the same files as cards, kept for next time on this device.
  await page.getByRole("tab", { name: "Grid" }).click();
  const list = page.locator("main:visible ul").last();
  check("Grid shows the files as cards", (await list.getAttribute("class"))?.includes("grid-cols") === true && (await list.locator("li img").count()) === 5);
  await shot(page, "1b-my-files-grid");
  await page.reload();
  await page.locator("main:visible ul li a").first().waitFor({ timeout: 30_000 });
  check("the grid is remembered", (await page.locator("main:visible ul").last().getAttribute("class"))?.includes("grid-cols") === true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await shot(page, "1c-my-files-grid-phone");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "List" }).click();

  await scene.click();
  await page.waitForURL(/\/files\/102\/0$/);
  const loaded = () => page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, null, { timeout: 30_000 });
  await loaded();
  check("an MP4 plays as its own file", !(await page.evaluate(() => document.querySelector("video")!.currentSrc)).startsWith("blob:"));
  await page.mouse.move(720, 300);
  await page.getByRole("tab", { name: "Stream" }).click();
  await page.waitForFunction(() => document.querySelector("video")!.currentSrc.startsWith("blob:"), null, { timeout: 30_000 });
  await loaded();
  check("Stream plays TorBox's stream instead", true);
  await page.getByRole("tab", { name: "Original" }).click();
  await page.waitForFunction(() => !document.querySelector("video")!.currentSrc.startsWith("blob:"), null, { timeout: 30_000 });
  await loaded();

  // ---------- the VR view on a desktop, paused
  await page.evaluate(async () => {
    const v = document.querySelector("video")!;
    v.pause();
    v.currentTime = 5;
    await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
  });
  await page.mouse.move(720, 300);
  await page.getByRole("button", { name: "Watch in VR" }).click();
  const vr = page.locator("[data-vr]");
  await vr.waitFor({ timeout: 30_000 });
  await wait(800);
  const state = async (p = page) => JSON.parse((await p.locator("[data-vr]").getAttribute("data-vr")) ?? "{}");
  check("the name's _180_LR opens it as 180° side by side", JSON.stringify((await state()).layout) === JSON.stringify({ projection: "180", stereo: "sbs" }));
  check("a paused video is drawn, and straight ahead is the left eye's white square", brightness(await look(page, box(720, 450))) > 200);
  check("no Enter VR without a headset", (await page.getByRole("button", { name: "Enter VR" }).count()) === 0);
  await shot(page, "2-vr-desktop");
  await page.getByLabel("How the picture is laid out").selectOption({ label: "Flat screen" });
  await wait(500);
  check("the Picture menu changes the layout", (await state()).layout.projection === "flat");
  await page.getByLabel("How the picture is laid out").selectOption({ label: "180°, side by side" });
  await page.getByRole("button", { name: "Leave the VR view" }).click();
  check("leaving the VR view goes back to the player", (await vr.count()) === 0);

  // ---------- a file whose own link fails falls back to TorBox's stream, and says so
  await page.goto(`${s.url}/files/104/0`);
  await page.getByText("The original wouldn’t play here, so this is TorBox’s stream.").waitFor({ timeout: 30_000 }).catch(() => {});
  await loaded();
  check("a file that won't play as itself falls back to TorBox's stream, and says so",
    (await page.evaluate(() => document.querySelector("video")!.currentSrc)).startsWith("blob:") && (await page.getByText("The original wouldn’t play here").count()) === 1);

  // ---------- a stream that never starts (TorBox's over 4K) gives way to the file itself, and says so
  await page.goto(`${s.url}/files/105/0`);
  await loaded();
  await page.mouse.move(720, 300);
  await page.getByRole("tab", { name: "Stream" }).click();
  const gaveWay = await page.getByText("TorBox’s stream wouldn’t load, so this is the original file.").waitFor({ timeout: 70_000 }).then(() => true, () => false);
  await loaded();
  check("a stream that never starts gives way to the file itself, with a note", gaveWay && !(await page.evaluate(() => document.querySelector("video")!.currentSrc)).startsWith("blob:"));

  // ---------- a stereo pair in a 16:9 frame under a plain name: the picture says VR, so VR opens it as one
  await page.goto(`${s.url}/files/106/0`);
  await loaded();
  await page.evaluate(() => document.querySelector("video")!.pause());
  await page.mouse.move(720, 300);
  await page.getByRole("button", { name: "Watch in VR" }).click();
  await vr.waitFor({ timeout: 30_000 });
  check("a stereo pair with a plain name opens as 180° side by side", JSON.stringify((await state()).layout) === JSON.stringify({ projection: "180", stereo: "sbs" }));
  await page.getByRole("button", { name: "Leave the VR view" }).click();

  // ---------- 360°: ahead, left and right where they belong
  await page.goto(`${s.url}/files/103/0`);
  await loaded();
  await page.evaluate(() => document.querySelector("video")!.pause());
  await page.mouse.move(720, 300);
  await page.getByRole("button", { name: "Watch in VR" }).click();
  await vr.waitFor({ timeout: 30_000 });
  await wait(800);
  check("the name's _360_TB opens it as 360° top and bottom", JSON.stringify((await state()).layout) === JSON.stringify({ projection: "360", stereo: "tb" }));
  const ways = [leading(await look(page, box(60, 450, 80))), leading(await look(page, box(720, 450))), leading(await look(page, box(1380, 450, 80)))];
  check("in 360°, straight ahead is ahead, left is left and right is right", ways.join(" ") === "red green blue", ways.join(" "));
  await shot(page, "2b-vr-360");
  await page.getByRole("button", { name: "Leave the VR view" }).click();

  // ---------- adding a file from this computer (GoFile answered in the page)
  await page.route("https://upload.gofile.io/**", (route) =>
    route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ status: "ok", data: { downloadPage: "https://gofile.io/d/e2e", parentFolder: "e2e-folder", guestToken: "e2e" } }) }));
  await page.goto(`${s.url}/files`);
  const file = join(tmpdir(), "krida-e2e-upload.mp4");
  writeFileSync(file, Buffer.alloc(256 * 1024));
  await page.getByLabel("Choose videos to add").setInputFiles(file);
  const ready = page.getByRole("region", { name: "Getting ready" });
  await ready.getByText("TorBox is fetching it").waitFor({ timeout: 30_000 });
  check("Add files uploads to GoFile and hands it to TorBox", true);
  await shot(page, "3-added");

  // ---------- removing: 107 is a later folder holding copies of 101 and 106, shown once each
  const links = (id: number) => page.locator(`main:visible a[href^="/files/${id}/"]`);
  check("a file uploaded twice shows once, the first copy", (await links(106).count()) === 1 && (await links(107).count()) === 0);
  const removeOne = async (id: number) => {
    const item = page.locator("main:visible li", { has: page.locator(`a[href^="/files/${id}/"]`) });
    await item.hover();
    await item.getByRole("button", { name: /^Remove .* from My files$/ }).click();
    await shot(page, `4-remove-${id}`);
    await item.getByRole("button", { name: "Remove", exact: true }).click();
    await links(id).waitFor({ state: "detached", timeout: 15_000 });
  };
  await removeOne(106);
  await links(107).first().waitFor({ timeout: 15_000 });
  check("removing a file deletes its download, and the folder's copy shows in its place", (await links(107).count()) === 1);
  await removeOne(107);
  await page.reload();
  await links(101).first().waitFor({ timeout: 30_000 });
  check("removing a folder's file hides it and keeps the folder's other file's download", (await links(107).count()) === 0 && (await links(101).count()) === 1);
  await page.close();
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await signIn(phone, s.url, owner);
  await phone.goto(`${s.url}/files`);
  const trash = phone.getByRole("button", { name: /^Remove .* from My files$/ }).first();
  await trash.waitFor({ timeout: 30_000 });
  check("on a phone, with nothing to hover, Remove shows", (await trash.evaluate((b) => getComputedStyle(b).opacity)) === "1");
  await phone.screenshot({ path: `${out}/4-remove-phone.png` });
  await phone.close();

  // ---------- a Quest 3, emulated
  const quest = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(quest, "quest");
  await quest.addInitScript({ content: IWER });
  await signIn(quest, s.url, owner);
  await quest.goto(`${s.url}/files/102/0`);
  await quest.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.currentTime > 1 && !v.paused; }, null, { timeout: 60_000 });
  await quest.mouse.move(720, 300);
  await quest.getByRole("button", { name: "Watch in VR" }).click();
  const presenting = await quest.waitForFunction(() => JSON.parse(document.querySelector("[data-vr]")?.getAttribute("data-vr") ?? "{}").presenting === true, null, { timeout: 30_000 }).then(() => true, () => false);
  check("Watch in VR goes straight into the headset", presenting);
  const quest_ = (code: string) => quest.evaluate(code);
  const stick = (hand: string, x: number, y: number) => quest_(`window.__quest.controllers.${hand}.updateAxes("thumbstick", ${x}, ${y})`);
  const button = (hand: string, id: string, v: number) => quest_(`window.__quest.controllers.${hand}.updateButtonValue("${id}", ${v})`);
  const tap = async (hand: string, id: string) => { await button(hand, id, 1); await wait(250); await button(hand, id, 0); await wait(250); };

  // Both eyes side by side on the page, the left eye on the left: straight ahead, the left one sees the left half's
  // white square and the right one the right half's black square.
  await quest_("window.__quest.stereoEnabled = true");
  await quest.evaluate(() => document.querySelector("video")!.pause());
  await wait(800);
  const [leftEye, rightEye] = [brightness(await look(quest, box(360, 450))), brightness(await look(quest, box(1080, 450)))];
  await shot(quest, "4-quest-both-eyes");
  check("each eye sees its own half of a side-by-side frame, the left eye the left half", leftEye > 200 && rightEye < 60, `left ${leftEye.toFixed(0)}, right ${rightEye.toFixed(0)}`);
  await quest_("window.__quest.stereoEnabled = false");
  await quest.evaluate(() => document.querySelector("video")!.play());
  await wait(500);

  const time = () => quest.evaluate(() => document.querySelector("video")!.currentTime);
  const t0 = await time();
  await stick("right", 1, 0);
  await wait(200);
  await stick("right", 0, 0);
  await wait(500);
  const seeked = (await time()) - t0;
  check("a flick of the stick seeks 10 s forward", seeked > 8 && seeked < 13, `${seeked.toFixed(1)} s`);
  const t1 = await time();
  await stick("left", -1, 0);
  await wait(200);
  await stick("left", 0, 0);
  await wait(500);
  check("the other hand's stick seeks too", (await time()) - t1 < -7, `${((await time()) - t1).toFixed(1)} s`);
  await stick("right", 0, -1);
  await wait(800);
  await stick("right", 0, 0);
  await wait(300);
  check("holding the stick up zooms in", (await state(quest)).size > 1.3, `zoom ${(await state(quest)).size.toFixed(2)}`);
  await button("right", "squeeze", 1);
  await wait(100);
  await stick("right", 1, 0);
  await wait(1000);
  await stick("right", 0, -1);
  await wait(1000);
  await stick("right", 0, 0);
  await button("right", "squeeze", 0);
  await wait(300);
  const moved = await state(quest);
  check("with the grip held the stick moves the picture: turns it, then tilts it", moved.yaw < -40 && moved.pitch > 25, `yaw ${moved.yaw.toFixed(0)}°, tilt ${moved.pitch.toFixed(0)}°`);
  await tap("right", "trigger");
  await wait(500);
  check("the trigger shows the controls", (await state(quest)).panel === true);
  await shot(quest, "5-quest-panel");
  const panelPaused = await quest.evaluate(() => document.querySelector("video")!.paused);
  await tap("right", "trigger");
  check("the trigger again hides them, and neither press plays or pauses", (await state(quest)).panel === false && (await quest.evaluate(() => document.querySelector("video")!.paused)) === panelPaused);
  const wasPaused = await quest.evaluate(() => document.querySelector("video")!.paused);
  await tap("right", "a-button");
  await wait(300);
  check("A plays and pauses", (await quest.evaluate(() => document.querySelector("video")!.paused)) === !wasPaused);
  await tap("left", "thumbstick");
  await wait(300);
  const centred = await state(quest);
  check("clicking the stick recentres the picture", Math.abs(centred.pitch) < 0.01 && Math.abs(centred.yaw) < 1);
  await tap("right", "b-button");
  await wait(600);
  check("B leaves VR", (await state(quest)).presenting === false);

  // Top and bottom, on the 360° file: the left eye sees the top half, the bright one.
  await quest.goto(`${s.url}/files/103/0`);
  await quest.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, null, { timeout: 60_000 });
  await quest.mouse.move(720, 300);
  await quest.getByRole("button", { name: "Watch in VR" }).click();
  await quest.waitForFunction(() => JSON.parse(document.querySelector("[data-vr]")?.getAttribute("data-vr") ?? "{}").presenting === true, null, { timeout: 30_000 });
  await quest_("window.__quest.stereoEnabled = true");
  await quest.evaluate(() => document.querySelector("video")!.pause());
  await wait(800);
  const [topEye, bottomEye] = [brightness(await look(quest, box(360, 450))), brightness(await look(quest, box(1080, 450)))];
  await shot(quest, "6-quest-360-both-eyes");
  check("in top and bottom, the left eye sees the top half", topEye > bottomEye * 1.5, `left ${topEye.toFixed(0)}, right ${bottomEye.toFixed(0)}`);
  await quest.close();

  // ---------- the other profile
  const theirs = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(theirs, "other");
  await signIn(theirs, s.url, other);
  await theirs.goto(`${s.url}/library`);
  await theirs.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 30_000 });
  await wait(1000);
  check("the other profile has no My files row", (await theirs.getByRole("link", { name: "My files" }).count()) === 0);
  await theirs.goto(`${s.url}/files/102/0`);
  await theirs.waitForURL(/\/library$/, { timeout: 15_000 });
  check("the other profile is sent from a file back to the Library", true);
  const client = new ConvexHttpClient(s.convexUrl);
  const { token } = await convexSignIn(client, other);
  const refused = await client.action(makeFunctionReference<"action">("myFiles:link"), { token, webdlId: 102, fileId: 0 }).then(() => false, () => true);
  check("the backend refuses the other profile the file's link", refused);
  const stream = await fetch(`${s.siteUrl}/hls/file.m3u8?w=102&f=0&t=${token}`);
  check("the backend refuses the other profile the stream", stream.status === 401, `HTTP ${stream.status}`);
  const kept = await client.action(makeFunctionReference<"action">("myFiles:remove"), { token, webdlId: 102, fileId: 0 }).then(() => false, () => true);
  check("the backend refuses the other profile a removal", kept);
} finally {
  await browser.close();
}
finish();
