import { art } from "../../data/cinemeta";

/**
 * Title logos for Samsung Home. Metahub centres each logo in a fixed transparent canvas, so drawn as it comes a
 * logo floats away from the facts under it and from the left margin. Each one is trimmed to its ink once and kept
 * for the session: moving back to a title, or on to one its row warmed, shows the logo in the same frame.
 */
const logos = new Map<string, string | false>();

function trimmed(image: HTMLImageElement) {
  const scale = Math.min(1, 640 / image.naturalWidth);
  const width = Math.round(image.naturalWidth * scale);
  const height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left) return null;
  const crop = document.createElement("canvas");
  crop.width = right - left + 1;
  crop.height = bottom - top + 1;
  crop.getContext("2d")!.drawImage(canvas, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return crop.toDataURL("image/png");
}

/** The trimmed logo for a title, when it has loaded. */
export function logoFor(id: string) {
  const url = art.logo(id);
  return (url && logos.get(url)) || undefined;
}

/** Load and trim a title's logo, once. `done` runs when a new one is ready to draw. */
export function warmLogo(id: string, done?: () => void) {
  const url = art.logo(id);
  if (!url || logos.has(url)) return;
  logos.set(url, false);
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    try {
      logos.set(url, trimmed(image) ?? false);
    } catch {
      // A canvas the browser won't read back: draw the logo as it came.
      logos.set(url, url);
    }
    done?.();
  };
  image.src = url;
}
