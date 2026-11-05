// How a video's picture is laid out, the way Quest players (Skybox, DeoVR, HereSphere) read it: the projection (a flat
// screen, or a half or whole sphere around you) and how the two eyes share the frame. Their naming convention leads
// ("_180_LR", "_360_TB", "_MONO"); the frame's shape decides when the name says nothing.

export type Projection = "flat" | "180" | "360";
export type Stereo = "mono" | "sbs" | "tb";
export type VrLayout = { projection: Projection; stereo: Stereo };

export const LAYOUTS: { layout: VrLayout; label: string }[] = [
  { layout: { projection: "flat", stereo: "mono" }, label: "Flat screen" },
  { layout: { projection: "180", stereo: "sbs" }, label: "180°, side by side" },
  { layout: { projection: "180", stereo: "tb" }, label: "180°, top and bottom" },
  { layout: { projection: "180", stereo: "mono" }, label: "180°, one picture" },
  { layout: { projection: "360", stereo: "tb" }, label: "360°, top and bottom" },
  { layout: { projection: "360", stereo: "sbs" }, label: "360°, side by side" },
  { layout: { projection: "360", stereo: "mono" }, label: "360°, one picture" },
  { layout: { projection: "flat", stereo: "sbs" }, label: "3D screen, side by side" },
];

export const sameLayout = (a: VrLayout, b: VrLayout) => a.projection === b.projection && a.stereo === b.stereo;
export const layoutLabel = (layout: VrLayout) => LAYOUTS.find((l) => sameLayout(l.layout, layout))?.label ?? "";

// Tokens split on anything that isn't a letter or digit, so "Name_180_LR.mp4" and "name 180x180 3dh" both read.
const tokens = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// Studio codes that are always 180° side by side (VR studios shoot nothing else): "kiwvr-454", "VRPH0013", "MDVR 388".
const VR_STUDIO = /^(kiwvr|vrph|mdvr|vrkm|dsvr|savr|crvr|hnvr|wavr|ipvr|sivr|vrtm|kavr|pxvr|exvr)\d*$/;

/**
 * The layout a file's name and frame suggest. `width` and `height` are the frame's, when the video has loaded; without
 * them only the name decides.
 */
export function guessLayout(name: string, width?: number, height?: number): VrLayout {
  const t = tokens(name);
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  const projection: Projection | undefined = has("360", "360x180") ? "360" : has("180", "180x180", "fisheye", "fisheye190", "mkx200", "mkx220", "vrca220", "rf52") ? "180" : undefined;
  const stereo: Stereo | undefined = has("mono", "2d") ? "mono" : has("tb", "ou", "3dv", "overunder", "topbottom") ? "tb" : has("lr", "rl", "sbs", "3dh", "sidebyside") ? "sbs" : undefined;
  const aspect = width && height ? width / height : undefined;
  const vrNamed = has("vr", "180vr", "vr180", "vr360") || t.some((w) => VR_STUDIO.test(w) || /^vr\d{2,}$|^\d{2,}vr$/.test(w));

  if (projection) return { projection, stereo: stereo ?? stereoFromShape(projection, aspect) };
  if (stereo && stereo !== "mono") return { projection: vrNamed || aspect === undefined || aspect <= 2.1 ? "180" : "flat", stereo };
  // By shape: two square eyes side by side is 2:1, two 2:1 eyes stacked is 1:1; a normal film is 16:9 or wider.
  if (aspect !== undefined) {
    if (Math.abs(aspect - 2) < 0.08) return { projection: "180", stereo: "sbs" };
    if (Math.abs(aspect - 1) < 0.08) return { projection: vrNamed ? "180" : "360", stereo: "tb" };
    if (vrNamed && aspect > 2.2) return { projection: "flat", stereo: "sbs" };
    return vrNamed && aspect < 1.9 && aspect > 1.4 ? { projection: "180", stereo: "sbs" } : { projection: "flat", stereo: "mono" };
  }
  return vrNamed ? { projection: "180", stereo: "sbs" } : { projection: "flat", stereo: "mono" };
}

function stereoFromShape(projection: Projection, aspect?: number): Stereo {
  if (aspect === undefined) return projection === "180" ? "sbs" : "mono";
  if (projection === "180") return aspect > 1.5 ? "sbs" : aspect < 0.75 ? "tb" : "mono";
  return aspect < 1.5 ? "tb" : aspect > 3 ? "sbs" : "mono";
}

/** The part of the frame each eye sees, as [u offset, v offset, u scale, v scale]; for top and bottom the left eye is on top. */
export function eyeRegion(stereo: Stereo, eye: "left" | "right"): [number, number, number, number] {
  if (stereo === "sbs") return eye === "left" ? [0, 0, 0.5, 1] : [0.5, 0, 0.5, 1];
  if (stereo === "tb") return eye === "left" ? [0, 0.5, 1, 0.5] : [0, 0, 1, 0.5];
  return [0, 0, 1, 1];
}
