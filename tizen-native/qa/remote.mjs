// Run through the native QA program with --remote. Only the local TV signs in with the first phone.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
import { readFile, rm } from "node:fs/promises";
import { launchBrowser } from "../../scripts/lib/browser.ts";
import { baseUrl, qaProfiles, qaSession, convexSignIn, signIn } from "../../scripts/lib/qa.ts";

const base = baseUrl();
const [owner, friend] = qaProfiles([undefined, undefined]);
const root = ".artifacts/native/";
const backend = new ConvexHttpClient(qaSession().convexUrl);
const { token } = await convexSignIn(backend, owner);
const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,"0")).join("");
const second = await backend.mutation("televisions:open", { token, secret, name: "Bedroom" });
const bedroom = { token, secret, id: second.id, run: second.run };
await rm(root + "share-remote.json", { force: true });
const browser = await launchBrowser();
const options = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const page = await browser.newPage(options);
const guest = await browser.newPage(options);
const errors = [];
for (const p of [page, guest]) {
  p.setDefaultTimeout(15000);
  p.on("pageerror", e => errors.push(e.message));
}
const button = (name, p = page) => p.getByRole("button", { name, exact: true });
try {
  await signIn(page, base, owner);
  await page.goto(base + "/remote");
  await page.getByText("Bedroom", { exact: true }).waitFor();
  await page.getByText(process.argv[2], { exact: true }).tap();
  const chosen = (await backend.query("televisions:mine", {token})).find(tv => tv.name === process.argv[2]);
  const namedRoom = async (p, status) => {
    const matches = p.getByRole("dialog").getByRole("button", { name: new RegExp("Living room.*" + status) });
    await matches.first().waitFor();
    if (await matches.count() > 1) return matches.filter({ hasText: chosen.id.slice(-4) }).tap();
    return matches.tap();
  };
  await button("Rename").tap();
  await page.getByLabel("Room name").fill("Living room");
  await button("Save").tap();
  await page.getByRole("heading", { name: "Living room" }).waitFor();
  await page.getByLabel("Search on TV", { exact: true }).fill("Dune");
  await button("Send search to TV").tap();
  await page.getByText("Search", { exact: true }).waitFor();
  console.log("PASS native search and room name");
  await page.screenshot({ path: root + "remote-pad.png" });
  await page.goto(base + "/title/movie/tt1160419");
  await button("Play on TV").tap();
  await page.getByRole("dialog").getByText("Bedroom", { exact: true }).waitFor();
  await page.waitForTimeout(350);
  await page.screenshot({ path: root + "remote-picker.png" });
  await namedRoom(page,"Search");
  await button("Pause").waitFor({ timeout: 40000 });
  assert.deepEqual((await backend.query("televisions:inbox",bedroom)).presses, []);
  await button("Pause").tap();
  await button("Resume").waitFor();
  await button("Forward 10 seconds").tap();
  console.log("PASS phone starts and pauses the TV");
  for (let i=0;i<100;i++) {
    if (await readFile(root+"share-remote.json").catch(()=>null)) break;
    await page.waitForTimeout(100);
  }
  const layers = JSON.parse(await readFile(root+"share-remote.json","utf8"));
  const code = layers.find(l => /^[0-9A-F]{8}$/.test(l.Value)).Value;
  const qr = layers.find(l => l.Kind === "frame" && l.Value.includes("remote-")).Value;
  const decoded = execFileSync("uv", ["run","--with","pillow","--with","zxing-cpp","python","-c",
    "import zxingcpp,sys; from PIL import Image; print(zxingcpp.read_barcode(Image.open(sys.argv[1])).text)",qr]).toString().trim();
  assert.equal(decoded, base+"/remote?code="+code.toLowerCase());
  await signIn(guest, decoded, friend);
  await button("Ask to join",guest).tap();
  await button("Resume",guest).waitFor();
  assert.equal(await button("Watch on this phone",guest).count(),0);
  await guest.screenshot({ path:root+"remote-guest.png" });
  await button("Resume",guest).tap();
  await button("Pause").waitFor();
  await page.screenshot({ path:root+"remote-owner.png" });
  console.log("PASS guest approval and shared playback");
  const another = await browser.newPage(options);
  await signIn(another, base, owner);
  await another.goto(base + "/title/movie/tt1160419");
  await button("Play on TV",another).tap();
  await namedRoom(another,"Dune");
  await another.getByText("Replace what’s playing?").waitFor();
  await button("Cancel",another).tap();
  await another.close();
  console.log("PASS another phone cannot replace a busy TV by accident");
  await button("Watch on this phone").tap();
  await page.waitForURL(/\/watch\//, {waitUntil:"commit"});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("video")).some(v=>!v.paused && v.currentTime>=9),null,{timeout:40000});
  await guest.getByText("Sharing has ended.").waitFor();
  console.log("PASS returning to phone resumes at the TV position and revokes the guest");
  if (!(await button("Play on TV").isVisible())) await page.locator("video").last().tap({ position:{x:110,y:90},force:true });
  await button("Play on TV").tap();
  await namedRoom(page,"Title");
  await button("Pause").waitFor({timeout:40000});
  await button("Disconnect").tap();
  await page.getByRole("button", { name: /Living room.*Dune/ }).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log("PASS casting from the phone player and leaving playback on the TV");
} catch (e) {
  await page.screenshot({path:root+"remote-failure.png"});
  throw e;
} finally {
  await browser.close();
  await backend.mutation("televisions:report", { ...bedroom, state: {page:"Home"}, through:0, close:true });
}
