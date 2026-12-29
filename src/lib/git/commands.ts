import {
  changeBlocks, changedPaths, countChanges, diffFile, edits, fromLines, hunkBlocks, matchLines, showHunk, toLines,
} from "./diff";
import {
  ancestors, applyChange, between, branchInUse, createCommit, currentBranch, getStatus, hardReset, headId, headTree,
  isAncestor, isIgnored, relativePath, logRef, matchPath, mergeBase, mergeTrees, moveHead, mustResolve, newestFirst,
  plural, refsAt, resolve, selectPaths, short, subject, switchTree, treeOf, visibleTips, type Change,
} from "./repo";
import { isLink } from "./sha1";
import { GitError, type Commit, type Editor, type Line, type Operation, type PatchPrompt, type Pick, type Repo, type Tone, type Tree } from "./types";

export class Out {
  lines: Line[] = [];
  /** False when a command stops half way, for example on a conflict. */
  ok = true;
  /** True when the output feeds a pipe or a file, where git leaves out decorations. */
  piped = false;
  /** Lines coming in from a pipe. */
  stdin: string[] | null = null;
  /** A file the command wants opened in the editor. */
  open: string | null = null;
  say(text: string, tone?: Tone) {
    for (const line of text.split("\n")) this.lines.push({ text: line, tone });
  }
  add(lines: Line[]) {
    this.lines.push(...lines);
  }
}

export type Spec = { flags?: string[]; values?: string[] };
export interface Args {
  has: (...names: string[]) => boolean;
  get: (...names: string[]) => string | undefined;
  all: (name: string) => string[];
  rest: string[];
  /** Arguments after `--`, or null when there was no `--`. */
  paths: string[] | null;
}

export function parse(cmd: string, argv: string[], spec: Spec): Args {
  const flags = new Set(spec.flags);
  const values = new Set(spec.values);
  const found: [string, string][] = [];
  const rest: string[] = [];
  let paths: string[] | null = null;
  const unknown = (name: string) => {
    throw new GitError(
      `error: unknown option '${name}' for git ${cmd}\n` +
        `(real git may support it, but this practice terminal does not. Try: git help ${cmd})`,
    );
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (name: string) => {
      if (i + 1 >= argv.length) throw new GitError(`error: option '${name}' requires a value`);
      return argv[++i];
    };
    if (arg === "--") {
      paths = argv.slice(i + 1);
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq > 0 ? arg.slice(0, eq) : arg;
      if (values.has(name)) found.push([name, eq > 0 ? arg.slice(eq + 1) : next(name)]);
      else if (flags.has(name) && eq < 0) found.push([name, ""]);
      else unknown(arg);
    } else if (arg.startsWith("-") && arg.length > 1) {
      if (flags.has(arg)) {
        found.push([arg, ""]);
        continue;
      }
      for (let c = 1; c < arg.length; c++) {
        const name = "-" + arg[c];
        if (values.has(name)) {
          found.push([name, arg.slice(c + 1) || next(name)]);
          break;
        }
        if (!flags.has(name)) unknown(name);
        found.push([name, ""]);
      }
    } else rest.push(arg);
  }
  return {
    has: (...names) => found.some(([n]) => names.includes(n)),
    get: (...names) => found.findLast(([n]) => names.includes(n))?.[1],
    all: (name) => found.filter(([n]) => n === name).map(([, v]) => v),
    rest,
    paths,
  };
}

export const fail = (message: string): never => {
  throw new GitError(message);
};

export const needHead = (r: Repo): string =>
  headId(r) ?? fail(`fatal: your current branch '${currentBranch(r)}' does not have any commits yet`);

export function date(time: number): string {
  // A fixed calendar keeps replays identical: one commit every 37 minutes.
  const d = new Date(Date.UTC(2026, 0, 5, 9, 0) + time * 37 * 60_000);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const month = "JanFebMarAprMayJunJulAugSepOctNovDec".slice(d.getUTCMonth() * 3, d.getUTCMonth() * 3 + 3);
  return `${day} ${month} ${d.getUTCDate()} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()} +0000`;
}

export function diffTrees(out: Out, a: Tree, b: Tree, args?: Args, only?: string[]) {
  let paths = changedPaths(a, b);
  if (only?.length) paths = paths.filter((p) => only.some((s) => matchPath(s, p)));
  if (args?.has("--name-only")) return paths.forEach((p) => out.say(p));
  if (args?.has("--stat")) return stat(out, a, b, paths);
  for (const p of paths) out.add(diffFile(p, a[p], b[p]));
}

export function stat(out: Out, a: Tree, b: Tree, paths = changedPaths(a, b)) {
  if (!paths.length) return;
  const width = Math.max(...paths.map((p) => p.length));
  let added = 0;
  let removed = 0;
  for (const p of paths) {
    const n = countChanges(a[p], b[p]);
    added += n.added;
    removed += n.removed;
    out.say(` ${p.padEnd(width)} | ${n.added + n.removed} ${"+".repeat(n.added)}${"-".repeat(n.removed)}`);
  }
  out.say(summary(paths.length, added, removed));
}

function summary(files: number, added: number, removed: number) {
  let text = ` ${plural(files, "file")} changed`;
  if (added || !removed) text += `, ${plural(added, "insertion")}(+)`;
  if (removed || !added) text += `, ${plural(removed, "deletion")}(-)`;
  return text;
}

/** Pair each new file with a deleted one that has mostly the same lines. */
function findRenames(before: Tree, after: Tree, changes: Change[]) {
  const from: Record<string, string> = {};
  const gone = new Set<string>();
  for (const { path, kind } of changes) {
    if (kind !== "new file" || !after[path]) continue;
    const mine = toLines(after[path]);
    const match = changes.find((c) => {
      if (c.kind !== "deleted" || gone.has(c.path)) return false;
      const theirs = toLines(before[c.path]);
      const kept = matchLines(theirs, mine).filter((i) => i >= 0).length;
      return kept > 0 && kept / Math.max(theirs.length, mine.length) >= 0.5;
    });
    if (!match) continue;
    from[path] = match.path;
    gone.add(match.path);
  }
  return { from, gone };
}

function trackingLines(r: Repo, branch: string): string[] {
  const up = r.upstream[branch];
  if (!up) return [];
  const theirs = r.remoteRefs[up];
  if (!theirs)
    return [`Your branch is based on '${up}', but the upstream is gone.`];
  const ahead = between(r, theirs, r.branches[branch]).length;
  const behind = between(r, r.branches[branch], theirs).length;
  if (!ahead && !behind) return [`Your branch is up to date with '${up}'.`];
  if (ahead && behind)
    return [
      `Your branch and '${up}' have diverged,`,
      `and have ${ahead} and ${behind} different commits each, respectively.`,
      `  (use "git pull" if you want to integrate the remote branch with yours)`,
    ];
  if (ahead)
    return [`Your branch is ahead of '${up}' by ${plural(ahead, "commit")}.`, `  (use "git push" to publish your local commits)`];
  return [
    `Your branch is behind '${up}' by ${plural(behind, "commit")}, and can be fast-forwarded.`,
    `  (use "git pull" to update your local branch)`,
  ];
}

export const headAt = (r: Repo) => `HEAD is now at ${short(headId(r)!)} ${subject(r.commits[headId(r)!])}`;

export function commitSummary(r: Repo, out: Out, id: string) {
  const c = r.commits[id];
  const before = treeOf(r, c.parents[0]);
  const where = currentBranch(r) ?? "detached HEAD";
  out.say(`[${where}${c.parents.length ? "" : " (root-commit)"} ${short(id)}] ${subject(c)}`);
  const paths = changedPaths(before, c.tree);
  if (c.parents.length > 1 || !paths.length) return;
  const counts = paths.map((p) => countChanges(before[p], c.tree[p]));
  out.say(summary(paths.length, counts.reduce((n, x) => n + x.added, 0), counts.reduce((n, x) => n + x.removed, 0)));
  for (const p of paths) {
    if (before[p] === undefined) out.say(` create mode 100644 ${p}`);
    if (c.tree[p] === undefined) out.say(` delete mode 100644 ${p}`);
  }
}

function requireNoConflicts(r: Repo, verb: string) {
  const paths = Object.keys(r.conflicts);
  if (!paths.length) return;
  fail(
    `error: ${verb} is not possible because you have unmerged files.\n` +
      paths.map((p) => `U       ${p}\n`).join("") +
      "hint: Fix them up in the work tree, and then use 'git add <file>'\n" +
      "hint: as appropriate to mark resolution and make a commit.\n" +
      "fatal: Exiting because of an unresolved conflict.",
  );
}

/* ---------- replaying commits: cherry-pick, revert, rebase ---------- */

type Sequence = Exclude<Operation, { type: "merge" }>;

const isMeld = (p: Pick | undefined) => p?.action === "squash" || p?.action === "fixup";

export function openEditor(r: Repo, out: Out, path: string, text: string, resume: Editor["resume"]) {
  r.editor = { path: `.git/${path}`, text, resume };
  out.say(`hint: Waiting for your editor to close the file .git/${path}...`, "dim");
}

/** What a commit changed, honoring -m for merges. */
function changeOf(r: Repo, op: Sequence, pick: Commit): Tree {
  return treeOf(r, pick.parents[(op.mainline ?? 1) - 1]);
}

function runSequence(r: Repo, out: Out) {
  const op = r.op;
  if (!op || op.type === "merge") return;
  while (op.todo.length) {
    const { action, id } = op.todo.shift()!;
    if (action === "drop") continue;
    const pick = r.commits[id];
    op.action = action;
    // An untouched commit keeps its hash.
    if (op.type === "rebase" && !isMeld({ action, id }) && pick.parents.length === 1 && pick.parents[0] === headId(r)) {
      switchTree(r, headTree(r), pick.tree, "checkout");
      moveHead(r, id, `rebase (${action}): ${subject(pick)}`);
      if (pauseAfter(r, out, op, pick)) return;
      continue;
    }
    const parent = changeOf(r, op, pick);
    const name = `${short(pick.id)} (${subject(pick)})`;
    const [base, theirs, label] =
      op.type === "revert" ? [pick.tree, parent, `parent of ${name}`] : [parent, pick.tree, name];
    let res;
    try {
      res = applyChange(r, base, theirs, { ours: "HEAD", theirs: label }, op.noCommit);
    } catch (e) {
      if (op.type !== "rebase" && headId(r) === op.orig) r.op = null;
      throw e;
    }
    res.notes.forEach((n) => out.say(n, n.startsWith("CONFLICT") ? "err" : undefined));
    if (Object.keys(res.conflicts).length) {
      op.current = pick.id;
      out.ok = false;
      const verb = op.type === "revert" ? "revert" : "apply";
      out.say(`error: could not ${verb} ${short(pick.id)}... ${subject(pick)}`, "err");
      out.say(
        `hint: After resolving the conflicts, mark them with\nhint: "git add <file>", then run "git ${op.type} --continue".\n` +
          (op.type === "revert" ? "" : `hint: You can instead skip this commit with "git ${op.type} --skip".\n`) +
          `hint: To go back to the state before, run "git ${op.type} --abort".`,
        "dim",
      );
      if (op.noCommit) r.op = null;
      return;
    }
    if (op.noCommit) continue;
    if (!changedPaths(headTree(r), r.index).length && !isMeld({ action, id })) {
      if (op.type !== "rebase") {
        op.current = pick.id;
        return stopOnEmpty(out, op);
      }
      out.say(`dropping ${pick.id} ${subject(pick)} -- patch contents already upstream`);
      continue;
    }
    if (finishPick(r, out, pick)) return;
  }
  if (op.type === "rebase") {
    const tip = headId(r)!;
    if (op.branch) {
      r.branches[op.branch] = tip;
      r.head = { kind: "branch", name: op.branch };
      logRef(r, tip, `rebase (finish): returning to refs/heads/${op.branch}`);
      out.say(`Successfully rebased and updated refs/heads/${op.branch}.`);
    } else out.say("Successfully rebased and updated detached HEAD.");
  }
  r.op = null;
}

function revertMessage(c: Commit) {
  const again = /^Revert "(.*)"$/.exec(subject(c));
  return `${again ? `Reapply "${again[1]}"` : `Revert "${subject(c)}"`}\n\nThis reverts commit ${c.id}.`;
}

function stopOnEmpty(out: Out, op: Sequence) {
  out.ok = false;
  out.say(
    `The previous ${op.type} is now empty, possibly due to conflict resolution:\nthis branch already contains the change.\nUse 'git ${op.type} --skip' to move on.`,
    "err",
  );
}

/** Replace the commit HEAD points at. */
function amendHead(r: Repo, message: string, log: string) {
  const old = r.commits[needHead(r)];
  const id = createCommit(r, old.parents, message, r.index, old.author);
  moveHead(r, id, log);
  return id;
}

/** Stop for the user when the to-do line asks for it. True means the sequence is paused. */
function pauseAfter(r: Repo, out: Out, op: Sequence, pick: Commit): boolean {
  if (op.action === "edit") {
    op.stopped = headId(r)!;
    out.say(
      `Stopped at ${short(headId(r)!)}...  ${subject(pick)}\nYou can amend the commit now, with\n\n  git commit --amend\n\nOnce you are satisfied with your changes, run\n\n  git rebase --continue`,
    );
    return true;
  }
  if (op.action === "reword") {
    openEditor(r, out, "COMMIT_EDITMSG", `${r.commits[headId(r)!].message}\n${EDIT_NOTE}`, { type: "reword" });
    return true;
  }
  return false;
}

/** Commit the replayed change. True means the sequence has to pause. */
function finishPick(r: Repo, out: Out, pick: Commit): boolean {
  const op = r.op as Sequence;
  if (isMeld({ action: op.action ?? "pick", id: pick.id })) {
    const target = r.commits[needHead(r)];
    op.meld ??= { messages: [target.message], ask: false };
    if (op.action === "squash") {
      op.meld.messages.push(pick.message.replace(/^squash! .*\n*/, "") || pick.message);
      op.meld.ask = true;
    }
    amendHead(r, target.message, `rebase (${op.action}): ${subject(target)}`);
    if (isMeld(op.todo[0])) return false;
    const { ask, messages } = op.meld;
    op.meld = undefined;
    if (!ask) return false;
    const text = messages.map((m, i) => `# This is ${i ? `commit message #${i + 1}` : "the 1st commit message"}:\n\n${m}\n`).join("\n");
    openEditor(r, out, "COMMIT_EDITMSG", `# This is a combination of ${messages.length} commits.\n${text}\n${EDIT_NOTE}`, { type: "reword" });
    return true;
  }
  const text =
    op.type === "revert" ? revertMessage(pick)
    : op.note ? `${pick.message}\n\n(cherry picked from commit ${pick.id})`
    : pick.message;
  const id = createCommit(r, [needHead(r)], text, r.index, op.type === "revert" ? undefined : pick.author);
  moveHead(r, id, `${op.type === "rebase" ? "rebase (pick)" : op.type}: ${text.split("\n")[0]}`);
  if (op.type !== "rebase") commitSummary(r, out, id);
  return pauseAfter(r, out, op, pick);
}

function sequencerFlags(r: Repo, out: Out, args: Args, type: Sequence["type"]): boolean {
  if (!args.has("--continue", "--abort", "--skip", "--quit")) return false;
  const op = r.op;
  if (!op || op.type !== type)
    return fail(type === "rebase" ? "fatal: no rebase in progress" : `error: no ${type} in progress\nfatal: ${type} failed`);
  if (args.has("--abort")) {
    hardReset(r, treeOf(r, op.orig));
    if (op.branch) r.head = { kind: "branch", name: op.branch };
    if (r.head.kind === "branch") r.branches[r.head.name] = op.orig;
    else r.head = { kind: "detached", id: op.orig };
    logRef(r, op.orig, `${type} (abort): returning to ${op.branch ?? short(op.orig)}`);
    r.op = null;
    return true;
  }
  if (args.has("--skip")) hardReset(r, headTree(r));
  else {
    requireNoConflicts(r, "Committing");
    const empty = !changedPaths(headTree(r), r.index).length;
    if (op.current && empty && type !== "rebase") {
      stopOnEmpty(out, op);
      return true;
    }
    if (op.current) {
      const pick = r.commits[op.current];
      op.current = null;
      if ((!empty || isMeld({ action: op.action ?? "pick", id: pick.id })) && finishPick(r, out, pick)) return true;
    } else if (op.stopped) {
      if (getStatus(r).unstaged.length)
        fail("error: you have unstaged changes.\nhint: commit or stash them, or stage them to add them to the commit you are editing.");
      if (!empty) {
        if (headId(r) !== op.stopped)
          fail("error: you have staged changes in your working tree.\nhint: commit them first with 'git commit', then run 'git rebase --continue'.");
        amendHead(r, r.commits[op.stopped].message, "rebase (continue)");
      }
    }
  }
  op.current = null;
  op.stopped = undefined;
  runSequence(r, out);
  return true;
}

/* ---------- the text editor ---------- */

const EDIT_NOTE =
  "\n# Please enter the commit message for your changes. Lines starting\n# with '#' will be ignored, and an empty message aborts the commit.\n#";

const stripComments = (text: string) =>
  text.split("\n").filter((l) => !l.startsWith("#")).map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();

/** Carry on with the command that opened the editor. */
export function closeEditor(r: Repo, text: string, out: Out) {
  const { resume, text: before } = r.editor!;
  r.editor = null;
  if (resume.type === "todo") return startInteractive(r, out, resume, text);
  const message = stripComments(text);
  if (resume.type === "reword") {
    // Mid-rebase there is no commit to abort, so an empty message keeps the old one.
    amendHead(r, message || stripComments(before), "rebase (reword)");
    return runSequence(r, out);
  }
  if (!message) fail(resume.type === "tag" ? "fatal: no tag message?" : "Aborting commit due to empty commit message.");
  COMMANDS[resume.type].run(r, [...resume.argv, "-m", message], out);
}

const ACTIONS: Record<string, Pick["action"]> = {
  p: "pick", r: "reword", e: "edit", s: "squash", f: "fixup", d: "drop",
};

const TODO_HELP = `
# Commands:
# p, pick <commit> = use commit
# r, reword <commit> = use commit, but edit the commit message
# e, edit <commit> = use commit, but stop for amending
# s, squash <commit> = use commit, but meld into previous commit
# f, fixup <commit> = like "squash" but keep only the previous message
# d, drop <commit> = remove commit
#
# These lines can be re-ordered; they are executed from top to bottom.
# If you remove a line here THAT COMMIT WILL BE LOST.
# However, if you remove everything, the rebase will be aborted.
`;

function startInteractive(r: Repo, out: Out, at: { upstream: string | null; onto: string | null }, text: string) {
  const todo = stripComments(text).split("\n").filter((l) => l.trim() && l.trim() !== "noop").map((line): Pick => {
    const [word, rev] = line.trim().split(/\s+/);
    const action = ACTIONS[word] ?? Object.values(ACTIONS).find((a) => a === word);
    if (!action) return fail(`error: invalid command '${word}'\nerror: invalid line: ${line}\nThe rebase was not started. Run it again to retry.`);
    const id = rev && resolve(r, rev);
    if (!id) return fail(`error: could not parse '${rev ?? ""}'\nerror: invalid line: ${line}\nThe rebase was not started. Run it again to retry.`);
    return { action, id };
  });
  if (!todo.length) fail("error: nothing to do");
  if (isMeld(todo.find((t) => t.action !== "drop"))) fail("error: cannot 'squash' or 'fixup' without a previous commit");
  startRebase(r, out, at.onto, todo);
}

/** Put "fixup!" and "squash!" commits behind the commit they name. */
function autosquash(r: Repo, picks: Pick[]): Pick[] {
  const out: Pick[] = [];
  for (const p of picks) {
    const m = /^(fixup|squash)! (.*)$/.exec(subject(r.commits[p.id]));
    const at = m ? out.findIndex((o) => subject(r.commits[o.id]) === m[2] || o.id.startsWith(m[2])) : -1;
    if (!m || at < 0) {
      out.push(p);
      continue;
    }
    let end = at + 1;
    while (isMeld(out[end])) end++;
    out.splice(end, 0, { action: m[1] as "fixup" | "squash", id: p.id });
  }
  return out;
}

function startRebase(r: Repo, out: Out, onto: string | null, todo: Pick[]) {
  const orig = needHead(r);
  const branch = currentBranch(r);
  // With --root there is nothing below the first commit, so begin on that commit itself.
  const first = onto ?? todo.find((t) => t.action !== "drop")!.id;
  if (!onto) {
    if (r.commits[first].parents.length) fail("error: with --root, this terminal can only start from the original first commit");
    const at = todo.findIndex((t) => t.id === first);
    const [{ action }] = todo.splice(0, at + 1);
    if (action !== "pick") todo.unshift({ action, id: first });
  }
  switchTree(r, treeOf(r, orig), treeOf(r, first), "checkout");
  r.origHead = orig;
  r.head = { kind: "detached", id: first };
  logRef(r, first, `rebase (start): checkout ${short(first)}`);
  r.op = { type: "rebase", orig, todo, current: null, branch };
  if (!onto && todo[0]?.id === first) {
    const { action } = todo.shift()!;
    r.op.action = action;
    if (pauseAfter(r, out, r.op, r.commits[first])) return;
  }
  runSequence(r, out);
}

/* ---------- hooks ---------- */

type HookRunner = (r: Repo, script: string, args: string[], out: Out) => boolean;
let hookRunner: HookRunner = () => true;
/** The shell registers itself here, since it already depends on this file. */
export const setHookRunner = (runner: HookRunner) => void (hookRunner = runner);

function runHook(r: Repo, name: string, out: Out): boolean {
  const shared = r.config["core.hooksPath"]?.replace(/\/$/, "");
  const text = shared ? r.work[`${shared}/${name}`] : undefined;
  const hook = shared ? (text === undefined ? undefined : { text, exec: true }) : r.hooks[name];
  if (!hook) return true;
  if (!hook.exec) {
    out.say(`hint: The '.git/hooks/${name}' hook was ignored because it's not set as executable.\nhint: Run: chmod +x .git/hooks/${name}`, "dim");
    return true;
  }
  if (hookRunner(r, hook.text, name === "commit-msg" ? [".git/COMMIT_EDITMSG"] : [], out)) return true;
  out.ok = false;
  return false;
}

/* ---------- moving HEAD ---------- */

export function notInUse(r: Repo, branch: string) {
  const dir = branchInUse(r, branch);
  if (dir) fail(`fatal: '${branch}' is already used by worktree at '~/${dir}'`);
}

function guardOperation(r: Repo, action: string) {
  if (Object.keys(r.conflicts).length)
    fail(
      Object.keys(r.conflicts).map((p) => `${p}: needs merge\n`).join("") + "error: you need to resolve your current index first",
    );
  if (r.op)
    fail(
      `fatal: cannot ${action} while ${r.op.type === "merge" ? "merging" : r.op.type === "rebase" ? "rebasing" : `${r.op.type}ing`}\n` +
        `hint: Consider "git ${r.op.type} --continue" or "git ${r.op.type} --abort".`,
    );
}

export function goTo(r: Repo, out: Out, target: { branch: string } | { commit: string }, force = false, label?: string) {
  if ("branch" in target) notInUse(r, target.branch);
  const from = r.head;
  const fromId = headId(r);
  const id = "branch" in target ? r.branches[target.branch] : target.commit;
  const name = "branch" in target ? target.branch : (label ?? target.commit);
  if (force) hardReset(r, treeOf(r, id));
  else {
    guardOperation(r, "switch branch");
    switchTree(r, headTree(r), treeOf(r, id), "checkout");
  }
  const fromName = from.kind === "branch" ? from.name : from.id;
  r.head = "branch" in target ? { kind: "branch", name: target.branch } : { kind: "detached", id };
  r.previous = fromName;
  logRef(r, id, `checkout: moving from ${fromName} to ${name}`);
  const st = getStatus(r);
  for (const c of [...st.staged, ...st.unstaged]) out.say(`${c.kind === "new file" ? "A" : c.kind[0].toUpperCase()}       ${c.path}`);
  if (from.kind === "detached" && fromId && fromId !== id) {
    const lost = [...ancestors(r, fromId)].filter((c) => !ancestors(r, ...visibleTips(r)).has(c));
    if (lost.length) {
      out.say(`Warning: you are leaving ${plural(lost.length, "commit")} behind, not connected to\nany of your branches:\n`);
      newestFirst(r, lost).forEach((c) => out.say(`  ${short(c.id)} ${subject(c)}`));
      out.say(`\nIf you want to keep them by creating a new branch, this may be a good time\nto do so with:\n\n git branch <new-branch-name> ${short(fromId)}\n`);
    } else out.say(`Previous HEAD position was ${short(fromId)} ${subject(r.commits[fromId])}`);
  }
}

export function checkBranchName(r: Repo, name: string | undefined) {
  if (!name) return fail("fatal: branch name required");
  if (!/^[A-Za-z0-9_][\w./-]*$/.test(name) || /\.\.|\/$|\.lock$|\/\/|\.$/.test(name) || name === "HEAD")
    return fail(`fatal: '${name}' is not a valid branch name`);
  return name;
}

export function newBranch(r: Repo, out: Out, name: string, start: string | undefined, force: boolean) {
  checkBranchName(r, name);
  if (r.branches[name] && !force) fail(`fatal: a branch named '${name}' already exists`);
  if (!headId(r) && !start) return void (r.head = { kind: "branch", name });
  r.branches[name] = start ? mustResolve(r, start) : needHead(r);
  if (start && r.remoteRefs[start] && !r.branches[start]) {
    r.upstream[name] = start;
    out.say(`branch '${name}' set up to track '${start}'.`);
  }
}

export function switchTo(r: Repo, out: Out, name: string, opts: { detach: boolean; allowCommit: boolean; force: boolean }) {
  if (name === "-") name = r.previous ?? fail("fatal: invalid reference: -");
  if (!opts.detach && currentBranch(r) === name && r.branches[name]) {
    if (opts.force) hardReset(r, headTree(r));
    return out.say(`Already on '${name}'`);
  }
  if (!opts.detach && !r.branches[name]) {
    const remote = Object.keys(r.remotes).map((x) => `${x}/${name}`).filter((x) => r.remoteRefs[x]);
    if (remote.length === 1) newBranch(r, out, name, remote[0], false);
  }
  if (r.branches[name] && !opts.detach) {
    goTo(r, out, { branch: name }, opts.force);
    out.say(`Switched to branch '${name}'`);
    return trackingLines(r, name).forEach((l) => out.say(l));
  }
  const id = resolve(r, name);
  if (!id)
    return fail(
      opts.allowCommit ? `error: pathspec '${name}' did not match any file(s) known to git` : `fatal: invalid reference: ${name}`,
    );
  if (!opts.detach && !opts.allowCommit)
    fail(
      `fatal: a branch is expected, got commit '${name}'\nhint: If you want to detach HEAD at the commit, try again with the --detach option.`,
    );
  goTo(r, out, { commit: id }, opts.force, name);
  if (!opts.detach)
    out.say(
      `Note: switching to '${name}'.\n\nYou are in 'detached HEAD' state. You can look around, make experimental\nchanges and commit them, and you can discard any commits you make in this\nstate without impacting any branches by switching back to a branch.\n\nIf you want to create a new branch to retain commits you create, use:\n\n  git switch -c <new-branch-name>\n`,
    );
  out.say(headAt(r));
}

/* ---------- restoring files ---------- */

function restorePaths(r: Repo, specs: string[], source: Tree | null, to: { index: boolean; work: boolean }) {
  const from = source ?? r.index;
  if (!source)
    for (const p of Object.keys(r.conflicts)) if (specs.some((s) => matchPath(s, p))) fail(`error: path '${p}' is unmerged`);
  const paths = selectPaths(specs, [...Object.keys(from), ...Object.keys(r.index)]);
  for (const p of paths) {
    if (to.index) {
      delete r.conflicts[p];
      if (from[p] === undefined) delete r.index[p];
      else r.index[p] = from[p];
    }
    if (to.work) {
      if (from[p] === undefined) delete r.work[p];
      else r.work[p] = from[p];
    }
  }
  return paths;
}

function takeSide(r: Repo, side: "ours" | "theirs", specs: string[]) {
  const paths = selectPaths(specs, [...Object.keys(r.conflicts), ...Object.keys(r.index)]);
  for (const p of paths) {
    if (!r.conflicts[p]) continue;
    const text = r.conflicts[p][side];
    if (text === undefined) fail(`error: path '${p}' does not have ${side === "ours" ? "our" : "their"} version`);
    else r.work[p] = text;
  }
  return paths.length;
}

/* ---------- history output ---------- */

export function decorate(refs: string[] | undefined) {
  return refs?.length ? ` (${refs.join(", ")})` : "";
}

export function describe(r: Repo, out: Out, c: Commit, prefix = "", refs?: string[]) {
  out.say(`${prefix}commit ${c.id}${decorate(refs)}`, "strong");
  const pad = prefix.replace("*", "|");
  if (c.parents.length > 1) out.say(`${pad}Merge: ${c.parents.map(short).join(" ")}`);
  out.say(`${pad}Author: ${c.author} <${c.author.toLowerCase().replace(/\W+/g, ".")}@example.com>`);
  out.say(`${pad}Date:   ${date(c.time)}`);
  out.say(pad.trimEnd());
  c.message.split("\n").forEach((l) => out.say(`${pad}    ${l}`));
  if (r.notes[c.id] !== undefined) out.say(`${pad}\n${pad}Notes:\n${r.notes[c.id].split("\n").map((l) => `${pad}    ${l}`).join("\n")}`);
}

export function range(r: Repo, revs: string[]): Commit[] {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const rev of revs) {
    const m = /^(.*?)(\.{2,3})(.*)$/.exec(rev);
    if (m) {
      const [a, b] = [mustResolve(r, m[1] || "HEAD"), mustResolve(r, m[3] || "HEAD")];
      if (m[2] === "..") {
        exclude.push(a);
        include.push(b);
      } else {
        include.push(a, b);
        const base = mergeBase(r, a, b);
        if (base) exclude.push(base);
      }
    } else if (rev.startsWith("^")) exclude.push(mustResolve(r, rev.slice(1)));
    else include.push(mustResolve(r, rev));
  }
  const skip = ancestors(r, ...exclude);
  return newestFirst(r, [...ancestors(r, ...include)].filter((id) => !skip.has(id)));
}

/** The order `git log --graph` uses: finish one line of work before starting the next. */
function topological(list: Commit[]): Commit[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const children = new Map<string, number>();
  for (const c of list) for (const p of c.parents) children.set(p, (children.get(p) ?? 0) + 1);
  const stack = list.filter((c) => !children.get(c.id)).reverse();
  const out: Commit[] = [];
  while (stack.length) {
    const c = stack.pop()!;
    out.push(c);
    for (const p of c.parents) {
      children.set(p, children.get(p)! - 1);
      if (!children.get(p) && byId.has(p)) stack.push(byId.get(p)!);
    }
  }
  return out;
}

const isRevish = (r: Repo, arg: string) => /\.\./.test(arg) || arg.startsWith("^") || !!resolve(r, arg);

export function splitRevs(r: Repo, args: Args): { revs: string[]; paths: string[] } {
  if (args.paths) return { revs: args.rest, paths: args.paths };
  const at = args.rest.findIndex((a) => !isRevish(r, a));
  if (at === -1) return { revs: args.rest, paths: [] };
  const paths = args.rest.slice(at);
  const known = [...Object.keys(r.work), ...Object.keys(r.index), ...Object.keys(headTree(r))];
  for (const p of paths) if (!known.some((k) => matchPath(p, k))) mustResolve(r, p);
  return { revs: args.rest.slice(0, at), paths };
}

/* ---------- remotes ---------- */

export function server(r: Repo, name: string) {
  const url = r.remotes[name];
  if (!url)
    return fail(
      `fatal: '${name}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.`,
    );
  const host = r.hosted[url];
  if (!host) return fail(`remote: Repository not found.\nfatal: repository '${url}' not found`);
  return { url, host };
}

function fetchRemote(r: Repo, out: Out, name: string, prune: boolean) {
  const { url, host } = server(r, name);
  const news: string[] = [];
  for (const [b, id] of Object.entries(host.branches)) {
    const ref = `${name}/${b}`;
    const old = r.remoteRefs[ref];
    if (old === id) continue;
    r.remoteRefs[ref] = id;
    if (!old) news.push(` * [new branch]      ${b} -> ${ref}`);
    else if (isAncestor(r, old, id)) news.push(`   ${short(old)}..${short(id)}  ${b} -> ${ref}`);
    else news.push(` + ${short(old)}...${short(id)} ${b} -> ${ref}  (forced update)`);
  }
  for (const [t, id] of Object.entries(host.tags))
    if (!r.tags[t]) {
      r.tags[t] = id;
      news.push(` * [new tag]         ${t} -> ${t}`);
    }
  if (prune)
    for (const ref of Object.keys(r.remoteRefs))
      if (ref.startsWith(name + "/") && !host.branches[ref.slice(name.length + 1)]) {
        delete r.remoteRefs[ref];
        news.push(` - [deleted]         (none) -> ${ref}`);
      }
  if (news.length) {
    out.say(`From ${url}`);
    news.forEach((n) => out.say(n));
  }
}

function favorOf(value: string | undefined) {
  if (value === undefined || value === "ours" || value === "theirs") return value;
  return fail(`fatal: unknown strategy option: -X${value}`);
}

export function mergeInto(
  r: Repo, out: Out, theirs: string,
  opts: { label: string; message: string; noFf?: boolean; ffOnly?: boolean; squash?: boolean; noCommit?: boolean; favor?: "ours" | "theirs"; log: string },
) {
  if (r.op?.type === "merge" || Object.keys(r.conflicts).length)
    fail("error: Merging is not possible because you have unmerged files.\nfatal: Exiting because of an unresolved conflict.");
  guardOperation(r, "merge");
  const ours = headId(r);
  if (!ours) {
    switchTree(r, {}, treeOf(r, theirs), "merge");
    return moveHead(r, theirs, `${opts.log}: Fast-forward`);
  }
  if (isAncestor(r, theirs, ours)) return out.say("Already up to date.");
  const canFf = isAncestor(r, ours, theirs);
  if (canFf && !opts.noFf) {
    switchTree(r, treeOf(r, ours), treeOf(r, theirs), "merge");
    out.say(`Updating ${short(ours)}..${short(theirs)}\nFast-forward`);
    if (opts.squash) out.say("Squash commit -- not updating HEAD");
    else {
      r.origHead = ours;
      moveHead(r, theirs, `${opts.log}: Fast-forward`);
    }
    return stat(out, treeOf(r, ours), treeOf(r, theirs));
  }
  if (opts.ffOnly) fail("fatal: Not possible to fast-forward, aborting.");
  const base = mergeBase(r, ours, theirs);
  if (!base) fail("fatal: refusing to merge unrelated histories");
  const res = applyChange(r, treeOf(r, base), treeOf(r, theirs), { ours: "HEAD", theirs: opts.label, favor: opts.favor });
  res.notes.forEach((n) => out.say(n, n.startsWith("CONFLICT") ? "err" : undefined));
  r.origHead = ours;
  const conflicted = Object.keys(res.conflicts).length > 0;
  if (!opts.squash) r.op = { type: "merge", theirs, message: opts.message, orig: ours };
  if (conflicted) {
    out.ok = false;
    return out.say("Automatic merge failed; fix conflicts and then commit the result.", "err");
  }
  if (opts.squash) return out.say("Squash commit -- not updating HEAD\nAutomatic merge went well; stopped before committing as requested");
  if (opts.noCommit) return out.say("Automatic merge went well; stopped before committing as requested");
  const id = createCommit(r, [ours, theirs], opts.message, r.index);
  r.op = null;
  moveHead(r, id, `${opts.log}: Merge made by the 'ort' strategy.`);
  out.say("Merge made by the 'ort' strategy.");
  stat(out, treeOf(r, ours), treeOf(r, id));
}

export function rebaseOnto(
  r: Repo, out: Out, upstream: string | null, onto: string | null,
  opts: { interactive?: boolean; autosquash?: boolean } = {},
) {
  guardOperation(r, "rebase");
  const st = getStatus(r);
  if (st.unstaged.length) fail("error: cannot rebase: You have unstaged changes.\nerror: Please commit or stash them.");
  if (st.staged.length) fail("error: cannot rebase: Your index contains uncommitted changes.\nerror: Please commit or stash them.");
  const orig = needHead(r);
  const branch = currentBranch(r);
  const mine = between(r, upstream ?? undefined, orig);
  const picks = mine.filter((c) => c.parents.length < 2).reverse();
  const linear = picks.length === mine.length;
  let todo = picks.map((c): Pick => ({ action: "pick", id: c.id }));
  if (opts.autosquash) todo = autosquash(r, todo);
  if (opts.interactive) {
    const lines = todo.map((t) => `${t.action} ${short(t.id)} # ${subject(r.commits[t.id])}`);
    const range = `${upstream ? `${short(upstream)}..` : ""}${short(orig)}${onto ? ` onto ${short(onto)}` : ""}`;
    const text = `${lines.join("\n") || "noop"}\n\n# Rebase ${range} (${plural(todo.length, "command")})\n#${TODO_HELP}`;
    return openEditor(r, out, "rebase-merge/git-rebase-todo", text, { type: "todo", upstream, onto });
  }
  const tidy = !todo.some((t) => t.action !== "pick");
  if (onto && upstream && isAncestor(r, onto, orig) && linear && tidy && mergeBase(r, upstream, orig) === onto)
    return out.say(branch ? `Current branch ${branch} is up to date.` : "HEAD is up to date.");
  startRebase(r, out, onto, todo);
}

/* ---------- choosing hunks: git add -p ---------- */

const patchEdits = (r: Repo, path: string) => edits(toLines(r.index[path]), toLines(r.work[path]));

function startPatch(r: Repo, out: Out, specs: string[]) {
  const files = getStatus(r).unstaged
    .filter((c) => c.kind === "modified" && (!specs.length || specs.some((s) => matchPath(s, c.path))))
    .map((c) => c.path);
  if (!files.length) return out.say("No changes.");
  r.prompt = { files, hunks: [], total: 0, accepted: [] };
  openPatchFile(r, out);
}

function openPatchFile(r: Repo, out: Out) {
  const p = r.prompt!;
  const path = p.files[0];
  if (!path) return void (r.prompt = null);
  p.hunks = hunkBlocks(changeBlocks(patchEdits(r, path)));
  p.total = p.hunks.length;
  p.accepted = [];
  out.add(diffFile(path, r.index[path], r.work[path]).slice(0, 3));
  showPatchHunk(r, out);
}

function showPatchHunk(r: Repo, out: Out) {
  const p = r.prompt!;
  const list = patchEdits(r, p.files[0]);
  const blocks = changeBlocks(list);
  const hunk = p.hunks[0];
  out.add(showHunk(list, blocks[hunk[0]][0], blocks[hunk[hunk.length - 1]][1]));
}

export function patchQuestion(p: PatchPrompt): string {
  const split = p.hunks[0].length > 1 ? ",s" : "";
  return `(${p.total - p.hunks.length + 1}/${p.total}) Stage this hunk [y,n,q,a,d${split},?]?`;
}

/** Take one answer to the question `git add -p` is asking. */
export function answerPatch(r: Repo, answer: string, out: Out) {
  const p = r.prompt!;
  const path = p.files[0];
  const key = answer.trim().toLowerCase()[0];
  if (key === "s" && p.hunks[0].length > 1) {
    const [first, ...rest] = p.hunks;
    p.hunks = [...first.map((b) => [b]), ...rest];
    p.total += first.length - 1;
    out.say(`Split into ${first.length} hunks.`);
    return showPatchHunk(r, out);
  }
  if (!key || !"ynqad".includes(key)) {
    out.say("y - stage this hunk\nn - do not stage this hunk\nq - quit; do not stage this hunk or any of the remaining ones\na - stage this hunk and all later hunks in the file\nd - do not stage this hunk or any of the later hunks in the file\ns - split the current hunk into smaller hunks\n? - print help", "dim");
    return showPatchHunk(r, out);
  }
  if (key === "y") p.accepted.push(...p.hunks[0]);
  if (key === "a") p.accepted.push(...p.hunks.flat());
  p.hunks = key === "y" || key === "n" ? p.hunks.slice(1) : [];
  if (p.hunks.length) return showPatchHunk(r, out);
  const list = patchEdits(r, path);
  const blocks = changeBlocks(list);
  const taken = (i: number) => p.accepted.some((b) => i >= blocks[b][0] && i <= blocks[b][1]);
  if (p.accepted.length)
    r.index[path] = fromLines(list.filter((e, i) => (e.op === " " ? true : e.op === "+" ? taken(i) : !taken(i))).map((e) => e.text));
  p.files = key === "q" ? [] : p.files.slice(1);
  openPatchFile(r, out);
}

/* ---------- the commands ---------- */

export interface Command {
  usage: string;
  summary: string;
  /** Works before `git init`. */
  anywhere?: boolean;
  run: (r: Repo, argv: string[], out: Out) => void;
}

const checkoutFlags: Spec = {
  flags: ["--detach", "-f", "--force", "--ours", "--theirs", "-q", "--track", "-t"],
  values: ["-b", "-B", "-c", "-C", "--create"],
};

function stashApply(r: Repo, out: Out, n: number, drop: boolean) {
  const entry = r.stash[n] ?? fail(n === 0 ? "No stash entries found." : `error: stash@{${n}} is not a valid reference`);
  requireNoConflicts(r, "Applying a stash");
  const base = treeOf(r, entry.base);
  const ours = r.index;
  const res = mergeTrees(base, ours, entry.work, { ours: "Updated upstream", theirs: "Stashed changes" });
  const next: Tree = { ...res.tree, ...res.marked };
  const touched = changedPaths(ours, next);
  const dirty = touched.filter((p) => r.work[p] !== ours[p]);
  if (dirty.length)
    fail(
      "error: Your local changes to the following files would be overwritten by merge:\n" +
        dirty.map((p) => `        ${p}\n`).join("") +
        "Please commit your changes or stash them before you merge.\nAborting",
    );
  const blocked = Object.keys(entry.untracked).filter((p) => r.work[p] !== undefined);
  if (blocked.length) fail(blocked.map((p) => `${p} already exists, no checkout\n`).join("") + "error: could not restore untracked files from stash");
  const conflicted = Object.keys(res.conflicts).length > 0;
  for (const p of touched) {
    if (next[p] === undefined) delete r.work[p];
    else r.work[p] = next[p];
    if (p in res.conflicts) delete r.index[p];
    else if (next[p] !== undefined && (ours[p] === undefined || conflicted)) r.index[p] = next[p];
  }
  r.conflicts = res.conflicts;
  Object.assign(r.work, entry.untracked);
  res.notes.forEach((x) => out.say(x, x.startsWith("CONFLICT") ? "err" : undefined));
  if (conflicted) {
    out.ok = false;
    if (drop) out.say("The stash entry is kept in case you need it again.");
    return;
  }
  COMMANDS.status.run(r, [], out);
  if (drop) {
    r.stash.splice(n, 1);
    out.say(`Dropped stash@{${n}}`);
  }
}

function bisectStep(r: Repo, out: Out) {
  const b = r.bisect!;
  if (!b.bad || !b.good.length)
    return out.say(`status: waiting for ${!b.bad && !b.good.length ? "both good and bad commits" : b.bad ? "good commit(s), bad commit known" : "bad commit, 1 good commit known"}`);
  const skip = ancestors(r, ...b.good);
  const suspects = newestFirst(r, [...ancestors(r, b.bad)].filter((id) => !skip.has(id)));
  if (!suspects.length) return fail("error: the good commit is newer than the bad one. Run: git bisect reset");
  if (suspects.length === 1) {
    out.say(`${suspects[0].id} is the first bad commit`, "strong");
    return describe(r, out, suspects[0]);
  }
  const ids = new Set(suspects.map((c) => c.id));
  let best = suspects[1];
  let score = -1;
  for (const c of [...suspects].reverse()) {
    if (c.id === b.bad) continue;
    const n = [...ancestors(r, c.id)].filter((id) => ids.has(id)).length;
    const s = Math.min(n, suspects.length - n);
    if (s > score) [best, score] = [c, s];
    // Git stops at the first commit that splits the range about in half, but never checks the oldest one.
    if (n > 1 && Math.abs(2 * n - suspects.length) <= 1) {
      best = c;
      break;
    }
  }
  const left = Math.floor((suspects.length - 1) / 2);
  out.say(`Bisecting: ${plural(left, "revision")} left to test after this (roughly ${plural(Math.floor(Math.log2(suspects.length)), "step")})`);
  const quiet = new Out();
  goTo(r, quiet, { commit: best.id });
  out.say(`[${best.id}] ${subject(best)}`);
}

export const COMMANDS: Record<string, Command> = {
  init: {
    usage: "git init [-b <branch>]",
    summary: "Create an empty repository in this folder",
    anywhere: true,
    run(r, argv, out) {
      const args = parse("init", argv, { flags: ["-q"], values: ["-b", "--initial-branch"] });
      if (r.initialized) return out.say(`Reinitialized existing Git repository in ~/${r.dir}/.git/`);
      r.initialized = true;
      r.head = { kind: "branch", name: checkBranchName(r, args.get("-b", "--initial-branch") ?? "main") };
      out.say(`Initialized empty Git repository in ~/${r.dir}/.git/`);
    },
  },

  clone: {
    usage: "git clone <url>",
    summary: "Copy a remote repository to your machine",
    anywhere: true,
    run(r, argv, out) {
      const { rest } = parse("clone", argv, {});
      const url = rest[0] ?? fail("fatal: You must specify a repository to clone.");
      if (r.initialized) fail("fatal: this folder is already a git repository, so there is nowhere to clone into.");
      const host = r.hosted[url] ?? fail(`remote: Repository not found.\nfatal: repository '${url}' not found`);
      const dir = rest[1] === "." ? r.dir : rest[1] ? rest[1] : url.replace(/\/$/, "").split("/").pop()!.replace(/\.git$/, "");
      out.say(`Cloning into '${dir}'...`);
      Object.assign(r, { dir, mainDir: dir, cwd: "", initialized: true, work: {}, index: {}, dirs: [] });
      r.remotes.origin = url;
      for (const [b, id] of Object.entries(host.branches)) r.remoteRefs[`origin/${b}`] = id;
      Object.assign(r.tags, host.tags);
      const main = host.branches.main ? "main" : Object.keys(host.branches)[0];
      r.head = { kind: "branch", name: main ?? "main" };
      if (!main) return out.say("warning: You appear to have cloned an empty repository.");
      r.upstream[main] = `origin/${main}`;
      moveHead(r, host.branches[main], `clone: from ${url}`);
      r.index = { ...headTree(r) };
      r.work = { ...headTree(r) };
      out.say(`Receiving objects: 100% (${ancestors(r, headId(r)).size * 3}/${ancestors(r, headId(r)).size * 3}), done.`);
      out.say(`(practice terminal: moved you into ${dir}/ for you)`, "dim");
    },
  },

  config: {
    usage: 'git config [--global] <key> ["<value>"]',
    summary: "Read or change settings such as user.name",
    anywhere: true,
    run(r, argv, out) {
      const args = parse("config", argv, { flags: ["--global", "--local", "--list", "-l", "--get", "--unset"] });
      const [key, value] = args.rest[0] === "set" || args.rest[0] === "get" ? args.rest.slice(1) : args.rest;
      if (args.has("--list", "-l") || args.rest[0] === "list")
        return Object.entries(r.config).forEach(([k, v]) => out.say(`${k}=${v}`));
      if (!key) fail(`usage: ${COMMANDS.config.usage}`);
      if (!key.includes(".")) fail(`error: key does not contain a section: ${key}`);
      if (args.has("--unset")) delete r.config[key];
      else if (value !== undefined) r.config[key] = value;
      else if (r.config[key] !== undefined) out.say(r.config[key]);
      else out.ok = false;
    },
  },

  status: {
    usage: "git status [-s]",
    summary: "Show what is staged, changed and untracked",
    run(r, argv, out) {
      const args = parse("status", argv, { flags: ["-s", "--short", "-b", "--branch"] });
      const st = getStatus(r);
      const rel = (p: string) => relativePath(r.cwd, p) || "./";
      const untracked = new Set<string>();
      for (const p of st.untracked) {
        // Collapse a folder that holds nothing tracked, as git does.
        const parts = p.split("/");
        let shown = p;
        for (let i = 1; i < parts.length; i++) {
          const dir = parts.slice(0, i).join("/") + "/";
          if (!Object.keys(r.index).some((k) => k.startsWith(dir))) {
            shown = dir;
            break;
          }
        }
        untracked.add(shown);
      }
      if (args.has("-s", "--short")) {
        const rows: Record<string, string> = {};
        const code = (k: string) => (k === "new file" ? "A" : k[0].toUpperCase());
        const moved = findRenames(headTree(r), r.index, st.staged);
        for (const c of st.staged) if (!moved.gone.has(c.path)) rows[c.path] = moved.from[c.path] ? "R " : code(c.kind) + " ";
        for (const c of st.unstaged) rows[c.path] = (rows[c.path]?.[0] ?? " ") + code(c.kind);
        for (const p of st.conflicts) {
          const { ours, theirs, base } = r.conflicts[p];
          rows[p] = ours === undefined ? "DU" : theirs === undefined ? "UD" : base === undefined ? "AA" : "UU";
        }
        if (args.has("-b", "--branch")) out.say(`## ${currentBranch(r) ?? "HEAD (no branch)"}`);
        Object.keys(rows).sort().forEach((p) => out.say(`${rows[p]} ${moved.from[p] ? `${rel(moved.from[p])} -> ` : ""}${rel(p)}`));
        return untracked.forEach((p) => out.say(`?? ${rel(p)}`));
      }
      const branch = currentBranch(r);
      if (r.op?.type === "rebase") out.say(`interactive rebase in progress; onto ${short(needHead(r))}`);
      else out.say(branch ? `On branch ${branch}` : `HEAD detached at ${short(needHead(r))}`);
      if (branch && headId(r)) {
        const lines = trackingLines(r, branch);
        lines.forEach((l) => out.say(l));
        if (lines.length) out.say("");
      }
      if (!headId(r)) out.say("\nNo commits yet\n");
      if (r.op) {
        const { type } = r.op;
        const left = st.conflicts.length > 0;
        if (type === "merge")
          out.say(
            left
              ? 'You have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)\n'
              : 'All conflicts fixed but you are still merging.\n  (use "git commit" to conclude merge)\n',
          );
        else {
          const rebasing = type === "rebase";
          if (r.op.stopped)
            out.say(
              `You are currently editing a commit while rebasing${r.op.branch ? ` branch '${r.op.branch}'` : ""} on '${short(needHead(r))}'.\n  (use "git commit --amend" to amend the current commit)\n  (use "git rebase --continue" once you are satisfied with your changes)\n`,
            );
          else
          out.say(
            (rebasing
              ? `You are currently rebasing${r.op.branch ? ` branch '${r.op.branch}'` : ""} on '${short(needHead(r))}'.`
              : `You are currently ${type === "revert" ? "reverting" : "cherry-picking"} commit ${short(r.op.current ?? r.op.orig)}.`) +
              `\n  (${left ? `fix conflicts and ${rebasing ? "then " : ""}run` : "all conflicts fixed: run"} "git ${type} --continue")` +
              (rebasing && !left ? "\n" : `\n  (use "git ${type} --skip" to skip this patch)\n  (use "git ${type} --abort" to ${rebasing ? "check out the original branch" : `cancel the ${type} operation`})\n`),
          );
        }
      }
      const label = (c: { kind: string; path: string }) => `        ${(c.kind + ":").padEnd(12)}${rel(c.path)}${isLink(r.index[c.path]) && c.kind === "modified" ? " (new commits)" : ""}`;
      // Git leaves this hint out during a merge or cherry-pick, where unstaging is rarely what you want.
      const unstage = r.op?.type === "merge" || r.op?.type === "cherry-pick" ? "" : `\n  (use "git ${headId(r) ? "restore --staged" : "rm --cached"} <file>..." to unstage)`;
      if (st.staged.length) {
        out.say("Changes to be committed:" + unstage);
        const moved = findRenames(headTree(r), r.index, st.staged);
        for (const c of st.staged) {
          if (moved.gone.has(c.path)) continue;
          const from = moved.from[c.path];
          out.say(from ? label({ kind: "renamed", path: c.path }).replace(rel(c.path), `${rel(from)} -> ${rel(c.path)}`) : label(c).replace(" (new commits)", ""), "add");
        }
        out.say("");
      }
      if (st.conflicts.length) {
        const gone = st.conflicts.some((p) => r.conflicts[p].ours === undefined || r.conflicts[p].theirs === undefined);
        out.say(`Unmerged paths:${unstage}\n  (use "git add${gone ? "/rm" : ""} <file>..." ${gone ? "as appropriate " : ""}to mark resolution)`);
        for (const p of st.conflicts) {
          const { ours, theirs, base } = r.conflicts[p];
          const kind = ours === undefined ? "deleted by us:" : theirs === undefined ? "deleted by them:" : base === undefined ? "both added:" : "both modified:";
          out.say(`        ${kind.padEnd(17)}${rel(p)}`, "del");
        }
        out.say("");
      }
      if (st.unstaged.length) {
        const rm = st.unstaged.some((c) => c.kind === "deleted") ? "/rm" : "";
        out.say(`Changes not staged for commit:\n  (use "git add${rm} <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)`);
        st.unstaged.forEach((c) => out.say(label(c), "del"));
        out.say("");
      }
      if (untracked.size) {
        out.say('Untracked files:\n  (use "git add <file>..." to include in what will be committed)');
        untracked.forEach((p) => out.say(`        ${rel(p)}`, "del"));
        out.say("");
      }
      if (st.staged.length) return;
      if (st.unstaged.length || st.conflicts.length) out.say('no changes added to commit (use "git add" and/or "git commit -a")');
      else if (untracked.size) out.say('nothing added to commit but untracked files present (use "git add" to track)');
      else if (!headId(r)) out.say('nothing to commit (create/copy files and use "git add" to track)');
      else out.say("nothing to commit, working tree clean");
    },
  },

  add: {
    usage: "git add <file>...  |  git add .  |  git add -p [<file>]",
    summary: "Stage changes for the next commit",
    run(r, argv, out) {
      const args = parse("add", argv, { flags: ["-A", "--all", "-u", "--update", "-f", "--force", "-v", "-p", "--patch", "-N", "--intent-to-add"] });
      if (args.has("-p", "--patch")) return startPatch(r, out, [...args.rest, ...(args.paths ?? [])]);
      const everything = args.has("-A", "--all", "-u", "--update");
      const specs = [...args.rest, ...(args.paths ?? [])];
      if (!specs.length && !everything)
        return out.say("Nothing specified, nothing added.\nhint: Maybe you wanted to say 'git add .'?");
      const known = new Set([...Object.keys(r.index), ...Object.keys(r.conflicts)]);
      const candidates = new Set([...known, ...Object.keys(r.work)]);
      const ignored: string[] = [];
      for (const spec of specs.length ? specs : ["."]) {
        const hits = [...candidates].filter((p) => matchPath(spec, p));
        if (!hits.length && spec !== ".") fail(`fatal: pathspec '${spec}' did not match any files`);
        for (const p of hits) {
          if (!known.has(p)) {
            if (args.has("-u", "--update")) continue;
            if (isIgnored(r, p) && !args.has("-f", "--force")) {
              if (p === spec) ignored.push(p);
              continue;
            }
          }
          delete r.conflicts[p];
          if (r.work[p] === undefined) delete r.index[p];
          else r.index[p] = r.work[p];
        }
      }
      if (ignored.length) {
        out.ok = false;
        out.say(`The following paths are ignored by one of your .gitignore files:\n${ignored.join("\n")}\nhint: Use -f if you really want to add them.`, "err");
      }
    },
  },

  commit: {
    usage: 'git commit [-a] [-m "<message>"]  |  --amend [--no-edit]  |  --fixup=<commit>',
    summary: "Record the staged changes as a new commit",
    run(r, argv, out) {
      const args = parse("commit", argv, {
        flags: ["-a", "--all", "--amend", "--no-edit", "--allow-empty", "-q", "-v", "--no-verify", "-n"],
        values: ["-m", "--message", "--fixup", "--squash", "--author"],
      });
      const specs = [...args.rest, ...(args.paths ?? [])];
      const before = { index: { ...r.index }, conflicts: { ...r.conflicts } };
      if (args.has("-a", "--all") || specs.length) {
        const known = [...Object.keys(r.index), ...Object.keys(r.conflicts)];
        for (const p of specs.length ? selectPaths(specs, known) : known) {
          delete r.conflicts[p];
          if (r.work[p] === undefined) delete r.index[p];
          else r.index[p] = r.work[p];
        }
      }
      requireNoConflicts(r, "Committing");
      const given = [...args.all("-m"), ...args.all("--message")];
      for (const kind of ["fixup", "squash"]) {
        const rev = args.get(`--${kind}`);
        if (rev) given.unshift(`${kind}! ${subject(r.commits[mustResolve(r, rev)])}`);
      }
      if (given.some((m) => !m.trim())) fail("Aborting commit due to empty commit message.");
      const head = headId(r);
      const amend = args.has("--amend");
      if (amend && !head) fail("fatal: You have nothing to amend.");
      if (amend && r.op && !(r.op.type === "rebase" && !r.op.current)) fail(`fatal: You are in the middle of a ${r.op.type} -- cannot amend.`);
      const picking = r.op && r.op.type !== "merge" && r.op.current ? r.commits[r.op.current] : null;
      const preset = r.op?.type === "merge" ? r.op.message
        : picking ? (r.op!.type === "revert" ? revertMessage(picking) : picking.message)
        : amend ? r.commits[head!].message : null;
      const base = amend ? treeOf(r, r.commits[head!].parents[0]) : headTree(r);
      const empty = !changedPaths(base, r.index).length;
      if (empty && !amend && r.op?.type !== "merge" && !args.has("--allow-empty")) {
        out.ok = false;
        return COMMANDS.status.run(r, [], out);
      }
      const message = given.length ? given.join("\n\n") : preset;
      if (!args.has("--no-verify", "-n") && !runHook(r, "pre-commit", out)) {
        Object.assign(r, before);
        return;
      }
      if (!message || (amend && !given.length && !args.has("--no-edit"))) {
        const st = getStatus(r);
        const list = st.staged.map((c) => `#\t${c.kind}: ${c.path}`).join("\n");
        // Nothing is staged for good until the message is saved, just as in git.
        Object.assign(r, before);
        return openEditor(
          r, out, "COMMIT_EDITMSG",
          `${message ?? ""}\n${EDIT_NOTE} On branch ${currentBranch(r) ?? "(detached)"}\n# Changes to be committed:\n${list}\n#\n`,
          { type: "commit", argv: argv.includes("--") ? [...argv.slice(0, argv.indexOf("--")), ...argv.slice(argv.indexOf("--") + 1)] : argv },
        );
      }
      r.lastMessage = message;
      if (!args.has("--no-verify", "-n") && !runHook(r, "commit-msg", out)) {
        Object.assign(r, before);
        return;
      }
      const parents = amend ? r.commits[head!].parents : head ? [head] : [];
      if (r.op?.type === "merge") parents.push(r.op.theirs);
      const id = createCommit(r, [...parents], message, r.index, args.get("--author")?.replace(/ *<.*/, "") ?? (amend ? r.commits[head!].author : undefined));
      if (amend && r.op && r.op.type !== "merge") r.op.stopped = id;
      const kind = amend ? " (amend)" : !head ? " (initial)" : r.op?.type === "merge" ? " (merge)" : "";
      moveHead(r, id, `commit${kind}: ${message.split("\n")[0]}`);
      if (r.op?.type === "merge") r.op = null;
      else if (r.op) {
        r.op.current = null;
        if (r.op.type !== "rebase" && !r.op.todo.length) r.op = null;
      }
      commitSummary(r, out, id);
    },
  },

  log: {
    usage: "git log [--oneline] [--graph] [--all] [-n <count>] [<range>] [-- <file>]",
    summary: "Show the commit history",
    run(r, argv, out) {
      const args = parse("log", argv.map((a) => (/^-\d+$/.test(a) ? `-n${a.slice(1)}` : a)), {
        flags: ["--oneline", "--graph", "--all", "--decorate", "-p", "--patch", "--stat", "--name-only", "--reverse", "--merges", "--no-merges"],
        values: ["-n", "--max-count", "--author", "--grep"],
      });
      if (!args.has("--all")) needHead(r);
      const { revs, paths } = splitRevs(r, args);
      let list = args.has("--all")
        ? newestFirst(r, ancestors(r, ...visibleTips(r)))
        : range(r, revs.length ? revs : ["HEAD"]);
      if (args.has("--graph")) list = topological(list);
      if (paths.length)
        list = list.filter((c) =>
          changedPaths(treeOf(r, c.parents[0]), c.tree).some((p) => paths.some((s) => matchPath(s, p))),
        );
      const author = args.get("--author")?.toLowerCase();
      const grep = args.get("--grep")?.toLowerCase();
      list = list.filter(
        (c) =>
          (!author || c.author.toLowerCase().includes(author)) &&
          (!grep || c.message.toLowerCase().includes(grep)) &&
          (!args.has("--merges") || c.parents.length > 1) &&
          (!args.has("--no-merges") || c.parents.length < 2),
      );
      const max = args.get("-n", "--max-count");
      if (max !== undefined) list = list.slice(0, Number(max));
      if (args.has("--reverse")) list.reverse();
      const refs = out.piped && !args.has("--decorate") ? {} : refsAt(r);
      const columns: string[] = [];
      const shown = new Set(list.map((c) => c.id));
      list.forEach((c, n) => {
        let prefix = "";
        let at = 0;
        if (args.has("--graph")) {
          at = columns.indexOf(c.id);
          if (at < 0) at = columns.push(c.id) - 1;
          prefix = columns.map((_, i) => (i === at ? "*" : "|")).join(" ") + " ";
        }
        if (args.has("--oneline")) out.say(`${prefix}${short(c.id)}${decorate(refs[c.id])} ${subject(c)}`);
        else {
          if (n && !args.has("--graph")) out.say("");
          describe(r, out, c, prefix, refs[c.id]);
          if (args.has("--graph")) out.say(prefix.replace("*", c.parents.length ? "|" : " ").trimEnd());
        }
        if (args.has("-p", "--patch", "--stat", "--name-only") && c.parents.length < 2) {
          if (!args.has("--oneline")) out.say("");
          diffTrees(out, treeOf(r, c.parents[0]), c.tree, args, paths);
        }
        if (!args.has("--graph")) return;
        const parents = c.parents.filter((p) => shown.has(p));
        const bars = (count: number) => "| ".repeat(count);
        if (!parents.length) columns.splice(at, 1);
        else {
          columns[at] = parents[0];
          if (parents[1] && !columns.includes(parents[1])) {
            columns.splice(at + 1, 0, parents[1]);
            out.say(`${bars(at)}|\\${columns.slice(at + 2).map(() => " \\").join("")}`);
          }
          for (let j = columns.length - 1; j > 0; j--)
            if (columns.indexOf(columns[j]) < j) {
              columns.splice(j, 1);
              out.say(`${bars(j - 1)}|/${columns.slice(j).map(() => " /").join("")}`);
            }
        }
      });
    },
  },

  show: {
    usage: "git show [<commit>]  |  git show <commit>:<file>",
    summary: "Show one commit and the change it made",
    run(r, argv, out) {
      const args = parse("show", argv, { flags: ["--stat", "--name-only", "--oneline"] });
      needHead(r);
      for (const rev of args.rest.length ? args.rest : ["HEAD"]) {
        const colon = rev.indexOf(":");
        if (colon >= 0) {
          const file = rev.slice(colon + 1);
          const tree = colon ? treeOf(r, mustResolve(r, rev.slice(0, colon))) : r.index;
          if (tree[file] === undefined) fail(`fatal: path '${file}' does not exist in '${rev.slice(0, colon)}'`);
          toLines(tree[file]).forEach((l) => out.say(l));
          continue;
        }
        const c = r.commits[mustResolve(r, rev)];
        if (args.has("--oneline")) out.say(`${short(c.id)} ${subject(c)}`);
        else {
          describe(r, out, c, "", refsAt(r)[c.id]);
          out.say("");
        }
        if (c.parents.length < 2) diffTrees(out, treeOf(r, c.parents[0]), c.tree, args);
      }
    },
  },

  diff: {
    usage: "git diff [--staged] [<commit> [<commit>]] [-- <file>]",
    summary: "Show changes line by line",
    run(r, argv, out) {
      const args = parse("diff", argv, { flags: ["--staged", "--cached", "--stat", "--name-only"] });
      const { revs, paths } = splitRevs(r, args);
      const work: Tree = {};
      for (const p of Object.keys(r.index)) if (r.work[p] !== undefined) work[p] = r.work[p];
      let [a, b]: [Tree, Tree] = [r.index, work];
      const dots = /^(.*?)(\.{2,3})(.*)$/.exec(revs[0] ?? "");
      if (dots) {
        const [x, y] = [mustResolve(r, dots[1] || "HEAD"), mustResolve(r, dots[3] || "HEAD")];
        [a, b] = [treeOf(r, dots[2] === "..." ? mergeBase(r, x, y) : x), treeOf(r, y)];
      } else if (args.has("--staged", "--cached")) [a, b] = [revs[0] ? treeOf(r, mustResolve(r, revs[0])) : headTree(r), r.index];
      else if (revs.length === 2) [a, b] = [treeOf(r, mustResolve(r, revs[0])), treeOf(r, mustResolve(r, revs[1]))];
      else if (revs.length === 1) a = treeOf(r, mustResolve(r, revs[0]));
      else
        for (const p of Object.keys(r.conflicts)) {
          if (paths.length && !paths.some((s) => matchPath(s, p))) continue;
          out.say(`diff --cc ${p}`, "strong");
          toLines(r.work[p]).forEach((l) => out.say(`  ${l}`, /^(<{7}|={7}|>{7})/.test(l) ? "strong" : undefined));
        }
      diffTrees(out, a, b, args, paths);
    },
  },

  branch: {
    usage: "git branch [<name> [<start>]]  |  -d <name>  |  -m <new-name>",
    summary: "List, create, rename or delete branches",
    run(r, argv, out) {
      const args = parse("branch", argv, {
        flags: ["-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "-d", "-D", "--delete", "-m", "-M", "--move", "-f", "--force", "--show-current", "--merged", "--no-merged", "--list", "--unset-upstream"],
        values: ["-u", "--set-upstream-to"],
      });
      const here = currentBranch(r);
      if (args.has("--show-current")) return here ? out.say(here) : undefined;
      const up = args.get("-u", "--set-upstream-to");
      if (up) {
        const name = args.rest[0] ?? here ?? fail("fatal: HEAD is detached, so there is no branch to track");
        if (!r.remoteRefs[up]) fail(`fatal: the requested upstream branch '${up}' does not exist`);
        r.upstream[name] = up;
        return out.say(`branch '${name}' set up to track '${up}'.`);
      }
      if (args.has("--unset-upstream")) return void delete r.upstream[here ?? ""];
      if (args.has("-d", "-D", "--delete")) {
        if (!args.rest.length) fail("fatal: branch name required");
        for (const name of args.rest) {
          if (args.has("-r")) {
            if (!r.remoteRefs[name]) fail(`error: remote-tracking branch '${name}' not found`);
            out.say(`Deleted remote-tracking branch ${name} (was ${short(r.remoteRefs[name])}).`);
            delete r.remoteRefs[name];
            continue;
          }
          const id = r.branches[name] ?? fail(`error: branch '${name}' not found`);
          const other = branchInUse(r, name);
          if (other) fail(`error: cannot delete branch '${name}' used by worktree at '~/${other}'`);
          if (name === here) fail(`error: cannot delete branch '${name}' used by worktree at '~/${r.dir}'`);
          const target = r.remoteRefs[r.upstream[name]] ?? headId(r);
          if (!args.has("-D", "-f", "--force") && !(target && isAncestor(r, id, target)))
            fail(`error: the branch '${name}' is not fully merged\nhint: If you are sure you want to delete it, run 'git branch -D ${name}'`);
          delete r.branches[name];
          delete r.upstream[name];
          out.say(`Deleted branch ${name} (was ${short(id)}).`);
        }
        return;
      }
      if (args.has("-m", "-M", "--move")) {
        const [from, to] = args.rest.length > 1 ? args.rest : [here ?? fail("fatal: cannot rename: HEAD is detached"), args.rest[0]];
        checkBranchName(r, to);
        if (r.branches[to] && to !== from && !args.has("-M", "-f", "--force")) fail(`fatal: a branch named '${to}' already exists`);
        if (!r.branches[from] && from !== here) fail(`fatal: no branch named '${from}'`);
        const [id, tracking] = [r.branches[from], r.upstream[from]];
        delete r.branches[from];
        delete r.upstream[from];
        if (id) r.branches[to] = id;
        if (tracking) r.upstream[to] = tracking;
        if (here === from) r.head = { kind: "branch", name: to };
        return;
      }
      if (args.rest.length && !args.has("--list", "--merged", "--no-merged")) {
        if (args.rest[0] === here && args.has("-f", "--force")) fail(`fatal: cannot force update the branch '${here}' used by worktree at '~/${r.dir}'`);
        needHead(r);
        return newBranch(r, out, args.rest[0], args.rest[1], args.has("-f", "--force"));
      }
      const verbose = args.has("-v", "-vv", "--verbose");
      const row = (mark: string, name: string, id: string, width: number) =>
        out.say(
          `${mark} ${verbose ? name.padEnd(width) : name}${verbose ? ` ${short(id)} ${r.upstream[name] && args.has("-vv") ? `[${r.upstream[name]}] ` : ""}${subject(r.commits[id])}` : ""}`,
          mark === "*" ? "add" : undefined,
        );
      let names = Object.keys(r.branches).sort();
      const target = args.rest[0] ? mustResolve(r, args.rest[0]) : headId(r);
      if (args.has("--merged")) names = names.filter((n) => isAncestor(r, r.branches[n], target!));
      if (args.has("--no-merged")) names = names.filter((n) => !isAncestor(r, r.branches[n], target!));
      const width = Math.max(0, ...names.map((n) => n.length));
      if (!args.has("-r", "--remotes")) {
        if (r.head.kind === "detached") row("*", `(HEAD detached at ${short(r.head.id)})`, r.head.id, width);
        names.forEach((n) => row(n === here ? "*" : " ", n, r.branches[n], width));
      }
      if (args.has("-a", "--all", "-r", "--remotes"))
        Object.keys(r.remoteRefs).sort().forEach((n) => row(" ", (args.has("-r") ? "" : "remotes/") + n, r.remoteRefs[n], width));
    },
  },

  switch: {
    usage: "git switch <branch>  |  git switch -c <new-branch>",
    summary: "Move to another branch",
    run(r, argv, out) {
      const args = parse("switch", argv, { ...checkoutFlags, flags: [...checkoutFlags.flags!, "--discard-changes"] });
      const force = args.has("-f", "--force", "--discard-changes");
      const name = args.get("-c", "-C", "--create");
      if (name) return createAndSwitch(r, out, name, args.rest[0], args.has("-C"));
      if (!args.rest.length && !args.has("--detach")) fail("fatal: missing branch or commit argument");
      switchTo(r, out, args.rest[0] ?? "HEAD", { detach: args.has("--detach"), allowCommit: false, force });
    },
  },

  checkout: {
    usage: "git checkout <branch>  |  -b <new-branch>  |  [<commit>] -- <file>",
    summary: "Move to a branch or commit, or restore files",
    run(r, argv, out) {
      const args = parse("checkout", argv, checkoutFlags);
      const name = args.get("-b", "-B");
      if (name) return createAndSwitch(r, out, name, args.rest[0], args.has("-B"));
      const side = args.has("--ours") ? "ours" : args.has("--theirs") ? "theirs" : null;
      if (side) {
        const n = takeSide(r, side, [...args.rest, ...(args.paths ?? [])]);
        return out.say(`Updated ${plural(n, "path")} from the index`);
      }
      const [first, ...more] = args.rest;
      const paths = [...more, ...(args.paths ?? [])];
      if (first === undefined && !paths.length) return;
      if (paths.length && (first === undefined || resolve(r, first))) {
        const source = first === undefined ? null : treeOf(r, mustResolve(r, first));
        const n = restorePaths(r, paths, source, { index: !!source, work: true }).length;
        return out.say(`Updated ${plural(n, "path")} from ${first === undefined ? "the index" : short(mustResolve(r, first))}`);
      }
      const isRef = first === "-" || resolve(r, first) || r.remoteRefs[`origin/${first}`];
      if (!isRef && Object.keys(r.index).some((p) => matchPath(first, p))) {
        const n = restorePaths(r, args.rest, null, { index: false, work: true }).length;
        return out.say(`Updated ${plural(n, "path")} from the index`);
      }
      switchTo(r, out, first, { detach: args.has("--detach"), allowCommit: true, force: args.has("-f", "--force") });
    },
  },

  merge: {
    usage: "git merge <branch>  |  git merge --abort",
    summary: "Join another branch into the current one",
    run(r, argv, out) {
      const args = parse("merge", argv, {
        flags: ["--no-ff", "--ff-only", "--ff", "--squash", "--abort", "--continue", "--no-commit", "--no-edit"],
        values: ["-m", "-X", "--strategy-option"],
      });
      if (args.has("--abort", "--continue")) {
        const op = r.op;
        if (op?.type !== "merge") return fail("fatal: There is no merge to abort (MERGE_HEAD missing).");
        if (args.has("--continue")) return COMMANDS.commit.run(r, ["--no-edit"], out);
        hardReset(r, treeOf(r, op.orig));
        r.op = null;
        return;
      }
      const name = args.rest[0] ?? r.upstream[currentBranch(r) ?? ""] ?? fail("fatal: No remote for the current branch.");
      const theirs = resolve(r, name) ?? fail(`merge: ${name} - not something we can merge`);
      const kind = r.branches[name] ? "branch" : r.remoteRefs[name] ? "remote-tracking branch" : r.tags[name] ? "tag" : "commit";
      const here = currentBranch(r);
      const into = here && !["main", "master"].includes(here) ? ` into ${here}` : "";
      mergeInto(r, out, theirs, {
        label: name,
        message: args.get("-m") ?? `Merge ${kind} '${name}'${into}`,
        noFf: args.has("--no-ff"),
        ffOnly: args.has("--ff-only"),
        squash: args.has("--squash"),
        noCommit: args.has("--no-commit"),
        favor: favorOf(args.get("-X", "--strategy-option")),
        log: `merge ${name}`,
      });
    },
  },

  rebase: {
    usage: "git rebase [-i] [--autosquash] <branch>  |  --continue  |  --skip  |  --abort",
    summary: "Replay your commits on top of another branch",
    run(r, argv, out) {
      const args = parse("rebase", argv, {
        flags: ["--continue", "--abort", "--skip", "-i", "--interactive", "--autosquash", "--no-autosquash", "--root"],
        values: ["--onto"],
      });
      if (sequencerFlags(r, out, args, "rebase")) return;
      const opts = {
        interactive: args.has("-i", "--interactive"),
        autosquash: args.has("--autosquash") || (r.config["rebase.autosquash"] === "true" && !args.has("--no-autosquash")),
      };
      if (args.has("--root")) return rebaseOnto(r, out, null, null, opts);
      if (args.rest[1]) switchTo(r, new Out(), args.rest[1], { detach: false, allowCommit: true, force: false });
      const name = args.rest[0] ?? r.upstream[currentBranch(r) ?? ""] ?? fail("fatal: There is no tracking information for the current branch.");
      const upstream = resolve(r, name) ?? fail(`fatal: invalid upstream '${name}'`);
      const onto = args.get("--onto");
      rebaseOnto(r, out, upstream, onto ? mustResolve(r, onto) : upstream, opts);
    },
  },

  "cherry-pick": {
    usage: "git cherry-pick <commit>...  |  --continue  |  --abort",
    summary: "Copy a commit onto the current branch",
    run(r, argv, out) {
      const args = parse("cherry-pick", argv, { flags: ["--continue", "--abort", "--skip", "-n", "--no-commit", "-x"], values: ["-m", "--mainline"] });
      if (sequencerFlags(r, out, args, "cherry-pick")) return;
      startPicks(r, out, args, "cherry-pick");
    },
  },

  revert: {
    usage: "git revert <commit>  |  --continue  |  --abort",
    summary: "Add a new commit that undoes an old one",
    run(r, argv, out) {
      const args = parse("revert", argv, { flags: ["--continue", "--abort", "--skip", "--no-edit", "-n", "--no-commit"], values: ["-m", "--mainline"] });
      if (sequencerFlags(r, out, args, "revert")) return;
      startPicks(r, out, args, "revert");
    },
  },

  reset: {
    usage: "git reset [--soft | --mixed | --hard] [<commit>]  |  git reset <file>",
    summary: "Move the branch back, or unstage files",
    run(r, argv, out) {
      const args = parse("reset", argv, { flags: ["--soft", "--mixed", "--hard", "-q"] });
      const [first, ...more] = args.rest;
      const isRev = first !== undefined && !!resolve(r, first);
      const paths = [...(isRev || first === undefined ? more : args.rest), ...(args.paths ?? [])];
      const mode = args.has("--soft") ? "soft" : args.has("--hard") ? "hard" : "mixed";
      const known = [...Object.keys(r.index), ...Object.keys(headTree(r)), ...Object.keys(r.conflicts)];
      if (paths.length) {
        if (first !== undefined && !isRev && !args.paths && !known.some((p) => matchPath(first, p))) mustResolve(r, first);
        if (mode !== "mixed" || args.has("--mixed")) fail(`fatal: Cannot do ${mode} reset with paths.`);
        const tree = isRev ? treeOf(r, mustResolve(r, first)) : headTree(r);
        for (const p of selectPaths(paths, [...known, ...Object.keys(tree)])) {
          delete r.conflicts[p];
          if (tree[p] === undefined) delete r.index[p];
          else r.index[p] = tree[p];
        }
        return unstagedAfterReset(r, out);
      }
      const old = headId(r);
      if (!old) {
        if (mode !== "soft") r.index = {};
        return;
      }
      const target = mustResolve(r, first ?? "HEAD");
      if (mode === "soft" && (r.op?.type === "merge" || Object.keys(r.conflicts).length)) fail("fatal: Cannot do a soft reset in the middle of a merge.");
      if (mode === "hard") hardReset(r, treeOf(r, target));
      if (mode === "mixed") {
        r.index = { ...treeOf(r, target) };
        r.conflicts = {};
      }
      if (mode !== "soft" && r.op && r.op.type !== "rebase") r.op = null;
      r.origHead = old;
      if (target !== old || first !== undefined) moveHead(r, target, `reset: moving to ${first ?? "HEAD"}`);
      if (mode === "hard") out.say(headAt(r));
      if (mode === "mixed") unstagedAfterReset(r, out);
    },
  },

  restore: {
    usage: "git restore <file>  |  --staged <file>  |  --source=<commit> <file>",
    summary: "Discard edits, or unstage a file",
    run(r, argv) {
      const args = parse("restore", argv, {
        flags: ["--staged", "-S", "--worktree", "-W", "--ours", "--theirs"],
        values: ["--source", "-s"],
      });
      const specs = [...args.rest, ...(args.paths ?? [])];
      if (!specs.length) fail("fatal: you must specify path(s) to restore");
      if (args.has("--ours", "--theirs")) return void takeSide(r, args.has("--ours") ? "ours" : "theirs", specs);
      const index = args.has("--staged", "-S");
      const rev = args.get("--source", "-s");
      const source = rev ? treeOf(r, mustResolve(r, rev)) : index ? headTree(r) : null;
      restorePaths(r, specs, source, { index, work: !index || args.has("--worktree", "-W") });
    },
  },

  stash: {
    usage: 'git stash [-u] [push -m "<message>"]  |  list  |  pop  |  apply  |  drop',
    summary: "Put unfinished changes aside for later",
    run(r, argv, out) {
      const sub = argv[0] && !argv[0].startsWith("-") ? argv[0] : "push";
      const args = parse("stash", argv[0] === sub ? argv.slice(1) : argv, {
        flags: ["-u", "--include-untracked", "-p", "--stat", "--index"],
        values: ["-m", "--message"],
      });
      const n = Number(/\d+/.exec(args.rest[0] ?? "0")?.[0] ?? 0);
      const entry = () => r.stash[n] ?? fail(r.stash.length ? `error: stash@{${n}} is not a valid reference` : "No stash entries found.");
      if (sub === "list") return r.stash.forEach((s, i) => out.say(`stash@{${i}}: ${s.message}`));
      if (sub === "pop" || sub === "apply") {
        const { index, base } = r.stash[n] ?? {};
        stashApply(r, out, n, sub === "pop");
        if (args.has("--index") && out.ok) for (const p of changedPaths(treeOf(r, base), index)) {
          if (index[p] === undefined) delete r.index[p];
          else r.index[p] = index[p];
        }
        return;
      }
      if (sub === "clear") return void (r.stash = []);
      if (sub === "drop") {
        entry();
        r.stash.splice(n, 1);
        return out.say(`Dropped stash@{${n}}`);
      }
      if (sub === "show") {
        const e = entry();
        return args.has("-p") ? diffTrees(out, treeOf(r, e.base), e.work) : stat(out, treeOf(r, e.base), e.work);
      }
      if (sub !== "push" && sub !== "save") fail(`error: unknown stash command: ${sub}`);
      requireNoConflicts(r, "Stashing");
      const head = headId(r) ?? fail("You do not have the initial commit yet");
      const st = getStatus(r);
      const extra = args.has("-u", "--include-untracked") ? st.untracked : [];
      if (st.clean && !extra.length) return out.say("No local changes to save");
      const where = currentBranch(r) ?? "(no branch)";
      const specs = sub === "push" ? [...args.rest, ...(args.paths ?? [])] : [];
      const only = specs.length ? new Set(selectPaths(specs, [...Object.keys(r.index), ...extra])) : null;
      const message = args.get("-m", "--message") ?? (sub === "save" ? args.rest.join(" ") : "");
      const work: Tree = {};
      for (const p of Object.keys(r.index)) {
        const text = only && !only.has(p) ? headTree(r)[p] : r.work[p];
        if (text !== undefined) work[p] = text;
      }
      const untracked: Tree = {};
      for (const p of extra.filter((x) => !only || only.has(x))) {
        untracked[p] = r.work[p];
        delete r.work[p];
      }
      const text = message ? `On ${where}: ${message}` : `WIP on ${where}: ${short(head)} ${subject(r.commits[head])}`;
      r.stash.unshift({ message: text, base: head, index: { ...r.index }, work, untracked });
      if (only) restorePaths(r, [...only].filter((p) => p in r.index), headTree(r), { index: true, work: true });
      else hardReset(r, headTree(r));
      out.say(`Saved working directory and index state ${text}`);
    },
  },

  tag: {
    usage: 'git tag [<name> [<commit>]]  |  -a <name> -m "<message>"  |  -d <name>',
    summary: "Name a commit, usually a release",
    run(r, argv, out) {
      const args = parse("tag", argv, { flags: ["-a", "-d", "--delete", "-l", "--list", "-f"], values: ["-m"] });
      const [name, rev] = args.rest;
      if (!name || args.has("-l", "--list")) return Object.keys(r.tags).sort().forEach((t) => out.say(t));
      if (args.has("-d", "--delete")) {
        const id = r.tags[name] ?? fail(`error: tag '${name}' not found.`);
        delete r.tags[name];
        delete r.tagNotes[name];
        return out.say(`Deleted tag '${name}' (was ${short(id)})`);
      }
      if (r.tags[name] && !args.has("-f")) fail(`fatal: tag '${name}' already exists`);
      checkBranchName(r, name);
      if (args.has("-a") && args.get("-m") === undefined)
        return openEditor(r, out, "TAG_EDITMSG", `\n#\n# Write a message for tag:\n#   ${name}\n# Lines starting with '#' will be ignored.\n`, { type: "tag", argv });
      r.tags[name] = mustResolve(r, rev ?? "HEAD");
      if (args.get("-m") !== undefined) r.tagNotes[name] = args.get("-m")!;
    },
  },

  remote: {
    usage: "git remote [-v]  |  add <name> <url>  |  set-url <name> <url>  |  remove <name>",
    summary: "Manage links to other copies of the repository",
    run(r, argv, out) {
      const args = parse("remote", argv, { flags: ["-v", "--verbose"] });
      const [sub, name, url] = args.rest;
      if (!sub)
        return Object.entries(r.remotes).forEach(([n, u]) =>
          out.say(args.has("-v", "--verbose") ? `${n}\t${u} (fetch)\n${n}\t${u} (push)` : n),
        );
      if (sub === "add") {
        if (!name || !url) fail("usage: git remote add <name> <url>");
        if (r.remotes[name]) fail(`error: remote ${name} already exists.`);
        return void (r.remotes[name] = url);
      }
      if (!["set-url", "remove", "rm", "get-url"].includes(sub)) fail(`error: unknown subcommand: '${sub}'`);
      if (!r.remotes[name]) fail(`error: No such remote '${name}'`);
      if (sub === "get-url") return out.say(r.remotes[name]);
      if (sub === "set-url") {
        if (!url) fail("usage: git remote set-url <name> <newurl>");
        return void (r.remotes[name] = url);
      }
      delete r.remotes[name];
      for (const ref of Object.keys(r.remoteRefs)) if (ref.startsWith(name + "/")) delete r.remoteRefs[ref];
      for (const [b, up] of Object.entries(r.upstream)) if (up.startsWith(name + "/")) delete r.upstream[b];
    },
  },

  fetch: {
    usage: "git fetch [<remote>] [--prune]",
    summary: "Download new commits without touching your branch",
    run(r, argv, out) {
      const args = parse("fetch", argv, { flags: ["--all", "--prune", "-p", "--tags"] });
      const names = args.has("--all") ? Object.keys(r.remotes) : [args.rest[0] ?? "origin"];
      names.forEach((n) => fetchRemote(r, out, n, args.has("--prune", "-p")));
    },
  },

  pull: {
    usage: "git pull [--rebase | --no-rebase | --ff-only] [<remote> <branch>]",
    summary: "Fetch, then merge or rebase the remote branch",
    run(r, argv, out) {
      const args = parse("pull", argv, { flags: ["--rebase", "--no-rebase", "--ff-only", "--no-edit", "-r"] });
      const here = currentBranch(r) ?? fail("fatal: You are not currently on a branch.");
      guardOperation(r, "pull");
      const up = r.upstream[here];
      const remote = args.rest[0] ?? up?.split("/")[0] ?? "origin";
      const branch = args.rest[1] ?? (up?.startsWith(remote + "/") ? up.slice(remote.length + 1) : undefined);
      const { url } = server(r, remote);
      fetchRemote(r, out, remote, false);
      if (!branch)
        return fail(
          `There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=${remote}/<branch> ${here}`,
        );
      const theirs = r.remoteRefs[`${remote}/${branch}`] ?? fail(`fatal: couldn't find remote ref ${branch}`);
      const ours = headId(r);
      const config = r.config["pull.rebase"];
      const rebase = args.has("--rebase", "-r") || (config === "true" && !args.has("--no-rebase"));
      if (ours && !isAncestor(r, theirs, ours) && !isAncestor(r, ours, theirs)) {
        if (!rebase && !args.has("--no-rebase", "--ff-only") && config === undefined) {
          // The fetch half really happened, so keep it and stop without throwing.
          out.ok = false;
          return out.say(
            "hint: You have divergent branches and need to specify how to reconcile them.\nhint: You can do so by running one of these:\nhint:\nhint:   git pull --no-rebase  # merge\nhint:   git pull --rebase     # rebase\nhint:   git pull --ff-only    # fast-forward only\nfatal: Need to specify how to reconcile divergent branches.",
            "err",
          );
        }
        if (rebase) return rebaseOnto(r, out, theirs, theirs);
      }
      mergeInto(r, out, theirs, {
        label: theirs,
        message: `Merge branch '${branch}' of ${url.replace(/\.git$/, "")}${here === "main" ? "" : ` into ${here}`}`,
        ffOnly: args.has("--ff-only"),
        log: "pull",
      });
    },
  },

  push: {
    usage: "git push [-u] [--force-with-lease] [<remote> [<branch>]]  |  --delete <branch>",
    summary: "Upload your commits to a remote",
    run(r, argv, out) {
      const args = parse("push", argv, {
        flags: ["-u", "--set-upstream", "-f", "--force", "--force-with-lease", "--delete", "-d", "--tags", "--all", "--no-verify"],
      });
      const here = currentBranch(r);
      const up = here ? r.upstream[here] : undefined;
      const remote = args.rest[0] ?? up?.split("/")[0] ?? "origin";
      const { url, host } = server(r, remote);
      if (!args.has("--no-verify") && !runHook(r, "pre-push", out)) return out.say(`error: failed to push some refs to '${url}'`, "err");
      const specs = args.rest.slice(1);
      const news: string[] = [];
      if (args.has("--delete", "-d")) specs.forEach((s, i) => (specs[i] = ":" + s));
      if (args.has("--all")) specs.push(...Object.keys(r.branches));
      if (!specs.length && !args.has("--tags")) {
        if (!here) return fail("fatal: You are not currently on a branch.\nTo push the history leading to the current (detached HEAD)\nstate now, use\n\n    git push origin HEAD:<name-of-remote-branch>");
        if (!up && !args.has("-u", "--set-upstream") && !args.rest[0])
          fail(
            `fatal: The current branch ${here} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${remote} ${here}`,
          );
        specs.push(here);
      }
      const lease = args.has("--force-with-lease");
      for (const raw of specs) {
        const force = raw.startsWith("+") || args.has("-f", "--force") || lease;
        const [src, dst = src === "HEAD" ? (here ?? "HEAD") : src] = raw.replace(/^\+/, "").split(":");
        const ref = `${remote}/${dst}`;
        const old = host.branches[dst];
        if (!src) {
          if (host.tags[dst] && !old) delete host.tags[dst];
          else if (!old) fail(`error: unable to delete '${dst}': remote ref does not exist\nerror: failed to push some refs to '${url}'`);
          delete host.branches[dst];
          delete r.remoteRefs[ref];
          news.push(` - [deleted]         ${dst}`);
          continue;
        }
        if (r.tags[src] && !r.branches[src]) {
          host.tags[dst] = r.tags[src];
          news.push(` * [new tag]         ${src} -> ${dst}`);
          continue;
        }
        const id = resolve(r, src);
        if (!id) return fail(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${url}'`);
        const reject = (why: string, hint: string): never =>
          fail(`To ${url}\n ! [rejected]        ${src} -> ${dst} (${why})\nerror: failed to push some refs to '${url}'\n${hint}`);
        if (old && old !== id && !isAncestor(r, old, id)) {
          if (!force) {
            if (r.remoteRefs[ref] === old)
              reject("non-fast-forward", "hint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.");
            reject("fetch first", "hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again.");
          }
          if (lease && r.remoteRefs[ref] !== old) reject("stale info", "hint: Someone pushed since your last fetch. Run 'git fetch' and look first.");
          news.push(` + ${short(old)}...${short(id)} ${src} -> ${dst} (forced update)`);
        } else if (!old) news.push(` * [new branch]      ${src} -> ${dst}`);
        else if (old !== id) news.push(`   ${short(old)}..${short(id)}  ${src} -> ${dst}`);
        host.branches[dst] = id;
        r.remoteRefs[ref] = id;
        if (args.has("-u", "--set-upstream") && r.branches[src]) r.upstream[src] = ref;
      }
      if (args.has("--tags"))
        for (const [t, id] of Object.entries(r.tags))
          if (host.tags[t] !== id) {
            host.tags[t] = id;
            news.push(` * [new tag]         ${t} -> ${t}`);
          }
      if (!news.length) out.say("Everything up-to-date");
      else {
        out.say(`To ${url}`);
        news.forEach((n) => out.say(n));
      }
      if (args.has("-u", "--set-upstream") && here && r.upstream[here]) out.say(`branch '${here}' set up to track '${r.upstream[here]}'.`);
    },
  },

  reflog: {
    usage: "git reflog",
    summary: "Show everywhere HEAD has been, even lost commits",
    run(r, argv, out) {
      const args = parse("reflog", argv.map((a) => (/^-\d+$/.test(a) ? `-n${a.slice(1)}` : a)), { values: ["-n"] });
      const refs = refsAt(r);
      r.reflog
        .slice(0, Number(args.get("-n") ?? r.reflog.length))
        .forEach((e, i) => out.say(`${short(e.id)}${decorate(refs[e.id])} HEAD@{${i}}: ${e.message}`));
    },
  },

  rm: {
    usage: "git rm [--cached] [-r] <file>",
    summary: "Stop tracking a file, and delete it unless --cached",
    run(r, argv, out) {
      const args = parse("rm", argv, { flags: ["--cached", "-r", "-f", "--force"] });
      const specs = [...args.rest, ...(args.paths ?? [])];
      if (!specs.length) fail("fatal: No pathspec was given. Which files should I remove?");
      const tracked = [...Object.keys(r.index), ...Object.keys(r.conflicts)];
      for (const s of specs) {
        if (!tracked.some((p) => matchPath(s, p))) fail(`fatal: pathspec '${s}' did not match any files`);
        const dir = s.replace(/\/$/, "");
        if (!args.has("-r") && !tracked.includes(dir) && !/[*?]/.test(s)) fail(`fatal: not removing '${s}' recursively without -r`);
      }
      const paths = selectPaths(specs, tracked);
      if (!args.has("--cached", "-f", "--force"))
        for (const p of paths) {
          if (r.conflicts[p]) continue;
          if (r.work[p] !== undefined && r.work[p] !== r.index[p])
            fail(`error: the following file has local modifications:\n    ${p}\n(use --cached to keep the file, or -f to force removal)`);
          if (r.index[p] !== headTree(r)[p])
            fail(`error: the following file has changes staged in the index:\n    ${p}\n(use --cached to keep the file, or -f to force removal)`);
        }
      for (const p of paths) {
        delete r.index[p];
        delete r.conflicts[p];
        if (!args.has("--cached")) delete r.work[p];
        out.say(`rm '${p}'`);
      }
    },
  },

  mv: {
    usage: "git mv <from> <to>",
    summary: "Rename a file and stage the rename",
    run(r, argv) {
      const [from, to] = parse("mv", argv, { flags: ["-f"] }).rest;
      if (!from || !to) fail("usage: git mv <source> <destination>");
      if (r.index[from] === undefined) fail(`fatal: not under version control, source=${from}, destination=${to}`);
      const intoDir = to.endsWith("/") || Object.keys(r.work).some((p) => p.startsWith(to + "/"));
      const dest = intoDir ? `${to.replace(/\/$/, "")}/${from.split("/").pop()}` : to;
      if (r.work[dest] !== undefined) fail(`fatal: destination exists, source=${from}, destination=${dest}`);
      r.index[dest] = r.index[from];
      r.work[dest] = r.work[from] ?? r.index[from];
      delete r.index[from];
      delete r.work[from];
    },
  },

  clean: {
    usage: "git clean -n  |  git clean -f [-d]",
    summary: "Delete untracked files (-n shows them first)",
    run(r, argv, out) {
      const args = parse("clean", argv, { flags: ["-f", "--force", "-n", "--dry-run", "-d", "-x"] });
      if (!args.has("-f", "--force", "-n", "--dry-run")) fail("fatal: clean.requireForce is true and -f not given: refusing to clean");
      const specs = [...args.rest, ...(args.paths ?? [])];
      const tracked = Object.keys(r.index);
      for (const p of Object.keys(r.work).sort()) {
        if (p in r.index || p in r.conflicts || (isIgnored(r, p) && !args.has("-x"))) continue;
        if (specs.length && !specs.some((s) => matchPath(s, p))) continue;
        const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";
        if (dir && !args.has("-d") && !specs.length && !tracked.some((k) => k.startsWith(dir))) continue;
        if (args.has("-n", "--dry-run")) out.say(`Would remove ${p}`);
        else {
          delete r.work[p];
          out.say(`Removing ${p}`);
        }
      }
    },
  },

  blame: {
    usage: "git blame <file>",
    summary: "Show who last changed each line",
    run(r, argv, out) {
      const file = parse("blame", argv, {}).rest[0] ?? fail("usage: git blame <file>");
      let c: Commit | undefined = r.commits[needHead(r)];
      if (c.tree[file] === undefined) fail(`fatal: no such path '${file}' in HEAD`);
      const lines = toLines(c.tree[file]);
      const owner = new Array<Commit | null>(lines.length).fill(null);
      let where = lines.map((_, i) => i);
      let text = lines;
      while (c && owner.includes(null)) {
        const parent: Commit | undefined = c.parents.map((p) => r.commits[p]).find((p) => p.tree[file] === c!.tree[file]) ?? r.commits[c.parents[0]];
        const older = toLines(parent?.tree[file]);
        const match = matchLines(text, older);
        where = where.map((at, i) => {
          if (owner[i] || at < 0) return -1;
          if (match[at] < 0) owner[i] = c!;
          return match[at];
        });
        text = older;
        c = parent;
      }
      const width = Math.max(...owner.map((o) => o?.author.length ?? 0));
      lines.forEach((l, i) => out.say(`${short(owner[i]!.id)} (${owner[i]!.author.padEnd(width)} ${String(i + 1).padStart(String(lines.length).length)}) ${l}`));
    },
  },

  bisect: {
    usage: "git bisect start  |  bad [<commit>]  |  good [<commit>]  |  reset",
    summary: "Binary-search history for the commit that broke something",
    run(r, argv, out) {
      const [sub, ...revs] = argv;
      if (sub === "start") {
        guardOperation(r, "bisect");
        needHead(r);
        r.bisect = { bad: revs[0] ? mustResolve(r, revs[0]) : null, good: revs.slice(1).map((x) => mustResolve(r, x)), start: r.bisect?.start ?? r.head };
        return bisectStep(r, out);
      }
      if (!["bad", "new", "good", "old", "reset"].includes(sub)) fail(`usage: ${COMMANDS.bisect.usage}`);
      const b = r.bisect;
      if (!b) return sub === "reset" ? out.say("We are not bisecting.") : fail('You need to start by "git bisect start"');
      if (sub === "reset") {
        if (b.start.kind === "branch") switchTo(r, out, b.start.name, { detach: false, allowCommit: true, force: false });
        else switchTo(r, out, b.start.id, { detach: true, allowCommit: true, force: false });
        r.bisect = null;
        return;
      }
      const ids = (revs.length ? revs : ["HEAD"]).map((x) => mustResolve(r, x));
      if (sub === "bad" || sub === "new") b.bad = ids[0];
      else b.good.push(...ids);
      bisectStep(r, out);
    },
  },

  "rev-parse": {
    usage: "git rev-parse [--short] <name>",
    summary: "Turn a name into a commit hash",
    run(r, argv, out) {
      const args = parse("rev-parse", argv, { flags: ["--short", "--abbrev-ref"] });
      for (const rev of args.rest) {
        if (args.has("--abbrev-ref") && rev === "HEAD") out.say(currentBranch(r) ?? "HEAD");
        else out.say(args.has("--short") ? short(mustResolve(r, rev)) : mustResolve(r, rev));
      }
    },
  },
};

function createAndSwitch(r: Repo, out: Out, name: string, start: string | undefined, reset: boolean) {
  guardOperation(r, "switch branch");
  const existed = !!r.branches[name];
  const target = start ? mustResolve(r, start) : headId(r);
  if (target) switchTree(r, headTree(r), treeOf(r, target), "checkout");
  const from = r.head;
  newBranch(r, out, name, start, reset);
  if (target) {
    // The tree has already moved, so only HEAD is left to update.
    r.previous = from.kind === "branch" ? from.name : from.id;
    r.head = { kind: "branch", name };
    logRef(r, target, `checkout: moving from ${r.previous} to ${name}`);
  }
  out.say(existed ? `Switched to and reset branch '${name}'` : `Switched to a new branch '${name}'`);
}

function unstagedAfterReset(r: Repo, out: Out) {
  const { unstaged } = getStatus(r);
  if (!unstaged.length) return;
  out.say("Unstaged changes after reset:");
  unstaged.forEach((c) => out.say(`${c.kind[0].toUpperCase()}\t${c.path}`));
}

function startPicks(r: Repo, out: Out, args: Args, type: "cherry-pick" | "revert") {
  const mainline = args.get("-m", "--mainline");
  if (!args.rest.length) fail(`usage: ${COMMANDS[type].usage}`);
  guardOperation(r, type);
  const todo = args.rest.flatMap((rev) => {
    if (!rev.includes("..")) return [mustResolve(r, rev)];
    const list = range(r, [rev]).map((c) => c.id);
    return type === "revert" ? list : list.reverse();
  });
  for (const id of todo)
    if (r.commits[id].parents.length > 1 && !mainline)
      fail(`error: commit ${id} is a merge but no -m option was given.\nfatal: ${type} failed`);
    else if (mainline && !r.commits[id].parents[Number(mainline) - 1])
      fail(`error: commit ${id} does not have parent ${mainline}\nfatal: ${type} failed`);
  r.op = {
    type, orig: needHead(r), todo: todo.map((id) => ({ action: "pick", id })), current: null, branch: null,
    mainline: mainline ? Number(mainline) : undefined,
    noCommit: args.has("-n", "--no-commit"),
    note: args.has("-x"),
  };
  runSequence(r, out);
}
