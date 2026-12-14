// Render the actual C# scene layers on a host without Tizen. No browser code ships in the TV package.
// The pictures use this machine's fonts and renderer: they show layout, spacing and focus, not the TV's exact type.
import { readFile } from "node:fs/promises";
import { launchBrowser } from "../../scripts/lib/browser.ts";

const root = ".artifacts/native";
const names = ["login","login-name","login-password","profiles","pin","featured","continue","discover","keyboard","search","library","details","series","rate","sources",
  "episodes","player","tracks","settings","sources-live","paused","credits","seek"];
// These are drawn over the film, so the film's frame stands behind them here too.
const overPicture = ["player","tracks","settings","sources-live","paused","credits","seek"];
// The --scrub run's film is wide, so its screens stand over a wide frame with black bars.
const behind = (name) => name.startsWith("scrub") ? "frame-wide.png" : overPicture.includes(name) ? "frame-21.png" : null;
const types = { ffd8: "jpeg", "8950": "png", "5249": "webp", "4749": "gif" };
const cache = new Map();
async function uri(path) {
  if (!cache.has(path)) {
    const bytes = await readFile(path);
    cache.set(path, `data:image/${types[bytes.subarray(0, 2).toString("hex")] ?? "png"};base64,` + bytes.toString("base64"));
  }
  return cache.get(path);
}

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : names) {
    const scene = JSON.parse(await readFile(root + "/" + name + ".json", "utf8"));
    const frame = behind(name) ? await uri(root + "/" + behind(name)) : "";
    for (const s of scene) {
      if (s.Kind === "asset") s.Value = await uri("tizen-native/res/" + s.Value.slice(4) + ".png");
      else if (["poster","logo","backdrop","frame"].includes(s.Kind)) s.Value = await uri(s.Value);
    }
    await page.setContent("<style>body {margin:0;background:#0a0a0b center/cover no-repeat;overflow:hidden;color:white;font-family:'Helvetica Neue',Arial}div,img{position:absolute;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;object-fit:cover;transform-origin:0 0}</style>");
    const failures = await page.evaluate(async ({ scene, frame }) => {
      if (frame) document.body.style.backgroundImage = "url(" + frame + ")";
      for (const s of scene) {
        const image = ["poster","logo","asset","backdrop","frame"].includes(s.Kind);
        const el = document.createElement(image ? "img" : "div");
        const multi = s.Size > 0 && s.H > s.Size*2;
        // A paragraph's box has a line and a half per line; the TV's font fills about 1.36 of it.
        const para = s.Kind === "para";
        Object.assign(el.style, { left: s.X+"px", top: s.Y+"px", width: s.W+"px", height: s.H+"px",
          fontSize: s.Size+"px", lineHeight: para ? "1.36" : multi ? "1.24" : s.H+"px", opacity: s.Alpha, borderRadius: s.Radius+"px",
          color:s.Ink ? "#0a0a0b" : "white",fontWeight:s.Bold ? "bold" : "normal",
          transform: s.Scale === 1 ? "" : `scale(${s.Scale})`,
          // As on the TV: the app's own art and timeline pictures are stretched over their box, the rest cropped.
          objectFit: s.Kind === "logo" ? "contain" : s.Kind === "asset" || s.Kind === "frame" ? "fill" : "cover" });
        if (s.Kind === "logo") el.style.objectPosition = "left bottom";
        if (multi) Object.assign(el.style, {whiteSpace:"normal",display:"-webkit-box",webkitLineClamp:Math.round(s.H/s.Size/(para ? 1.5 : 1.25)),webkitBoxOrient:"vertical"});
        if (s.Kind === "center" || s.Kind === "right") el.style.textAlign = s.Kind;
        if (s.Kind === "box") el.style.background = s.Value === "white" ? "white" : "#0a0a0b";
        else if (image) el.src = s.Value;
        else el.textContent = s.Value;
        document.body.append(el);
      }
      let missing = 0;
      await Promise.all([...document.images].map(img => img.decode().catch(() => { img.remove(); missing++; })));
      return missing;
    }, { scene, frame });
    await page.screenshot({ path: root + "/" + name + ".png" });
    console.log(name, failures, "missing images");
  }
} finally { await browser.close(); }
