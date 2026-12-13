import { useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router";
import { CaretRightIcon, TelevisionSimpleIcon } from "@phosphor-icons/react";
import { Button, cx, IconButton } from "../../ui/ui";
import { Sheet } from "../../ui/sheet";
import { toast } from "../../ui/toast";
import { mediaLabel } from "../party";
import type { Media } from "../play";
import { destination, type Tv, usePress, useTvs } from "./televisions";

export function RemoteShortcut() {
  const { selected, tvs } = useTvs();
  const { pathname } = useLocation();
  if (pathname === "/remote" || !tvs?.length) return null;
  return (
    <Link to="/remote" className="glass pointer-events-auto ml-auto flex h-11 max-w-[48vw] items-center gap-2 rounded-full px-4 text-body short:hidden">
      <TelevisionSimpleIcon className="shrink-0 text-[20px]" />
      <span className="truncate">{selected?.name ?? "TV remote"}</span>
    </Link>
  );
}

export function TvList({ choose }: { choose: (tv: Tv) => void }) {
  const { tvs, near, selected, missing } = useTvs(true);
  const press = usePress();
  if (!tvs) return <p role="status">Finding TVs…</p>;
  if (!tvs.length) return <p className="text-body text-fg-muted">Open Krida on your TV and choose your profile. To share someone else’s remote, use the code on their TV.</p>;
  return (
    <div className="flex flex-col gap-2">
      {missing && <p className="text-body text-fg-muted">Your last TV is offline. Choose another TV.</p>}
      {tvs.map(tv => {
        const duplicate = tvs.some(other => other.id !== tv.id && other.name === tv.name);
        const local = near.includes(tv.beacon);
        const video = tv.state.video;
        return (
          <div key={tv.id} className={cx("flex items-center rounded-control pr-1", selected?.id === tv.id ? "bg-white/10" : "bg-white/5")}>
            <button className="press flex min-w-0 flex-1 items-center gap-3 px-3 py-4 text-left" onClick={() => choose(tv)}>
              <TelevisionSimpleIcon className="shrink-0 text-[24px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{tv.name}{duplicate && " · " + tv.id.slice(-4)}</span>
                <span className="block truncate text-caption text-fg-muted">
                  {local ? "On your network" : near.length ? "Other TV" : "Your profile"} · {video ? mediaLabel(video.media) : tv.state.page}
                </span>
              </span>
              <CaretRightIcon className="shrink-0" />
            </button>
            <Button variant="ghost" onClick={() => void press(destination(tv), { kind: "identify" }).catch(() => toast.error("Couldn’t reach the TV."))}>Identify</Button>
          </div>
        );
      })}
    </div>
  );
}

export function CastButton({ media, startAt, video, togglePlay, className }: {
  media: Media; startAt?: number; video?: HTMLVideoElement; togglePlay?: () => void; className?: string;
}) {
  const { tvs, choose, selected } = useTvs();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Tv | null>(null);
  const [confirm, setConfirm] = useState<Tv | null>(null);
  const press = usePress();
  const navigate = useNavigate();
  if (!tvs?.length && !open) return null;
  async function cast(tv: Tv) {
    if (busy) return;
    setBusy(tv);
    const resume = video && !video.paused;
    if (resume) togglePlay?.();
    try {
      const response = await press(destination(tv), { kind: "cast", media, position: video?.currentTime ?? startAt ?? 0 });
      if (!response?.tv.state.video) throw new Error("No video");
      choose(tv);
      navigate("/remote", { replace: !!video });
    } catch {
      if (resume && video.paused) togglePlay?.();
      setConfirm(null);
      toast.error("Couldn’t start playback on the TV. Try again.");
    } finally { setBusy(null); }
  }
  return (
    <>
      {video ? (
        <IconButton tone="glass" label="Play on TV" className={className} onClick={() => setOpen(true)}>
          <TelevisionSimpleIcon />
        </IconButton>
      ) : (
        <Button aria-label="Play on TV" className="min-w-0 max-w-52 px-3" size="lg" onClick={() => setOpen(true)}>
          <TelevisionSimpleIcon className="shrink-0" />
          <span className="truncate">{selected?.name ?? "Play on TV"}</span>
        </Button>
      )}
      {/* The player bar passes touches through to the video. Keep the dialog outside it. */}
      {createPortal(<Sheet open={open} onClose={() => { if (!busy) { setOpen(false); setConfirm(null); } }}
        title={busy ? "Starting on " + busy.name + "…" : confirm ? "Replace what’s playing?" : "Play on TV"}
        description={confirm && !busy ? confirm.name + " is playing " + mediaLabel(confirm.state.video!.media) + "." : mediaLabel(media)}>
        {busy ? <p role="status" className="text-body text-fg-muted">Waiting for the TV to start playback…</p> : confirm ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" className="max-w-full" onClick={() => void cast(confirm)}><span className="truncate">Play on {confirm.name}</span></Button>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          </div>
        ) : open && <TvList choose={tv => tv.state.video ? setConfirm(tv) : void cast(tv)} />}
      </Sheet>, document.body)}
    </>
  );
}
