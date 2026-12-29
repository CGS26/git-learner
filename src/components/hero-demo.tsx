"use client";

import { useState } from "react";
import { CommitGraph } from "@/components/commit-graph";
import { GitEditor } from "@/components/file-editor";
import { Terminal } from "@/components/terminal";
import { apply, begin } from "@/lib/course/session";
import type { Playground } from "@/lib/course/types";

/** Runs in memory only. The home page has nothing worth saving. */
const demo: Playground = {
  kind: "playground",
  id: "hero",
  title: "Demo",
  summary: "",
  seed: (w) =>
    w.sh("git init")
      .commit("Open the shop", { "shop.js": "open();" })
      .sh("git switch -c idea")
      .commit("Try a new sign", { "sign.txt": "Hello" })
      .sh("git switch main")
      .commit("Sweep the floor", { "floor.txt": "clean" }),
};

export function HeroDemo() {
  const [session, setSession] = useState(() => begin(demo));
  return (
    <div className="flex min-w-0 flex-col border-4 border-background">
      <CommitGraph repo={session.repo} className="h-48 bg-background py-2 text-ink" />
      <Terminal
        session={session}
        onCommand={(cmd) => setSession((s) => apply(demo, s, { cmd }))}
        placeholder="git merge idea"
        className="h-48"
      />
      <GitEditor session={session} onDone={(event) => setSession((s) => apply(demo, s, event))} />
    </div>
  );
}
