import { changedPaths, mergeText, type MergeLabels } from "./diff";
import { GitError, type Checkout, type Commit, type Conflict, type Repo, type Tree } from "./types";

export function emptyCheckout(): Checkout {
  return {
    head: { kind: "branch", name: "main" },
    index: {},
    work: {},
    conflicts: {},
    op: null,
    origHead: null,
    previous: null,
    reflog: [],
    bisect: null,
    dirs: [],
    sparse: null,
    modules: {},
    watching: {},
  };
}

/** Make another worktree the current one. */
export function enterWorktree(r: Repo, dir: string) {
  if (dir === r.dir) return;
  const next = r.others[dir];
  const mine = Object.fromEntries(Object.keys(emptyCheckout()).map((k) => [k, r[k as keyof Checkout]]));
  r.others[r.dir] = mine as unknown as Checkout;
  delete r.others[dir];
  Object.assign(r, next);
  r.dir = dir;
  r.cwd = "";
}

/** The worktree that has a branch checked out, other than this one. */
export const branchInUse = (r: Repo, branch: string) =>
  Object.keys(r.others).find((d) => {
    const { head } = r.others[d];
    return head.kind === "branch" && head.name === branch;
  });

/** The submodule the user is standing in, if any. */
export const moduleAt = (r: Repo, path = r.cwd) =>
  Object.keys(r.modules).find((m) => r.work[m] !== undefined && (path === m || path.startsWith(m + "/")));

/** The repository that commands act on: this one, or the submodule around the current folder. */
export function activeRepo(r: Repo): Repo {
  const path = r.atHome ? undefined : moduleAt(r);
  return path === undefined ? r : activeRepo({ ...r.modules[path], commits: r.commits, hosted: r.hosted, cwd: r.cwd.slice(path.length + 1) });
}

/** Join a typed path to a folder. Undefined when it climbs out of the project. */
export function joinPath(cwd: string, path: string): string | undefined {
  const out = cwd ? cwd.split("/") : [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (out.pop() === undefined) return undefined;
  }
  return out.join("/");
}

/** A path as seen from the current folder. */
export function relativePath(cwd: string, path: string): string {
  if (!cwd) return path;
  const from = cwd.split("/");
  const to = path.split("/");
  while (from.length && to.length > 1 && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return "../".repeat(from.length) + to.join("/");
}

/** Is a tracked path inside the folders that sparse-checkout keeps? */
export function inSparse(r: Repo, path: string): boolean {
  if (!r.sparse) return true;
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  return dir === "" || r.sparse.some((s) => dir === s || dir.startsWith(s + "/") || s.startsWith(dir + "/"));
}

export function emptyRepo(dir = "project"): Repo {
  return {
    dir,
    mainDir: dir,
    cwd: "",
    atHome: false,
    others: {},
    editor: null,
    prompt: null,
    notes: {},
    hooks: {},
    trees: {},
    resolutions: {},
    lastMessage: "",
    vars: {},
    pending: [],
    funcs: {},
    jobs: [],
    ...emptyCheckout(),
    initialized: false,
    commits: {},
    branches: {},
    tags: {},
    tagNotes: {},
    remotes: {},
    remoteRefs: {},
    upstream: {},
    hosted: {},
    stash: [],
    autostash: null,
    fetchHead: null,
    shallow: {},
    config: {},
    clock: 0,
  };
}

export const short = (id: string) => id.slice(0, 7);
export const subject = (c: Commit) => c.message.split("\n")[0];
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Every file in the simulator ends with a newline, which keeps diffs simple. */
export const normalize = (text: string) => (text === "" || text.endsWith("\n") ? text : text + "\n");

function hash(text: string): string {
  let out = "";
  for (let seed = 1; seed <= 5; seed++) {
    let h = (0x811c9dc5 ^ (seed * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    out += h.toString(16).padStart(8, "0");
  }
  return out;
}

/** Settings are found whatever the case they were typed in. */
export const conf = (r: Repo, key: string): string | undefined => r.config[key] ?? Object.entries(r.config).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];

export type Person = { author: string; email?: string };
export const me = (r: Repo): Person => ({ author: conf(r, "user.name") ?? "You", ...(conf(r, "user.email") && { email: conf(r, "user.email") }) });

/**
 * Put a commit in the store. The same content always gets the same hash.
 * New commits leave the email out of it, because saved sessions were typed with those hashes.
 */
export function storeCommit(r: Repo, c: Omit<Commit, "id">, withEmail = true): string {
  const id = hash(JSON.stringify([c.parents, c.message, Object.entries(c.tree).sort(), c.time, c.author, ...(withEmail && c.email ? [c.email] : [])]));
  r.commits[id] = { id, parents: c.parents, message: c.message, tree: { ...c.tree }, time: c.time, author: c.author, ...(c.email && { email: c.email }) };
  return id;
}

export function createCommit(r: Repo, parents: string[], message: string, tree: Tree, by?: string | Person): string {
  const { author, email } = typeof by === "string" ? { author: by, email: undefined } : (by ?? me(r));
  return storeCommit(r, { parents, message, tree, time: ++r.clock, author, email }, false);
}

/** Give a shallow clone its missing parents back, then cut again `depth` commits below the tips. */
export function cutHistory(r: Repo, tips: (string | undefined)[], depth: number) {
  for (const [id, parents] of Object.entries(r.shallow)) if (r.commits[id]) r.commits[id].parents = parents;
  r.shallow = {};
  const level = new Map<string, number>();
  let row = tips.filter((t): t is string => !!t);
  for (let n = 1; row.length && n <= depth && n < 1e4; n++) {
    const next: string[] = [];
    for (const id of row) {
      if (level.has(id)) continue;
      level.set(id, n);
      next.push(...r.commits[id].parents);
    }
    row = next;
  }
  if (depth === Infinity) return;
  for (const [id, n] of level) {
    const { parents } = r.commits[id];
    if (n < depth || !parents.length || parents.every((p) => level.has(p))) continue;
    r.shallow[id] = parents;
    r.commits[id] = { ...r.commits[id], parents: [] };
  }
}

/** Fetch one more layer below a shallow clone. */
export function deepen(r: Repo) {
  const old = r.shallow;
  r.shallow = {};
  for (const [id, parents] of Object.entries(old)) r.commits[id] = { ...r.commits[id], parents };
  for (const p of new Set(Object.values(old).flat())) {
    if (old[p] || !r.commits[p].parents.length) continue;
    r.shallow[p] = r.commits[p].parents;
    r.commits[p] = { ...r.commits[p], parents: [] };
  }
}

export const headId = (r: Repo): string | undefined =>
  r.head.kind === "detached" ? r.head.id : r.branches[r.head.name];

export const treeOf = (r: Repo, id: string | undefined): Tree => (id ? r.commits[id].tree : {});
export const headTree = (r: Repo) => treeOf(r, headId(r));
export const currentBranch = (r: Repo) => (r.head.kind === "branch" ? r.head.name : null);

export function logRef(r: Repo, id: string, message: string) {
  r.reflog.unshift({ id, message });
}

export function moveHead(r: Repo, id: string, message: string) {
  if (r.head.kind === "branch") r.branches[r.head.name] = id;
  else r.head = { kind: "detached", id };
  logRef(r, id, message);
}

export function ancestors(r: Repo, ...starts: (string | undefined)[]): Set<string> {
  const seen = new Set<string>();
  const queue = starts.filter((s): s is string => !!s);
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...r.commits[id].parents);
  }
  return seen;
}

export const isAncestor = (r: Repo, a: string, b: string) => ancestors(r, b).has(a);

export function newestFirst(r: Repo, ids: Iterable<string>): Commit[] {
  return [...ids].map((id) => r.commits[id]).sort((a, b) => b.time - a.time);
}

/** Commits reachable from `to` but not from `from`, newest first. */
export function between(r: Repo, from: string | undefined, to: string | undefined): Commit[] {
  const skip = ancestors(r, from);
  return newestFirst(r, [...ancestors(r, to)].filter((id) => !skip.has(id)));
}

export function mergeBase(r: Repo, a: string, b: string): string | undefined {
  const left = ancestors(r, a);
  // A child is always newer than its parents, so the newest common commit is a best one.
  return newestFirst(r, [...ancestors(r, b)].filter((id) => left.has(id)))[0]?.id;
}

export function resolve(r: Repo, rev: string): string | undefined {
  const search = /^:\/(.+)$/.exec(rev);
  if (search) return newestFirst(r, ancestors(r, ...visibleTips(r))).find((c) => c.message.includes(search[1]))?.id;
  const m = /^(.*?)((?:[~^]\d*)*)$/.exec(rev.replace(/\^\{(commit|)\}/g, ""))!;
  let id = resolveName(r, m[1]);
  for (const [, op, n] of m[2].matchAll(/([~^])(\d*)/g)) {
    if (!id) return undefined;
    const count = n === "" ? 1 : Number(n);
    if (op === "^") id = count === 0 ? id : r.commits[id].parents[count - 1];
    else for (let i = 0; i < count && id; i++) id = r.commits[id].parents[0];
  }
  return id;
}

function resolveName(r: Repo, name: string): string | undefined {
  if (name === "HEAD" || name === "@") return headId(r);
  if (name === "ORIG_HEAD") return r.origHead ?? undefined;
  if (name === "MERGE_HEAD") return r.op?.type === "merge" ? r.op.theirs : undefined;
  if (name === "FETCH_HEAD") return r.fetchHead ?? undefined;
  const up = /^(.*)@\{(?:u|upstream|push)\}$/.exec(name);
  if (up) return r.remoteRefs[r.upstream[up[1] && up[1] !== "HEAD" ? up[1] : (currentBranch(r) ?? "")]];
  if (name === "@{-1}") return r.previous ? resolveName(r, r.previous) : undefined;
  const stashed = /^(?:refs\/)?stash(?:@\{(\d+)\})?$/.exec(name);
  if (stashed && !r.branches[name]) return r.stash[Number(stashed[1] ?? 0)]?.id;
  if (name === "REBASE_HEAD" || name === "CHERRY_PICK_HEAD" || name === "REVERT_HEAD") return (r.op && r.op.type !== "merge" && r.op.current) || undefined;
  const log = /^(?:HEAD)?@\{(\d+)\}$/.exec(name);
  if (log) return r.reflog[Number(log[1])]?.id;
  const direct = r.branches[name] ?? r.tags[name] ?? r.remoteRefs[name];
  if (direct) return direct;
  const full = /^(?:refs\/)?(heads|tags|remotes)\/(.+)$/.exec(name);
  if (full) return { heads: r.branches, tags: r.tags, remotes: r.remoteRefs }[full[1]]![full[2]];
  if (/^[0-9a-f]{4,40}$/.test(name)) {
    const hits = Object.keys(r.commits).filter((id) => id.startsWith(name));
    if (hits.length === 1) return hits[0];
  }
  return undefined;
}

export function mustResolve(r: Repo, rev: string): string {
  const id = resolve(r, rev);
  if (!id)
    throw new GitError(
      `fatal: ambiguous argument '${rev}': unknown revision or path not in the working tree.`,
    );
  return id;
}

function globToRegex(glob: string): string {
  return glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/?|\*|\?/g, (g) => (g.startsWith("**") ? ".*" : g === "*" ? "[^/]*" : "[^/]"));
}

/** The .gitignore rule that decides about a path, as git check-ignore -v prints it. */
export function ignoredBy(r: Repo, path: string): string | null {
  let found: string | null = null;
  // A deeper .gitignore wins over one further up.
  const folders = ["", ...path.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/") + "/")];
  for (const dir of folders)
    (r.work[`${dir}.gitignore`] ?? "").split("\n").forEach((raw, n) => {
      let rule = raw.trim();
      if (!rule || rule.startsWith("#")) return;
      const negate = rule.startsWith("!");
      if (negate) rule = rule.slice(1);
      const dirOnly = rule.endsWith("/");
      if (dirOnly) rule = rule.slice(0, -1);
      const anchored = rule.includes("/");
      const body = globToRegex(rule.replace(/^\//, ""));
      const re = new RegExp(`^${anchored ? "" : "(?:.*/)?"}${body}${dirOnly ? "/.*" : "(?:/.*)?"}$`);
      if (re.test(path.slice(dir.length))) found = negate ? null : `${dir}.gitignore:${n + 1}:${raw.trim()}`;
    });
  return found;
}

export const isIgnored = (r: Repo, path: string) => ignoredBy(r, path) !== null;

export function matchPath(spec: string, path: string): boolean {
  const clean = spec.replace(/^\.\//, "").replace(/\/$/, "");
  if (clean === "." || clean === "") return true;
  if (path === clean || path.startsWith(clean + "/")) return true;
  return /[*?]/.test(clean) && new RegExp(`^${globToRegex(clean).replace(/\[\^\/\]\*/g, ".*")}$`).test(path);
}

export function selectPaths(specs: string[], candidates: Iterable<string>): string[] {
  const all = [...new Set(candidates)];
  const picked = new Set<string>();
  for (const spec of specs) {
    const hits = all.filter((p) => matchPath(spec, p));
    if (!hits.length && spec !== ".") throw new GitError(`error: pathspec '${spec}' did not match any file(s) known to git`);
    hits.forEach((p) => picked.add(p));
  }
  return [...picked].sort();
}

export interface Change {
  path: string;
  kind: "new file" | "modified" | "deleted";
}

function changes(from: Tree, to: Tree, skip: Record<string, unknown>): Change[] {
  return changedPaths(from, to)
    .filter((p) => !(p in skip))
    .map((path) => ({
      path,
      kind: from[path] === undefined ? "new file" : to[path] === undefined ? "deleted" : "modified",
    }));
}

export interface Status {
  staged: Change[];
  unstaged: Change[];
  untracked: string[];
  conflicts: string[];
  clean: boolean;
}

export function getStatus(r: Repo): Status {
  const tracked: Tree = {};
  for (const p of Object.keys(r.index)) {
    if (r.work[p] !== undefined) tracked[p] = r.work[p];
    else if (!inSparse(r, p)) tracked[p] = r.index[p];
  }
  const staged = changes(headTree(r), r.index, r.conflicts);
  const unstaged = changes(r.index, tracked, r.conflicts);
  const untracked = Object.keys(r.work)
    .filter((p) => !(p in r.index) && !(p in r.conflicts) && !isIgnored(r, p))
    .sort();
  const conflicts = Object.keys(r.conflicts).sort();
  return {
    staged,
    unstaged,
    untracked,
    conflicts,
    clean: !staged.length && !unstaged.length && !conflicts.length,
  };
}

const setOrDelete = (tree: Tree, path: string, value: string | undefined) => {
  if (value === undefined) delete tree[path];
  else tree[path] = value;
};

/** Move index and working files from one tree to another, keeping unrelated local edits. */
export function switchTree(r: Repo, from: Tree, to: Tree, verb: "checkout" | "merge") {
  const dirty: string[] = [];
  const untracked: string[] = [];
  const paths = changedPaths(from, to);
  for (const p of paths) {
    const tracked = p in r.index || p in from;
    if (r.index[p] === to[p] && r.work[p] === to[p]) continue;
    if (!tracked) {
      if (r.work[p] !== undefined && r.work[p] !== to[p]) untracked.push(p);
    } else if (r.index[p] !== from[p] || r.work[p] !== r.index[p]) dirty.push(p);
  }
  const action = verb === "checkout" ? "switch branches" : "merge";
  if (dirty.length)
    throw new GitError(
      `error: Your local changes to the following files would be overwritten by ${verb}:\n` +
        dirty.map((p) => `        ${p}\n`).join("") +
        `Please commit your changes or stash them before you ${action}.\nAborting`,
    );
  if (untracked.length)
    throw new GitError(
      `error: The following untracked working tree files would be overwritten by ${verb}:\n` +
        untracked.map((p) => `        ${p}\n`).join("") +
        `Please move or remove them before you ${action}.\nAborting`,
    );
  for (const p of paths) {
    setOrDelete(r.index, p, to[p]);
    setOrDelete(r.work, p, to[p]);
  }
}

/** Throw away index and tracked edits, and match the given tree. */
export function hardReset(r: Repo, to: Tree) {
  for (const p of new Set([...Object.keys(r.index), ...Object.keys(headTree(r)), ...Object.keys(r.conflicts)]))
    delete r.work[p];
  Object.assign(r.work, to);
  r.index = { ...to };
  r.conflicts = {};
}

export interface MergeResult {
  tree: Tree;
  conflicts: Record<string, Conflict>;
  /** What to write in the working directory for conflicted paths. */
  marked: Tree;
  notes: string[];
}

export function mergeTrees(
  base: Tree,
  ours: Tree,
  theirs: Tree,
  labels: MergeLabels,
): MergeResult {
  const res: MergeResult = { tree: { ...ours }, conflicts: {}, marked: {}, notes: [] };
  for (const p of changedPaths(base, theirs)) {
    const [b, o, t] = [base[p], ours[p], theirs[p]];
    if (o === t) continue;
    if (o === b) {
      setOrDelete(res.tree, p, t);
      continue;
    }
    if (o === undefined || t === undefined) {
      const [gone, kept] = o === undefined ? [labels.ours, labels.theirs] : [labels.theirs, labels.ours];
      res.notes.push(
        `CONFLICT (modify/delete): ${p} deleted in ${gone} and modified in ${kept}.  Version ${kept} of ${p} left in tree.`,
      );
      res.conflicts[p] = { base: b, ours: o, theirs: t };
      res.marked[p] = (o ?? t)!;
      delete res.tree[p];
      continue;
    }
    const merged = mergeText(b, o, t, labels);
    res.notes.push(`Auto-merging ${p}`);
    if (merged.conflict) {
      res.notes.push(`CONFLICT (${b === undefined ? "add/add" : "content"}): Merge conflict in ${p}`);
      res.conflicts[p] = { base: b, ours: o, theirs: t };
      res.marked[p] = merged.text;
      delete res.tree[p];
    } else res.tree[p] = merged.text;
  }
  return res;
}

/** Merge a change (base -> theirs) onto HEAD, updating index and working files. */
export function applyChange(r: Repo, base: Tree, theirs: Tree, labels: MergeLabels, onIndex = false): MergeResult {
  const ours = onIndex ? { ...r.index } : headTree(r);
  if (changedPaths(ours, r.index).length)
    throw new GitError(
      "error: Your index contains uncommitted changes.\nPlease commit or stash them before you continue.",
    );
  const res = mergeTrees(base, ours, theirs, { ...labels, style: conf(r, "merge.conflictstyle") });
  switchTree(r, ours, { ...res.tree, ...res.marked }, "merge");
  r.conflicts = res.conflicts;
  for (const p of Object.keys(res.conflicts)) delete r.index[p];
  return res;
}

/** All refs that point at each commit, in git's decoration order. */
export function refsAt(r: Repo): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (id: string | undefined, label: string) => id && (out[id] ??= []).push(label);
  for (const id of Object.keys(r.shallow)) add(id, "grafted");
  if (r.head.kind === "detached") add(r.head.id, "HEAD");
  else add(headId(r), `HEAD -> ${r.head.name}`);
  for (const [name, id] of Object.entries(r.tags)) add(id, `tag: ${name}`);
  for (const [name, id] of Object.entries(r.remoteRefs)) add(id, name);
  for (const [name, id] of Object.entries(r.branches)) if (name !== currentBranch(r)) add(id, name);
  return out;
}

export const visibleTips = (r: Repo) => [
  headId(r),
  ...Object.values(r.branches),
  ...Object.values(r.tags),
  ...Object.values(r.remoteRefs),
  ...Object.values(r.others).map((o) => (o.head.kind === "detached" ? o.head.id : undefined)),
];

/** Commit on a pretend server as somebody else. Used to set up exercises. */
export function commitOnServer(r: Repo, url: string, branch: string, author: string, message: string, files: Record<string, string | null>) {
  const host = (r.hosted[url] ??= { branches: {}, tags: {} });
  const tip = host.branches[branch] ?? host.branches.main;
  const tree = { ...treeOf(r, tip) };
  for (const [path, text] of Object.entries(files)) {
    if (text === null) delete tree[path];
    else tree[path] = normalize(text);
  }
  host.branches[branch] = createCommit(r, tip ? [tip] : [], message, tree, author);
}
