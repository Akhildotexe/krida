import { useEffect, useSyncExternalStore } from "react";
import { useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { errorMessage } from "../play";

// Adding files from this computer: TorBox can't take an upload, so the browser uploads each file to GoFile (which
// TorBox fetches from) and hands GoFile's link over (myFiles.add); the backend deletes GoFile's copy once TorBox has
// it. One at a time: the home connection's upload is the limit, so two at once only take as long. The queue lives
// outside the page, so an upload carries on while you look around Krida; closing the tab asks first.

export type Upload = {
  key: string;
  name: string;
  size: number;
  sent: number;
  state: "waiting" | "uploading" | "handing" | "added" | "failed";
  error?: string;
  /** GoFile's copy, once uploaded: a retry only asks TorBox again. */
  gofile?: Gofile;
};

type Gofile = { downloadPage: string; parentFolder: string; guestToken: string };
type Send = (link: string, name: string, gofile: { folder: string; token: string }) => Promise<unknown>;

function toGofile(file: File, onProgress: (sent: number) => void) {
  return new Promise<Gofile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "https://upload.gofile.io/uploadfile");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let answer: { status?: string; data?: Gofile } | null = null;
      try {
        answer = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && answer?.status === "ok" && answer.data) resolve(answer.data);
      else reject(new Error(`GoFile answered ${answer?.status ?? xhr.status}`));
    };
    xhr.onerror = () => reject(new Error("the upload to GoFile broke off"));
    const form = new FormData();
    form.append("file", file, file.name);
    xhr.send(form);
  });
}

function deleteFromGofile(gofile: Gofile) {
  return fetch("https://api.gofile.io/contents", {
    method: "DELETE",
    headers: { authorization: `Bearer ${gofile.guestToken}`, "content-type": "application/json" },
    body: JSON.stringify({ contentsId: gofile.parentFolder }),
  }).catch(() => {});
}

const stay = (e: BeforeUnloadEvent) => e.preventDefault();

class Uploader {
  private list: Upload[] = [];
  private files = new Map<string, File>();
  private listeners = new Set<() => void>();
  private busy = false;
  /** Hands GoFile's link to TorBox, as whoever is signed in: set by the page. */
  send: Send | null = null;
  onAdded: () => void = () => {};

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.list;

  private set(list: Upload[]) {
    this.list = list;
    for (const listener of this.listeners) listener();
    const moving = list.some((u) => u.state === "waiting" || u.state === "uploading" || u.state === "handing");
    if (moving) window.addEventListener("beforeunload", stay);
    else window.removeEventListener("beforeunload", stay);
  }
  private update(key: string, change: Partial<Upload>) {
    this.set(this.list.map((u) => (u.key === key ? { ...u, ...change } : u)));
  }

  start(chosen: FileList | File[]) {
    const fresh = [...chosen].map((file) => ({ file, key: `${file.name}.${file.size}.${file.lastModified}` })).filter(({ key }) => !this.files.has(key));
    for (const { file, key } of fresh) this.files.set(key, file);
    this.set([...this.list, ...fresh.map(({ file, key }) => ({ key, name: file.name, size: file.size, sent: 0, state: "waiting" as const }))]);
    void this.pump();
  }
  retry(key: string) {
    this.update(key, { state: "waiting", error: undefined });
    void this.pump();
  }
  dismiss(key: string) {
    const gone = this.list.find((u) => u.key === key);
    // A copy TorBox never took would sit on GoFile: delete it (one TorBox took, the backend deletes once it's in).
    if (gone?.gofile && gone.state === "failed") void deleteFromGofile(gone.gofile);
    this.files.delete(key);
    this.set(this.list.filter((u) => u.key !== key));
  }

  private async pump() {
    const next = this.list.find((u) => u.state === "waiting");
    const file = next && this.files.get(next.key);
    if (this.busy || !next || !file || !this.send) return;
    this.busy = true;
    try {
      let gofile = next.gofile;
      if (!gofile) {
        this.update(next.key, { state: "uploading", sent: 0 });
        gofile = await toGofile(file, (sent) => this.update(next.key, { sent }));
      }
      this.update(next.key, { state: "handing", sent: file.size, gofile });
      await this.send(gofile.downloadPage, file.name, { folder: gofile.parentFolder, token: gofile.guestToken });
      this.update(next.key, { state: "added" });
      this.files.delete(next.key);
      this.onAdded();
    } catch (e) {
      this.update(next.key, { state: "failed", error: e instanceof Error && !("data" in e) ? e.message : errorMessage(e, "TorBox wouldn’t take it") });
    } finally {
      this.busy = false;
    }
    void this.pump();
  }
}

const uploader = new Uploader();

export function useUploads(onAdded: () => void) {
  const { token } = useAuthed();
  const add = useAction(api.myFiles.add);
  useEffect(() => {
    uploader.send = (link, name, gofile) => add({ token, link, name, gofile });
    uploader.onAdded = onAdded;
  }, [add, token, onAdded]);
  const uploads = useSyncExternalStore(uploader.subscribe, uploader.snapshot);
  return {
    uploads,
    start: (files: FileList | File[]) => uploader.start(files),
    retry: (key: string) => uploader.retry(key),
    dismiss: (key: string) => uploader.dismiss(key),
  };
}
