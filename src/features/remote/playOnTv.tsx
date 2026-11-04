// "Play on TV" on a title page: the TV opens the title and presses its Play, as you would there.
import { TelevisionSimpleIcon } from "@phosphor-icons/react";
import { useLocation } from "react-router";
import { toast } from "../../ui/toast";
import { Button } from "../../ui/ui";
import { useScreens, useSendToScreen } from "./screens";

/** Shown only while a TV signed in to this profile is on, and never on the TV itself. */
export function PlayOnTvButton() {
  const screens = useScreens();
  const send = useSendToScreen();
  const { pathname } = useLocation();
  const screen = screens?.[0];
  if (!screen) return null;
  return (
    <Button
      variant="glass"
      size="lg"
      icon={<TelevisionSimpleIcon />}
      onClick={() => {
        void send(screen._id, { kind: "open", path: pathname, play: true }).then(() => toast("Playing on your TV"));
      }}
      className="min-w-0"
    >
      <span className="truncate">Play on TV</span>
    </Button>
  );
}
