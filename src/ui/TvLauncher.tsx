import { useLayoutEffect, useState } from "react";
import { UserIcon, YoutubeLogoIcon } from "@phosphor-icons/react";
import { useNavigate } from "react-router";
import { Avatar, Button } from "./ui";
import { Wordmark } from "./wordmark";
import { launchYouTube } from "./tizen";

type Viewer = { name: string; hue: number; sharedViewer?: "family" | "guest" };

export function TvLauncher({ viewer, onSwitch }: { viewer?: Viewer; onSwitch: () => void }) {
  const navigate = useNavigate();
  const guest = !viewer || viewer.sharedViewer === "guest";
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const back = () => confirm ? setConfirm(false) : onSwitch();
    const result = (event: MessageEvent) => {
      if (event.source === parent && event.data === "krida:unavailable") setError("Couldn’t open YouTube. Check the installed TV apps.");
    };
    window.addEventListener("krida-back", back);
    window.addEventListener("message", result);
    return () => {
      window.removeEventListener("krida-back", back);
      window.removeEventListener("message", result);
    };
  }, [confirm, onSwitch]);

  const youtube = () => {
    launchYouTube();
  };
  const tile = "flex h-[18vw] w-[32vw] items-center justify-center gap-[1vw] rounded-sheet border border-line bg-surface font-semibold";
  return (
    <main className="relative grid min-h-dvh place-items-center">
      <div className="absolute inset-x-[5vw] top-[4vw] flex items-center justify-between">
        <Wordmark className="text-[2.5vw]" />
        <button aria-label="Switch profile" onClick={onSwitch} className="flex items-center gap-3 rounded-full p-2 pr-5 text-[2vw]">
          {viewer && !guest ? <Avatar {...viewer} size={44} /> : <UserIcon size={36} />}
          <span className="max-w-[50vw] truncate">{viewer?.name ?? "Guest"}</span>
        </button>
      </div>
      {confirm ? (
        <div className="flex flex-col items-center gap-6">
          <h1 className="text-title font-semibold">YouTube has its own profiles</h1>
          <p className="text-subhead text-fg-muted">Choose “Watch as guest” in YouTube before watching.</p>
          <Button autoFocus variant="primary" onClick={youtube}>Open YouTube</Button>
          <Button variant="ghost" onClick={() => setConfirm(false)}>Back</Button>
        </div>
      ) : (
        <div className="flex gap-[4vw]">
          <button autoFocus data-variant="primary" className={tile} aria-label={viewer ? "Open Krida" : "Sign in to Krida"}
            onClick={() => viewer ? navigate("/") : onSwitch()}>
            <Wordmark className="text-[5vw] text-inherit" />
          </button>
          <button className={tile} onClick={() => guest ? setConfirm(true) : youtube()}>
            <YoutubeLogoIcon weight="fill" className="text-[5vw] text-danger" />
            <span className="text-[4vw] tracking-tight">YouTube</span>
          </button>
        </div>
      )}
      <p className="absolute bottom-[6vh] text-subhead text-fg-muted" role="status">
        {error || (!confirm && guest ? (viewer ? "Everyone using Guest shares its watch history." : "Sign in once with a personal profile to enable Krida for guests.") : "")}
      </p>
    </main>
  );
}
