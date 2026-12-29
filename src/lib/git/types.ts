export type Tree = Record<string, string>;

export interface Commit {
  id: string;
  parents: string[];
  message: string;
  tree: Tree;
  time: number;
  author: string;
}

export type Head =
  | { kind: "branch"; name: string }
  | { kind: "detached"; id: string };

export interface Conflict {
  base?: string;
  ours?: string;
  theirs?: string;
}

/** A multi-step operation that is waiting for the user. */
export type Operation =
  | { type: "merge"; theirs: string; message: string; orig: string }
  | {
      type: "cherry-pick" | "revert" | "rebase";
      orig: string;
      /** Commits still to replay, next first. */
      todo: string[];
      /** The commit that stopped with a conflict, until it is committed. */
      current: string | null;
      /** Rebase only: the branch to move once every commit is replayed. */
      branch: string | null;
    };

export interface StashEntry {
  message: string;
  base: string;
  work: Tree;
  untracked: Tree;
}

export interface Hosted {
  branches: Record<string, string>;
  tags: Record<string, string>;
}

/** Everything about the simulated machine. Plain JSON, no methods. */
export interface Repo {
  dir: string;
  initialized: boolean;
  /** Object store, shared with the hosted remotes. */
  commits: Record<string, Commit>;
  branches: Record<string, string>;
  tags: Record<string, string>;
  tagNotes: Record<string, string>;
  head: Head;
  index: Tree;
  work: Tree;
  conflicts: Record<string, Conflict>;
  op: Operation | null;
  origHead: string | null;
  previous: string | null;
  remotes: Record<string, string>;
  /** Remote-tracking refs, keyed "origin/main". */
  remoteRefs: Record<string, string>;
  upstream: Record<string, string>;
  /** Pretend servers, keyed by URL. */
  hosted: Record<string, Hosted>;
  stash: StashEntry[];
  /** Newest first, so index n is HEAD@{n}. */
  reflog: { id: string; message: string }[];
  config: Record<string, string>;
  bisect: { bad: string | null; good: string[]; start: Head } | null;
  clock: number;
}

export type Tone = "err" | "add" | "del" | "dim" | "strong" | "cmd";

export interface Line {
  text: string;
  tone?: Tone;
}

export class GitError extends Error {}
