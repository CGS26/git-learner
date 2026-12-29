import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getStatus, isIgnored } from "@/lib/git/repo";
import type { Repo } from "@/lib/git/types";
import { cn } from "@/lib/utils";

interface Entry {
  path: string;
  note: string;
  /** Not on disk, so there is nothing to open. */
  gone?: boolean;
  loud?: boolean;
}

function groups(r: Repo): { title: string; empty?: string; files: Entry[] }[] {
  const onDisk = Object.keys(r.work).sort();
  if (!r.initialized) return [{ title: "On disk", files: onDisk.map((path) => ({ path, note: "" })) }];
  const st = getStatus(r);
  const entry = (c: { path: string; kind: string }): Entry => ({
    path: c.path,
    note: c.kind === "new file" ? "new" : c.kind,
    gone: r.work[c.path] === undefined,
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
      files: onDisk.filter((p) => !busy.has(p)).map((path) => ({ path, note: !(path in r.index) && isIgnored(r, path) ? "ignored" : "" })),
    },
  ];
}

export function FilesPanel({ repo, onOpen, onNew, className }: { repo: Repo; onOpen: (path: string) => void; onNew: () => void; className?: string }) {
  return (
    <section className={cn("overflow-auto p-4", className)} aria-label="Files">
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
                    disabled={f.gone}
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
