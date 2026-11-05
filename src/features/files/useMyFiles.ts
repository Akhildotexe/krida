import { useCallback, useEffect, useState } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { errorMessage } from "../play";

type Listing = FunctionReturnType<typeof api.myFiles.list>;
export type MyFile = Listing["files"][number];
export type Coming = Listing["coming"][number];

// The last list, so coming back to the page (or opening a file from it) shows it at once while TorBox is asked again.
let kept: Listing | undefined;

/** The owner's files on TorBox, asked for each time the page opens: they live on TorBox, not in Convex. */
export function useMyFiles() {
  const { token } = useAuthed();
  const list = useAction(api.myFiles.list);
  const [listing, setListing] = useState<Listing | undefined>(kept);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      list({ token })
        .then((fresh) => {
          kept = fresh;
          setListing(fresh);
          setError(null);
        })
        .catch((e) => setError(errorMessage(e, "Couldn’t read your files on TorBox"))),
    [list, token],
  );
  useEffect(() => void load(), [load]);
  const retry = () => {
    setError(null);
    void load();
  };
  return { files: listing?.files, coming: listing?.coming ?? [], error, retry, reload: load };
}

/** Where a file was left, kept on this device: a file isn't a title, so it has no place in Krida's progress. */
export const positionKey = (file: { webdlId: number; fileId: number }) => `krida.file.${file.webdlId}.${file.fileId}`;
