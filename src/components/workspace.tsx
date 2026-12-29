"use client";

import { useState } from "react";
import { RotateCcwIcon, Undo2Icon } from "lucide-react";
import { Brief } from "@/components/brief";
import { CommitGraph } from "@/components/commit-graph";
import { FileEditor, GitEditor, type EditorTarget } from "@/components/file-editor";
import { FilesPanel } from "@/components/files-panel";
import { Terminal } from "@/components/terminal";
import { Button } from "@/components/ui/button";
import { readFile } from "@/lib/git/files";
import { activeRepo, moduleAt } from "@/lib/git/repo";
import { cn } from "@/lib/utils";
import { lessons, playground, problems } from "@/lib/course";
import { dispatch, restart, sessionOf, undo, useProgress } from "@/lib/progress";

type Tab = "brief" | "files" | "graph";

export function Workspace({ id }: { id: string }) {
  const exercise = [...lessons, ...problems, playground].find((e) => e.id === id)!;
  const progress = useProgress();
  const session = sessionOf(exercise, progress.sessions[id]);
  const { repo } = session;
  // Inside a submodule, the panels show that repository.
  const here = activeRepo(repo);
  const inside = here === repo ? "" : `${moduleAt(repo)}/`;
  const [tab, setTab] = useState<Tab>("brief");
  const shown = (t: Tab) => (tab === t ? "" : "max-lg:hidden");
  const [editor, setEditor] = useState<{ open: boolean; target: EditorTarget }>({
    open: false,
    target: { path: null, text: "", key: 0 },
  });

  const edit = (path: string | null, text: string) =>
    setEditor((e) => ({ open: true, target: { path, text, key: e.target.key + 1 } }));

  function onCommand(cmd: string) {
    const next = dispatch(exercise, { cmd });
    if (next.open) edit(next.open, readFile(next.repo, next.open) ?? "");
    if (next.done && !session.done) setTab("brief");
  }

  return (
    <main className="grid min-h-0 flex-1 max-lg:grid-cols-[minmax(0,1fr)] max-lg:grid-rows-[auto_minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
      <div className="flex gap-1 border-b px-2 lg:hidden" role="group" aria-label="What to show above the terminal">
        {([["brief", exercise.kind === "lesson" ? "Steps" : exercise.kind === "problem" ? "Problem" : "Ideas"], ["files", "Files"], ["graph", "Graph"]] as const).map(([t, name]) => (
          <button
            key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
            className={cn("h-12 border-b-4 px-3 text-sm", tab === t ? "border-pine font-extrabold" : "border-transparent")}
          >
            {name}
          </button>
        ))}
      </div>
      <Brief
        exercise={exercise}
        session={session}
        hintsOpen={progress.hints[id] ?? 0}
        className={cn("overflow-y-auto lg:border-r", shown("brief"))}
      />
      <div className="max-lg:contents lg:grid lg:min-h-0 lg:min-w-0 lg:grid-rows-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="max-lg:contents lg:grid lg:min-h-0 lg:min-w-0 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <CommitGraph repo={here} showLost={exercise.kind !== "problem"} className={cn("py-2", shown("graph"))} />
          <FilesPanel
            repo={here}
            worktrees={repo}
            onOpen={(path) => edit(inside + path, here.work[path] ?? "")}
            onNew={() => edit(null, "")}
            onVisit={(dir) => onCommand(`cd ~/${dir}`)}
            className={cn("lg:border-l", shown("files"))}
          />
        </div>
        <div className="flex min-h-0 min-w-0 flex-col bg-ink">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-pine-line px-4 text-background">
            <h2 className="mr-auto text-sm font-extrabold">Terminal</h2>
            <Button
              variant="ghost" size="sm" disabled={!session.events.length} onClick={() => undo(exercise)}
              className="hover:bg-pine hover:text-background"
            >
              <Undo2Icon /> Undo
            </Button>
            <Button
              variant="ghost" size="sm" disabled={!session.events.length} onClick={() => restart(exercise)}
              className="hover:bg-pine hover:text-background"
            >
              <RotateCcwIcon /> Restart
            </Button>
          </div>
          <Terminal
            key={id}
            session={session}
            onCommand={onCommand}
            placeholder={session.events.length ? undefined : "type a command, or help"}
            className="min-h-0 flex-1"
          />
        </div>
      </div>
      <FileEditor
        {...editor}
        taken={Object.keys(here.work).map((p) => inside + p)}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onSave={(file, text) => {
          if (readFile(repo, file) !== text) dispatch(exercise, { file, text });
          setEditor((e) => ({ ...e, open: false }));
        }}
      />
      <GitEditor
        session={session}
        onDone={(event) => {
          if (dispatch(exercise, event).done && !session.done) setTab("brief");
        }}
      />
    </main>
  );
}
