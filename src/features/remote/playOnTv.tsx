// "Play on TV" on a title page: the TV opens the title and presses its Play, as you would there.
import { TelevisionSimpleIcon } from "@phosphor-icons/react";
import { Link, useLocation } from "react-router";
import { toast } from "../../ui/toast";
import { Button } from "../../ui/ui";
import { useSendToScreen, useTargetScreen } from "./screens";

export function RemoteShortcut() {
  const { screen, screens } = useTargetScreen();
  if (!screens?.length) return null;
  return (
    <Link to="/remote" aria-label="Control TV" className="glass pointer-events-auto ml-auto flex h-11 max-w-[52vw] items-center gap-2 rounded-full px-4 text-body short:hidden">
      <TelevisionSimpleIcon size={20} className="shrink-0" />
      <span className="truncate">{screen?.name ?? "Choose TV"}</span>
    </Link>
  );
}

/** Shown only while a TV signed in to this profile is on, and never on the TV itself. */
export function PlayOnTvButton() {
  const { screen, screens } = useTargetScreen();
  const send = useSendToScreen();
  const { pathname } = useLocation();
  if (!screen && screens?.length) return <Link to="/remote">Choose TV</Link>;
  if (!screen) return null;
  return (
    <Button
      variant="glass"
      size="lg"
      icon={<TelevisionSimpleIcon />}
      onClick={() => {
        void send(screen._id, { kind: "open", path: pathname, play: true })
          .then(() => toast(`Sent to ${screen.name}`))
          .catch(() => toast.error("Couldn’t reach the TV. Open Krida there and try again."));
      }}
      className="min-w-0"
    >
      <span className="truncate">Play on TV</span>
    </Button>
  );
}
