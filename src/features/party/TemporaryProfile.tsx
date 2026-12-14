import { useState } from "react";
import { useMutation } from "convex/react";
import { LinkSimpleIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuthed } from "../../data/session";
import { errorMessage, useStartParty } from "../play";
import { Sheet } from "../../ui/sheet";
import { Button } from "../../ui/ui";

export function GuestLinkButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button icon={<LinkSimpleIcon />} className="min-h-11" onClick={onClick} disabled={disabled}>
      Invite guest by link
    </Button>
  );
}

export function GuestLinkSheet({
  roomId,
  open,
  onClose,
}: {
  roomId?: Id<"rooms">;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="center"
      title="Invite guest by link"
      description="One person can join without signing in. The link and guest profile expire 24 hours after you create the link."
    >
      <GuestLinkForm roomId={roomId} />
    </Sheet>
  );
}

function GuestLinkForm({ roomId }: { roomId?: Id<"rooms"> }) {
  const { token } = useAuthed();
  const create = useMutation(api.profiles.inviteTemporary);
  const start = useStartParty();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);

  async function invite() {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const partyId = roomId ?? (await start([]));
      if (!partyId) {
        setError("Couldn't start the party. Try again.");
        return;
      }
      const result = await create({ token, roomId: partyId, name });
      setLink(`${window.location.origin}/join#code=${result.code}`);
    } catch (err) {
      setError(errorMessage(err, "Couldn't create the link. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setError(null);
    } catch {
      setError("Couldn't copy. Select the link and copy it manually.");
    }
  }

  return (
    <>
      {link ? (
        <div className="flex flex-col gap-4">
          <p className="break-words text-body text-fg-muted">Send this link to {name.trim()} to join the party.</p>
          <label htmlFor="temporary-link" className="text-body font-medium">
            Join link
          </label>
          <input
            id="temporary-link"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
            className="h-12 w-full rounded-control fill-quiet bg-white/8 px-4 text-body"
          />
          <Button className="min-h-11" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy join link"}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void invite();
          }}
        >
          <label htmlFor="temporary-name" className="text-body font-medium">
            Guest name
          </label>
          <input
            id="temporary-name"
            autoComplete="off"
            maxLength={24}
            required
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            aria-describedby="temporary-error"
            className="h-12 w-full rounded-control fill-quiet bg-white/8 px-4 text-body"
          />
          <Button type="submit" loading={busy} disabled={busy || !name.trim()} className="min-h-11">
            Create one-time link
          </Button>
        </form>
      )}
      <p id="temporary-error" role="alert" className="mt-3 text-body text-danger">
        {error}
      </p>
    </>
  );
}
