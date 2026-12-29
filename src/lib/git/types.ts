import type { Statement } from "./syntax";

export type Tree = Record<string, string>;

export interface Commit {
  id: string;
  parents: string[];
  message: string;
  tree: Tree;
  time: number;
  author: string;
  /** Only when it is not the made-up address that goes with the name. */
  email?: string;
}

export type Head =
  | { kind: "branch"; name: string }
  | { kind: "detached"; id: string };

export interface Conflict {
  base?: string;
  ours?: string;
  theirs?: string;
}

/** One line of a rebase to-do list. Cherry-pick and revert only use "pick". Lines without a commit have an empty id. */
export interface Pick {
  action: "pick" | "reword" | "edit" | "squash" | "fixup" | "drop" | "exec" | "break" | "update-ref";
  id: string;
  text?: string;
}

/** A multi-step operation that is waiting for the user. */
export type Operation =
  | { type: "merge"; theirs: string; message: string; orig: string }
  | {
      type: "cherry-pick" | "revert" | "rebase";
      orig: string;
      /** Commits still to replay, next first. */
      todo: Pick[];
      /** The commit that stopped with a conflict, until it is committed. */
      current: string | null;
      action?: Pick["action"];
      /** Set while "edit" has paused the rebase: the commit being edited. */
      stopped?: string;
      /** Messages collected while squash and fixup lines pile onto one commit. */
      meld?: { messages: string[]; ask: boolean };
      /** For merge commits: which parent to compare with, from 1. */
      mainline?: number;
      noCommit?: boolean;
      favor?: "ours" | "theirs";
      signoff?: boolean;
      /** Keep commits that turn out to change nothing. */
      empty?: boolean;
      /** Rebase only: copy commits even when nothing below them moved. */
      force?: boolean;
      /** Rebase --update-refs: branches to move along at the end. */
      refs?: Record<string, string>;
      /** cherry-pick -x: note the origin in the message. */
      note?: boolean;
      /** Rebase only: the branch to move once every commit is replayed. */
      branch: string | null;
    };

export interface StashEntry {
  /** The commit that holds it, so git show can read it. */
  id: string;
  /** The staging area at the time, for pop --index. */
  index: Tree;
  message: string;
  base: string;
  work: Tree;
  untracked: Tree;
}

export interface Hosted {
  branches: Record<string, string>;
  tags: Record<string, string>;
  /** Anything else a server offers, such as pull/123/head. */
  refs?: Record<string, string>;
  notes?: Record<string, string>;
}

/** A file git asked the user to edit, and what to do once it is saved. */
export interface Editor {
  path: string;
  text: string;
  resume:
    | { type: "commit" | "tag"; argv: string[] }
    | { type: "todo"; upstream: string | null; onto: string | null; opts?: { favor?: "ours" | "theirs"; force?: boolean } }
    | { type: "edit-todo" }
    | { type: "reword" };
}

/** `git add -p` waiting for an answer about one hunk. */
export interface PatchPrompt {
  mode: "stage" | "unstage" | "discard" | "stash";
  /** For a stash: its message, and the files it will hold. */
  message: string;
  taken: Tree;
  files: string[];
  /** Hunks left in the first file. Each is a list of change-block numbers. */
  hunks: number[][];
  total: number;
  accepted: number[];
}

/** The part of the state every worktree has for itself. */
export interface Checkout {
  head: Head;
  index: Tree;
  work: Tree;
  conflicts: Record<string, Conflict>;
  op: Operation | null;
  origHead: string | null;
  previous: string | null;
  /** Newest first, so index n is HEAD@{n}. */
  reflog: { id: string; message: string }[];
  bisect: { bad: string | null; good: string[]; start: Head; skip?: string[]; log?: string[] } | null;
  /** Folders made with mkdir, which git itself does not see. */
  dirs: string[];
  /** Folders kept by sparse-checkout, or null when everything is. */
  sparse: string[] | null;
  /** Submodules that have been downloaded, by path. */
  modules: Record<string, Repo>;
  /** Conflicts rerere is watching: path to a fingerprint. */
  watching: Record<string, string>;
}

/** Everything about the simulated machine. Plain JSON, no methods. */
export interface Repo extends Checkout {
  dir: string;
  /** Folder inside the project, "" for the top. */
  cwd: string;
  /** True when the user has moved up out of the project. */
  atHome: boolean;
  /** The other worktrees, by folder name. The current one lives in this object. */
  others: Record<string, Checkout & { missing?: boolean; /** The reason given to git worktree lock. */ locked?: string }>;
  /** Where `git init` or `git clone` ran. */
  mainDir: string;
  editor: Editor | null;
  prompt: PatchPrompt | null;
  notes: Record<string, string>;
  hooks: Record<string, { text: string; exec: boolean }>;
  /** Trees stored by hand with write-tree. */
  trees: Record<string, Tree>;
  /** Conflict resolutions remembered by rerere. */
  resolutions: Record<string, string>;
  lastMessage: string;
  /** Shell variables. */
  vars: Record<string, string>;
  /** What is left of a command line while git waits for the editor. */
  pending: Statement[];
  funcs: Record<string, Statement[]>;
  jobs: Job[];
  initialized: boolean;
  /** Object store, shared with the hosted remotes. */
  commits: Record<string, Commit>;
  branches: Record<string, string>;
  tags: Record<string, string>;
  tagNotes: Record<string, string>;
  remotes: Record<string, string>;
  /** Remote-tracking refs, keyed "origin/main". */
  remoteRefs: Record<string, string>;
  upstream: Record<string, string>;
  /** Pretend servers, keyed by URL. */
  hosted: Record<string, Hosted>;
  stash: StashEntry[];
  autostash: StashEntry | null;
  fetchHead: string | null;
  /** The oldest commits of a shallow clone, with the parents that were left behind. */
  shallow: Record<string, string[]>;
  config: Record<string, string>;
  clock: number;
}

/** A command started with &. It keeps the folder and variables it began with. */
export interface Job {
  id: number;
  pid: number;
  text: string;
  body: Statement[];
  /** Typed lines until it ends by itself. */
  left: number;
  dir: string;
  cwd: string;
  atHome: boolean;
  vars: Record<string, string>;
  funcs: Record<string, Statement[]>;
}

export type Tone = "err" | "add" | "del" | "dim" | "strong" | "cmd";

export interface Line {
  text: string;
  tone?: Tone;
}

export class GitError extends Error {}
