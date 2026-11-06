import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { CaretLeftIcon, CloudArrowDownIcon, FilmStripIcon, MagnifyingGlassIcon, PlayIcon, TrashIcon, UploadSimpleIcon, WarningCircleIcon, XIcon } from "@phosphor-icons/react";
import { useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { formatSize } from "../../ui/format";
import { Button, cx, EmptyState, IconButton, Segmented, Spinner } from "../../ui/ui";
import { fileFacts } from "./names";
import { thumbKey, useThumbnails } from "./thumbs";
import { useUploads, type Upload } from "./uploads";
import { positionKey, useMyFiles, type Coming, type MyFile } from "./useMyFiles";

/** My files: the owner's own videos on TorBox, his alone. A row plays its file; no party, no Library. */
export function MyFilesPage() {
  const { me } = useAuthed();
  if (!me.owner) return <Navigate to="/library" replace />;
  return <MyFiles />;
}

function MyFiles() {
  const { files, coming, error, retry, reload } = useMyFiles();
  const { uploads, start, retry: retryUpload, dismiss } = useUploads(reload);
  const fresh = useThumbnails(files);
  const { token } = useAuthed();
  const removeFile = useAction(api.myFiles.remove);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const remove = (file: MyFile) => {
    setRemoved((all) => new Set(all).add(thumbKey(file)));
    void removeFile({ token, webdlId: file.webdlId, fileId: file.fileId })
      .then(reload)
      .catch(() => setRemoved((all) => new Set([...all].filter((k) => k !== thumbKey(file)))));
  };
  const picker = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>(readView);
  const chooseView = (next: View) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {}
  };
  // What TorBox is still fetching shows how far along it is: asked again every half minute until it's done.
  useEffect(() => {
    if (!coming.length) return;
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [coming.length, reload]);
  const busy = uploads.length > 0 || coming.length > 0;
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return files?.filter((f) => !removed.has(thumbKey(f)) && words.every((w) => f.name.toLowerCase().includes(w)));
  }, [files, query, removed]);

  return (
    <main className="flex flex-col px-4 pt-20 pb-16 md:px-12 md:pt-24 short:pt-16">
      <Link to="/library" className="-ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-control px-2 text-body font-medium text-fg-muted hover:text-fg">
        <CaretLeftIcon aria-hidden /> Library
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="flex items-baseline gap-3 font-display text-display font-semibold md:text-hero">
            My files
            {files && <span aria-hidden className="font-sans text-subhead font-medium text-fg-faint tabular-nums">{files.length.toLocaleString()}</span>}
          </h1>
          <p className="mt-2 text-body text-fg-muted">Your own videos on TorBox. Only you see them.</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:flex-nowrap">
          {!!files?.length && (
            <label className="flex h-11 min-w-0 basis-full items-center gap-2 rounded-full bg-surface px-4 text-body sm:flex-1 sm:basis-auto lg:w-72 lg:flex-none">
              <MagnifyingGlassIcon aria-hidden className="shrink-0 text-fg-faint" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your files" aria-label="Search your files"
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
            </label>
          )}
          {!!files?.length && (
            <Segmented<View> label="Show as" value={view} onChange={chooseView}
              options={[{ value: "list", label: "List" }, { value: "grid", label: "Grid" }]} />
          )}
          <Button variant="primary" icon={<UploadSimpleIcon weight="bold" />} onClick={() => picker.current?.click()}>Add files</Button>
          <input ref={picker} type="file" multiple accept="video/*,.mkv,.m4v" hidden aria-label="Choose videos to add"
            onChange={(e) => { if (e.target.files?.length) start(e.target.files); e.target.value = ""; }} />
        </div>
      </header>

      {busy && (
        <section aria-label="Getting ready" className="mt-8 flex flex-col">
          <h2 className="text-caption font-medium text-fg-faint">Getting ready</h2>
          <ul className="mt-2 flex flex-col">
            {uploads.map((u) => <UploadRow key={u.key} upload={u} onRetry={() => retryUpload(u.key)} onDismiss={() => dismiss(u.key)} />)}
            {coming.filter((c) => !uploads.some((u) => u.state === "added" && u.name === c.name)).map((c) => <ComingRow key={c.webdlId} item={c} />)}
          </ul>
          {uploads.some((u) => u.state === "uploading" || u.state === "waiting") && (
            <p className="mt-2 text-caption text-fg-muted">Keep this page open until the uploads finish. Each goes to GoFile, then TorBox fetches it from there.</p>
          )}
        </section>
      )}

      <div className="mt-8">
        {error && !files ? (
          <EmptyState icon={<WarningCircleIcon />} title={error} description="TorBox didn’t answer. Your files are still there." action={<Button onClick={retry}>Try again</Button>} />
        ) : !shown ? (
          <p className="flex items-center gap-3 py-16 text-body text-fg-muted"><Spinner /> Reading your files on TorBox…</p>
        ) : files!.length === 0 ? (
          busy ? null : <EmptyState icon={<FilmStripIcon />} title="No files yet"
            description="Add videos from this computer, or links on the Mac mini with krida-files add. Each shows up here once TorBox has it." />
        ) : shown.length === 0 ? (
          <EmptyState icon={<MagnifyingGlassIcon />} title={`Nothing here matches “${query.trim()}”`} description="Check the spelling, or try fewer words."
            action={<Button onClick={() => setQuery("")}>Clear search</Button>} />
        ) : (
          <ul className={view === "grid" ? "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5" : "flex flex-col"}>
            {shown.map((f) => (view === "grid" ? <FileCard key={`${f.webdlId}.${f.fileId}`} file={f} picture={fresh[thumbKey(f)] ?? f.thumb} onRemove={() => remove(f)} /> : <FileRow key={`${f.webdlId}.${f.fileId}`} file={f} picture={fresh[thumbKey(f)] ?? f.thumb} onRemove={() => remove(f)} />))}
          </ul>
        )}
      </div>
    </main>
  );
}

function Progress({ value }: { value: number }) {
  return (
    <span aria-hidden className="mt-1.5 block h-1 w-full max-w-md overflow-hidden rounded-full bg-white/10">
      <span className="block h-full rounded-full bg-fg transition-[width] duration-500" style={{ width: `${Math.round(value * 100)}%` }} />
    </span>
  );
}

const UPLOAD_STATE: Record<Upload["state"], (u: Upload) => string> = {
  waiting: () => "Waiting to upload",
  uploading: (u) => `Uploading to GoFile · ${Math.floor((u.sent / (u.size || 1)) * 100)}% of ${formatSize(u.size) ?? "0 MB"}`,
  handing: () => "Handing it to TorBox…",
  added: () => "TorBox is fetching it",
  failed: (u) => `Couldn’t add it: ${u.error ?? "something went wrong"}`,
};

function UploadRow({ upload: u, onRetry, onDismiss }: { upload: Upload; onRetry: () => void; onDismiss: () => void }) {
  return (
    <li className="flex min-h-16 items-center gap-4 border-t border-line py-2 first:border-t-0">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-surface text-fg-muted">
        {u.state === "failed" ? <WarningCircleIcon /> : u.state === "uploading" || u.state === "handing" ? <Spinner /> : <UploadSimpleIcon />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-subhead font-medium">{fileFacts(u.name).title}</span>
        <span className={u.state === "failed" ? "text-caption text-danger" : "text-caption text-fg-muted tabular-nums"}>{UPLOAD_STATE[u.state](u)}</span>
        {u.state === "uploading" && <Progress value={u.sent / (u.size || 1)} />}
      </span>
      {u.state === "failed" && <Button onClick={onRetry}>Try again</Button>}
      {(u.state === "failed" || u.state === "added") && <IconButton label={`Hide ${u.name}`} onClick={onDismiss}><XIcon /></IconButton>}
    </li>
  );
}

function ComingRow({ item }: { item: Coming }) {
  return (
    <li className="flex min-h-16 items-center gap-4 border-t border-line py-2 first:border-t-0">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-surface text-fg-muted"><CloudArrowDownIcon /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-subhead font-medium">{fileFacts(item.name).title}</span>
        <span className="text-caption text-fg-muted tabular-nums">TorBox is getting it · {Math.round(item.progress * 100)}%</span>
        <Progress value={item.progress} />
      </span>
    </li>
  );
}

type View = "list" | "grid";
const VIEW_KEY = "krida.myFiles.view";
/** List or grid, kept per device. */
function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
}

/** What a row or card says under its title: quality, VR, size, when it was added, and where it was left. */
function useFacts(file: MyFile) {
  const { title, quality, vr } = fileFacts(file.name);
  const left = Number(localStorage.getItem(positionKey(file)) ?? 0);
  const facts = [quality, vr && "VR", formatSize(file.size), file.addedAt && `Added ${new Date(file.addedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`].filter(Boolean);
  return { title, facts: facts.join(" · "), left: left > 30 ? `Stopped at ${Math.floor(left / 60)} min` : null };
}

/** The file's picture once one is grabbed (thumbs.ts), with a play mark over it under the pointer. */
function Picture({ picture, className }: { picture?: string; className: string }) {
  return (
    <span aria-hidden className={cx("relative grid aspect-video shrink-0 place-items-center overflow-hidden bg-surface text-fg-muted img-outline", className)}>
      {picture && <img src={picture} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />}
      <span className={cx("relative grid size-9 place-items-center rounded-full", picture ? "bg-black/50 text-white opacity-0 group-hover/file:opacity-100" : "group-hover/file:bg-white group-hover/file:text-black")}>
        <PlayIcon weight="fill" />
      </span>
    </span>
  );
}

/** Removing a file asks once: the first press turns into Remove and Keep it. */
function RemoveButton({ title, onRemove, className }: { title: string; onRemove: () => void; className: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <IconButton label={`Remove ${title} from My files`} tone="glass" onClick={() => setAsking(true)}
        className={cx("[@media(hover:hover)]:opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100", className)}>
        <TrashIcon />
      </IconButton>
    );
  return (
    <span className={cx("flex items-center gap-1", className)}>
      <Button variant="danger" onClick={onRemove}>Remove</Button>
      <IconButton label="Keep it" tone="glass" onClick={() => setAsking(false)}><XIcon /></IconButton>
    </span>
  );
}

function FileRow({ file, picture, onRemove }: { file: MyFile; picture?: string; onRemove: () => void }) {
  const { title, facts, left } = useFacts(file);
  return (
    <li className="group/file relative border-t border-line first:border-t-0">
      <RemoveButton title={title} onRemove={onRemove} className="absolute top-1/2 right-0 z-1 -translate-y-1/2" />
      <Link to={`/files/${file.webdlId}/${file.fileId}`} title={file.name}
        className="-mx-3 flex min-h-16 items-center gap-4 rounded-control py-2 pr-16 pl-3 hover:bg-white/4">
        <Picture picture={picture} className="w-24 rounded-[8px] md:w-32" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-subhead font-medium">{title}</span>
          <span className="truncate text-caption text-fg-muted tabular-nums">
            {facts}
            {left && <span className="text-fg-faint"> · {left}</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

function FileCard({ file, picture, onRemove }: { file: MyFile; picture?: string; onRemove: () => void }) {
  const { title, facts, left } = useFacts(file);
  return (
    <li className="group/file relative min-w-0">
      <RemoveButton title={title} onRemove={onRemove} className="absolute top-2 right-2 z-1" />
      <Link to={`/files/${file.webdlId}/${file.fileId}`} title={file.name} className="press-soft flex flex-col gap-2">
        <Picture picture={picture} className="w-full rounded-[12px]" />
        <span className="flex min-w-0 flex-col px-0.5">
          <span className="line-clamp-2 text-body font-medium">{title}</span>
          <span className="truncate text-caption text-fg-muted tabular-nums">{left ?? facts}</span>
        </span>
      </Link>
    </li>
  );
}
