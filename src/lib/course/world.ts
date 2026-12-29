import { commitOnServer, headId, storeCommit, treeOf, emptyRepo, normalize, resolve, subject, ancestors, newestFirst, getStatus } from "@/lib/git/repo";
import { run } from "@/lib/git/shell";
import type { Checkout, Repo } from "@/lib/git/types";
import type { Move, SessionEvent } from "./types";

/** Builds the starting state of an exercise with ordinary commands. */
export class World {
  constructor(public repo: Repo = emptyRepo()) {}

  sh(...commands: string[]) {
    for (const command of commands) {
      const res = run(this.repo, command);
      this.repo = res.repo;
    }
    return this;
  }

  write(files: Record<string, string>) {
    this.repo = structuredClone(this.repo);
    for (const [path, text] of Object.entries(files)) this.repo.work[path] = normalize(text);
    return this;
  }

  commit(message: string, files: Record<string, string>) {
    return this.write(files).sh("git add -A", `git commit -m "${message}"`);
  }

  server(url: string) {
    this.repo = structuredClone(this.repo);
    this.repo.hosted[url] ??= { branches: {}, tags: {} };
    return this;
  }

  teammate(url: string, author: string, message: string, files: Record<string, string>, branch = "main") {
    this.repo = structuredClone(this.repo);
    commitOnServer(this.repo, url, branch, author, message, files);
    return this;
  }

  /** A pull request on top of the current commit, which only the server knows about. */
  pullRequest(url: string, number: number, author: string, message: string, files: Record<string, string>) {
    this.repo = structuredClone(this.repo);
    const base = headId(this.repo)!;
    const tree = { ...treeOf(this.repo, base), ...Object.fromEntries(Object.entries(files).map(([p, t]) => [p, normalize(t)])) };
    this.repo.hosted[url].refs = { ...this.repo.hosted[url].refs, [`pull/${number}/head`]: storeCommit(this.repo, { parents: [base], message, tree, time: this.repo.clock, author }) };
    return this;
  }
}

export const cmds = (...list: string[]): SessionEvent[] => list.map((cmd) => ({ cmd }));
export const save = (file: string, text: string): SessionEvent => ({ file, text: normalize(text) });

/** A change to make in the editor that git opened, in words and as pattern swaps for the tests. */
export const edit = (say: string, ...swaps: [string, string][]): Move => ({ say, swaps });

/* Questions the checks ask about a repository. */

export const subjects = (r: Repo, rev: string) => {
  const id = resolve(r, rev);
  return id ? newestFirst(r, ancestors(r, id)).map(subject) : [];
};
export const fileAt = (r: Repo, rev: string, path: string): string | undefined => {
  const id = resolve(r, rev);
  return id ? r.commits[id].tree[path] : undefined;
};
export const checkoutOf = (r: Repo, dir: string): Checkout | undefined => (r.dir === dir ? r : r.others[dir]);
export const on = (r: Repo, branch: string) => r.head.kind === "branch" && r.head.name === branch;
export const settled = (r: Repo) => getStatus(r).clean && !r.op;
export const parentsOf = (r: Repo, rev: string) => {
  const id = resolve(r, rev);
  return id ? r.commits[id].parents : [];
};
export const has = (r: Repo, rev: string, other: string | undefined) => {
  const id = resolve(r, rev);
  return !!id && !!other && ancestors(r, id).has(other);
};
