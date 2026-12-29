import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { currentBranch, getStatus, isIgnored } from "@/lib/git/repo";
import { isLink } from "@/lib/git/sha1";
import type { Repo } from "@/lib/git/types";
import { cn } from "@/lib/utils";

interface Entry {
  path: string;
  note: string;
  /** Not on disk, so there is nothing to open. */
  gone?: boolean;
  loud?: boolean;
  /** A submodule, which is a folder. */
  folder?: boolean;
}

function groups(r: Repo): { title: string; empty?: string; files: Entry[] }[] {
  const onDisk = Object.keys(r.work).sort();
  if (!r.initialized) return [{ title: "On disk", files: onDisk.map((path) => ({ path, note: "" })) }];
  const st = getStatus(r);
  const entry = (c: { path: string; kind: string }): Entry => ({
    path: c.path,
    note: c.kind === "new file" ? "new" : c.kind,
    gone: r.work[c.path] === undefined,
    folder: isLink(r.work[c.path]),
  });
  const busy = new Set([...st.staged, ...st.unstaged].map((c) => c.path).concat(st.untracked, st.conflicts));
  return [
    {
      title: "Not staged",
      empty: "No changes",
      files: [
        ...st.conflicts.map((path) => ({ path, note: "conflict", loud: true, gone: r.work[path] === undefined })),
        ...st.unstaged.map(entry),
        ...st.untracked.map((path) => ({ path, note: "untracked" })),
      ],
    },
    { title: "Staged for commit", empty: "Nothing staged", files: st.staged.map(entry) },
    {
      title: "Unchanged",
      files: onDisk.filter((p) => !busy.has(p)).map((path) => ({ path, folder: isLink(r.work[path]), note: isLink(r.work[path]) ? "submodule" : !(path in r.index) && isIgnored(r, path) ? "ignored" : "" })),
    },
  ];
}

export function FilesPanel({ repo, worktrees, onOpen, onNew, onVisit, className }: {
  repo: Repo;
  /** The machine as a whole, for its list of worktrees. */
  worktrees: Repo;
  onOpen: (path: string) => void;
  onNew: () => void;
  onVisit: (dir: string) => void;
  className?: string;
}) {
  const others = Object.entries(worktrees.others);
  return (
    <section className={cn("overflow-auto p-4", className)} aria-label="Files">
      {others.length > 0 && (
        <div className="mb-4 border-b pb-4">
          <h3 className="text-sm font-extrabold">Worktrees</h3>
          <ul className="font-mono text-sm">
            <li className="flex min-h-8 items-center gap-2">
              <span className="break-all">~/{worktrees.dir}</span>
              <span className="ml-auto rounded-sm bg-signal px-1 font-sans text-xs font-extrabold">{currentBranch(worktrees) ?? "detached"}</span>
            </li>
            {others.map(([dir, o]) => (
              <li key={dir}>
                <button
                  type="button" disabled={o.missing} onClick={() => onVisit(dir)}
                  className="-mx-2 flex min-h-8 w-[calc(100%+1rem)] items-center gap-2 rounded-sm px-2 text-left hover:bg-mist disabled:pointer-events-none"
                >
                  <span className={cn("break-all", o.missing && "line-through")}>~/{dir}</span>
                  <span className="ml-auto font-sans text-xs text-muted-foreground">{o.head.kind === "branch" ? o.head.name : "detached"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups(repo)
        .filter((g) => g.files.length || g.empty)
        .map((g) => (
          <div key={g.title} className="mb-4">
            <h3 className="text-sm font-extrabold">{g.title}</h3>
            {!g.files.length && <p className="py-1 text-sm text-muted-foreground">{g.empty}</p>}
            <ul>
              {g.files.map((f) => (
                <li key={f.path} className="animate-arrive">
                  <button
                    type="button"
                    disabled={f.gone || f.folder}
                    onClick={() => onOpen(f.path)}
                    className="-mx-2 flex min-h-8 w-[calc(100%+1rem)] items-center gap-2 rounded-sm px-2 text-left font-mono text-sm hover:bg-mist disabled:pointer-events-none"
                  >
                    <span className={cn("min-w-0 break-all", f.gone && "line-through")}>{f.path}</span>
                    {f.note && (
                      <span className={cn("ml-auto shrink-0 font-sans text-xs", f.loud ? "rounded-sm bg-signal px-1 font-extrabold" : "text-muted-foreground")}>
                        {f.note}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      <Button variant="outline" size="sm" onClick={onNew}>
        <PlusIcon /> New file
      </Button>
    </section>
  );
}
