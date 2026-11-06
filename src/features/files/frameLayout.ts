// What a frame itself says about its layout, for files whose name and shape don't: a stereo pair squeezed into an
// ordinary 16:9 frame (SLR's 3840×2160 fisheye "Sexperience" in November 2026) is two near copies of one view, side by
// side or one over the other. A flat film's halves are different pictures.

const SIZE = 64;
const HALF = SIZE / 2;

/** "sbs" or "tb" when the frame's halves are a stereo pair, else null. */
export function stereoOf(source: CanvasImageSource): "sbs" | "tb" | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(source, 0, 0, SIZE, SIZE);
  const d = g.getImageData(0, 0, SIZE, SIZE).data;
  const luma = (x: number, y: number) => {
    const i = (y * SIZE + x) * 4;
    return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  };
  let sum = 0;
  let sq = 0;
  let sbs = 0;
  let tb = 0;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const l = luma(x, y);
      sum += l;
      sq += l * l;
      if (x < HALF) sbs += Math.abs(l - luma(x + HALF, y));
      if (y < HALF) tb += Math.abs(l - luma(x, y + HALF));
    }
  const n = SIZE * SIZE;
  const spread = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  // A nearly plain frame (a wall, black) says nothing either way.
  if (spread < 15) return null;
  // How far apart the halves are, against how varied the picture is: a pair differs only by the eyes' parallax.
  const [s, t] = [sbs / (n / 2) / spread, tb / (n / 2) / spread];
  // Measured on the owner's files (November 2026): SLR's fisheye pair 0.43 apart side by side against 0.94 over-under;
  // flat films 0.9 and more, but a dark screen recording 0.42 both ways, so the pair must also beat the other split.
  if (s < 0.5 && s < t * 0.6) return "sbs";
  if (t < 0.5 && t < s * 0.6) return "tb";
  return null;
}
