"use client";

import { useState } from "react";
import { RotateCcwIcon, Undo2Icon } from "lucide-react";
import { Brief } from "@/components/brief";
import { CommitGraph } from "@/components/commit-graph";
import { FileEditor, type EditorTarget } from "@/components/file-editor";
import { FilesPanel } from "@/components/files-panel";
import { Terminal } from "@/components/terminal";
import { Button } from "@/components/ui/button";
import { lessons, playground, problems } from "@/lib/course";
import { dispatch, restart, sessionOf, undo, useProgress } from "@/lib/progress";

export function Workspace({ id }: { id: string }) {
  const exercise = [...lessons, ...problems, playground].find((e) => e.id === id)!;
  const progress = useProgress();
  const session = sessionOf(exercise, progress.sessions[id]);
  const { repo } = session;
  const [editor, setEditor] = useState<{ open: boolean; target: EditorTarget }>({
    open: false,
    target: { path: null, text: "", key: 0 },
  });

  const edit = (path: string | null, text: string) =>
    setEditor((e) => ({ open: true, target: { path, text, key: e.target.key + 1 } }));

  function onCommand(cmd: string) {
    const next = dispatch(exercise, { cmd });
    if (next.open) edit(next.open, next.repo.work[next.open] ?? "");
  }

  return (
    <main className="grid flex-1 lg:min-h-0 lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
      <Brief
        exercise={exercise}
        session={session}
        hintsOpen={progress.hints[id] ?? 0}
        className="lg:overflow-y-auto lg:border-r"
      />
      <div className="grid min-w-0 max-lg:grid-rows-[auto_auto] lg:min-h-0 lg:grid-rows-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="grid min-w-0 max-lg:order-2 max-lg:border-t sm:grid-cols-[minmax(0,1fr)_17rem] lg:min-h-0">
          <CommitGraph repo={repo} showLost={exercise.kind !== "problem"} className="py-2 max-lg:max-h-96" />
          <FilesPanel
            repo={repo}
            onOpen={(path) => edit(path, repo.work[path] ?? "")}
            onNew={() => edit(null, "")}
            className="max-sm:border-t sm:border-l"
          />
        </div>
        <div className="flex min-w-0 flex-col bg-ink lg:min-h-0">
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
            className="min-h-0 flex-1 max-lg:h-80 max-lg:flex-none"
          />
        </div>
      </div>
      <FileEditor
        {...editor}
        taken={Object.keys(repo.work)}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onSave={(file, text) => {
          if (repo.work[file] !== text) dispatch(exercise, { file, text });
          setEditor((e) => ({ ...e, open: false }));
        }}
      />
    </main>
  );
}
