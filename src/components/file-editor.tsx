"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Session } from "@/lib/course/session";
import type { SessionEvent } from "@/lib/course/types";
import { activeRepo, normalize } from "@/lib/git/repo";

export interface EditorTarget {
  /** Null means a new file that still needs a name. */
  path: string | null;
  text: string;
  /** Changes on every opening, so the draft starts fresh. */
  key: number;
  /** Opened by git, which waits until it is closed. */
  git?: boolean;
}

function EditorForm({ target, taken, onSave, onDiscard }: {
  target: EditorTarget;
  taken: string[];
  onSave: (path: string, text: string) => void;
  onDiscard?: () => void;
}) {
  const [name, setName] = useState("");
  const [text, setText] = useState(target.text);
  const path = target.path ?? name.trim().replace(/^(\.?\/)+/, "");
  const clash = target.path === null && taken.includes(path);
  const valid = target.path !== null || /^[^\s/][^\s]*[^\s/]$|^[^\s/]$/.test(path) && !path.startsWith(".git/") && path !== ".git" && !clash;
  const submit = () => valid && onSave(path, normalize(text.replace(/\r\n/g, "\n")));
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-4 px-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "Enter")) {
          e.preventDefault();
          submit();
        }
      }}
    >
      {target.path === null && (
        <label className="flex flex-col gap-2 font-extrabold">
          File name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="notes.txt"
            autoFocus
            spellCheck={false}
            autoCapitalize="off"
            aria-describedby="name-note"
            className="h-10 rounded-md border border-pine bg-background px-3 font-mono text-base font-normal"
          />
          <span id="name-note" className="min-h-5 text-sm font-normal" role="status">
            {clash ? "That file exists already. Open it from the files panel." : ""}
          </span>
        </label>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`Contents of ${target.path ?? "the new file"}`}
        autoFocus={target.path !== null}
        spellCheck={false}
        autoCapitalize="off"
        className="min-h-40 flex-1 resize-none rounded-md bg-ink p-4 font-mono text-base leading-6 text-background caret-signal sm:text-sm sm:leading-6"
      />
      <SheetFooter className="px-0">
        <Button type="submit" disabled={!valid}>
          {target.git ? "Save and close" : "Save file"}
        </Button>
        {onDiscard && <Button type="button" variant="outline" onClick={onDiscard}>Close without saving</Button>}
      </SheetFooter>
    </form>
  );
}

/** The editor that git opens by itself, for a message or a rebase plan. */
export function GitEditor({ session, onDone }: { session: Session; onDone: (event: SessionEvent) => void }) {
  const { editor } = activeRepo(session.repo);
  return (
    <FileEditor
      open={!!editor}
      target={{ path: editor?.path ?? ".git/COMMIT_EDITMSG", text: editor?.text ?? "", key: session.events.length, git: true }}
      taken={[]}
      onClose={() => editor && onDone({ editor: editor.text })}
      onSave={(_, text) => onDone({ editor: text })}
    />
  );
}

export function FileEditor({
  target, open, taken, onClose, onSave,
}: {
  target: EditorTarget;
  open: boolean;
  taken: string[];
  onClose: () => void;
  onSave: (path: string, text: string) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next, details) => {
      // A stray click must not end a rebase plan or a commit message.
      if (!next && (!target.git || details.reason === "close-press")) onClose();
    }}>
      <SheetContent className="w-full data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="font-mono text-base font-extrabold break-all">{target.path ?? "New file"}</SheetTitle>
          <SheetDescription>
            {!target.git ? "Saving writes the file to disk. It does not stage or commit it."
              : target.path?.endsWith("todo") ? "This is the plan for your rebase, oldest commit first. Change the word at the start of a line, or move and delete lines."
              : "Git is waiting for a message. Lines that start with # are left out."}
          </SheetDescription>
        </SheetHeader>
        <EditorForm key={target.key} target={target} taken={taken} onSave={onSave} onDiscard={target.git ? onClose : undefined} />
      </SheetContent>
    </Sheet>
  );
}
