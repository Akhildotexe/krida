import { useMemo, useState } from "react";
import { Link, Navigate } from "react-router";
import { CaretLeftIcon, FilmStripIcon, MagnifyingGlassIcon, PlayIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useAuthed } from "../../data/session";
import { formatSize } from "../../ui/format";
import { Button, EmptyState, Spinner } from "../../ui/ui";
import { fileFacts } from "./names";
import { positionKey, useMyFiles, type MyFile } from "./useMyFiles";

/** My files: the owner's own videos on TorBox, his alone. A row plays its file; no party, no Library. */
export function MyFilesPage() {
  const { me } = useAuthed();
  if (!me.owner) return <Navigate to="/library" replace />;
  return <MyFiles />;
}

function MyFiles() {
  const { files, error, retry } = useMyFiles();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return files?.filter((f) => words.every((w) => f.name.toLowerCase().includes(w)));
  }, [files, query]);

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
        {!!files?.length && (
          <label className="flex h-11 w-full items-center gap-2 rounded-full bg-surface px-4 text-body lg:w-72">
            <MagnifyingGlassIcon aria-hidden className="shrink-0 text-fg-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your files" aria-label="Search your files"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-faint" />
          </label>
        )}
      </header>

      <div className="mt-8">
        {error && !files ? (
          <EmptyState icon={<WarningCircleIcon />} title={error} description="TorBox didn’t answer. Your files are still there." action={<Button onClick={retry}>Try again</Button>} />
        ) : !shown ? (
          <p className="flex items-center gap-3 py-16 text-body text-fg-muted"><Spinner /> Reading your files on TorBox…</p>
        ) : files!.length === 0 ? (
          <EmptyState icon={<FilmStripIcon />} title="No files yet"
            description="Add links on the Mac mini with krida-files add. Each video shows up here once TorBox has it." />
        ) : shown.length === 0 ? (
          <EmptyState icon={<MagnifyingGlassIcon />} title={`Nothing here matches “${query.trim()}”`} description="Check the spelling, or try fewer words."
            action={<Button onClick={() => setQuery("")}>Clear search</Button>} />
        ) : (
          <ul className="flex flex-col">
            {shown.map((f) => <FileRow key={`${f.webdlId}.${f.fileId}`} file={f} />)}
          </ul>
        )}
      </div>
    </main>
  );
}

function FileRow({ file }: { file: MyFile }) {
  const { title, quality, vr } = fileFacts(file.name);
  const left = Number(localStorage.getItem(positionKey(file)) ?? 0);
  const facts = [quality, vr && "VR", formatSize(file.size), file.addedAt && `Added ${new Date(file.addedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`].filter(Boolean);
  return (
    <li className="border-t border-line first:border-t-0">
      <Link to={`/files/${file.webdlId}/${file.fileId}`} title={file.name}
        className="group/row -mx-3 flex min-h-16 items-center gap-4 rounded-control px-3 py-2 hover:bg-white/4">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-surface text-fg-muted group-hover/row:bg-white group-hover/row:text-black">
          <PlayIcon weight="fill" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-subhead font-medium">{title}</span>
          <span className="truncate text-caption text-fg-muted tabular-nums">
            {facts.join(" · ")}
            {left > 30 && <span className="text-fg-faint"> · Stopped at {Math.floor(left / 60)} min</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}
