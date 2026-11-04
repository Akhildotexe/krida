import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { cx } from "../../ui/ui";
import type { Download } from "./downloads";

/** Play's place while a title downloads: how far along, in the button's own shape, so the page doesn't jump. */
export function DownloadProgress({ download }: { download: Download }) {
  const percent = Math.round(download.progress * 100);
  const waiting = download.state !== "getting";
  return (
    <div
      role="progressbar"
      aria-label={`Getting ${download.media.name}`}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative flex h-13 min-w-0 items-center justify-center gap-2 overflow-hidden rounded-full bg-white/10 px-6 text-subhead font-semibold text-fg md:min-w-56"
    >
      <span aria-hidden className={cx("absolute inset-y-0 left-0 bg-white/15 transition-[width] duration-700", waiting && "hidden")} style={{ width: `${percent}%` }} />
      <DownloadSimpleIcon weight="bold" className="relative shrink-0 text-[1.15em]" />
      <span className="relative truncate tabular-nums">
        {download.state === "adding" ? "Adding to TorBox…" : waiting ? "Waiting for a slot" : percent === 0 ? "Looking for sharers" : `Getting it · ${percent}%`}
      </span>
    </div>
  );
}
