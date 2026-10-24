// Settings that only Krida for Windows (or for Mac) has: its version and updates, and how mpv shows the picture. Kept on this
// computer, beside the player's Picture menu, which changes the same things while a film plays.
import { desktopName, useDesktopUpdate, type UpdateStatus, RELEASES_PAGE } from "../../data/desktop";
import { Button } from "../../ui/ui";
import { FITS, mpvDebands, mpvFits, mpvTrims, useChosenFit, useDeband, useTrimBars, type Fit } from "../player";
import { Field, Section, Select, Switch } from "./settingsParts";

const STATUS: Record<UpdateStatus["state"], (version?: string | null) => string> = {
  off: () => "Updates are off in this build.",
  idle: () => "Looks for updates while it's open.",
  checking: () => "Looking for an update…",
  current: () => "Up to date.",
  downloading: (v) => `Downloading ${v ?? "an update"}…`,
  ready: (v) => `${v ?? "An update"} is ready. It installs when you restart or close Krida.`,
  failed: () => "Couldn't reach the updates. It tries again in a few hours.",
  manual: () => "This version can't update itself. Install the new one once, and it keeps itself up to date.",
};

export function DesktopSettings() {
  const update = useDesktopUpdate();
  const [fit, setFit] = useChosenFit();
  const [trimBars, setTrimBars] = useTrimBars();
  const [deband, setDeband] = useDeband();
  if (!update) return null;
  const { state, version } = update.status;
  return (
    <Section title={desktopName()}>
      <div className="flex min-h-12 items-center justify-between gap-4">
        <span>
          <span className="block text-body font-medium">Version {window.kridaDesktop?.version}</span>
          <span className="block text-body text-fg-muted" aria-live="polite">
            {STATUS[state](version)}
          </span>
        </span>
        {state === "ready" && (
          <Button variant="primary" onClick={() => void update.restart()}>
            Restart to update
          </Button>
        )}
        {state === "manual" && (
          <Button variant="primary" onClick={() => window.open(RELEASES_PAGE, "_blank")}>
            Download
          </Button>
        )}
      </div>
      {mpvFits() && (
        <Field label="Picture" htmlFor="fit" hint="How films fill the window. Press V while one plays to switch.">
          <Select
            id="fit"
            value={fit}
            onChange={(v) => setFit(v as Fit)}
            options={FITS.map((x) => ({ value: x.fit, label: `${x.label}: ${x.hint.toLowerCase()}` }))}
          />
        </Field>
      )}
      {mpvTrims() && (
        <Switch
          label="Trim black bars"
          hint="Many widescreen films have black bands built in. Krida finds them as the film plays and trims them. Press B while one plays to switch."
          checked={trimBars}
          onChange={setTrimBars}
        />
      )}
      {mpvDebands() && (
        <Switch
          label="Smooth colour banding"
          hint="Evens out the stepped colour streaming leaves in skies and dark scenes, with a little more work for the graphics card."
          checked={deband}
          onChange={setDeband}
        />
      )}
    </Section>
  );
}
