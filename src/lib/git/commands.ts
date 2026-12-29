import { counted, fail, needHead, Out, parse, parts, type Args, type Command, type Spec } from "./base";
import { changeBlocks, changedPaths, countChanges, diffFile, edits, fileChanges, fromLines, hunkBlocks, mergeText, showHunk, toLines } from "./diff";
import {
  DIFF, decorate, describe, diff, diffTrees, fillRef, joinValues, listRefs, log, mailOf, modes, nameFits, owners, patchKey, pickRefs, range, REFS, show, stat, summary, toPattern, trackLabel, tracking, type Ref,
} from "./history";
import {
  ancestors, applyChange, between, branchInUse, conf, createCommit, currentBranch, cutHistory, deepen, getStatus, hardReset, headId, headTree,
  inSparse, isAncestor, isIgnored, logRef, matchPath, me, mergeBase, mergeTrees, moveHead, mustResolve, newestFirst,
  plural, refsAt, relativePath, resolve, selectPaths, short, storeCommit, subject, switchTree, treeOf, visibleTips,
} from "./repo";
import { isLink } from "./sha1";
import { type Commit, type Editor, type Hosted, type Operation, type PatchPrompt, type Pick, type Repo, type StashEntry, type Tree } from "./types";

export { counted, fail, needHead, Out, parse, parts, type Args, type Command, type Spec } from "./base";

function trackingLines(r: Repo, branch: string): string[] {
  const up = r.upstream[branch];
  const track = tracking(r, branch);
  if (!track) return [];
  if (track === "gone") return [`Your branch is based on '${up}', but the upstream is gone.`];
  const { ahead, behind } = track;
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
  const list = fileChanges(before, c.tree);
  if (c.parents.length > 1 || !list.length) return;
  const counts = list.map((x) => countChanges(before[x.from ?? x.path], c.tree[x.path]));
  out.say(summary(list.length, counts.reduce((n, x) => n + x.added, 0), counts.reduce((n, x) => n + x.removed, 0)));
  modes(out, list);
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

function findRenames(before: Tree, after: Tree) {
  const from = Object.fromEntries(fileChanges(before, after).flatMap((c) => (c.from ? [[c.path, c.from]] : [])));
  return { from, gone: new Set(Object.values(from)) };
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
  if (!r.op || r.op.type === "merge") return;
  let op: Sequence = r.op;
  while (op.todo.length) {
    const { action, id, text = "" } = op.todo.shift()!;
    if (action === "drop") continue;
    if (action === "exec") {
      out.say(`Executing: ${text}`);
      const ok = commandRunner(r, text, out);
      const now = r.op as Operation | null;
      if (!now || now.type === "merge") return;
      op = now;
      op.stopped = undefined;
      if (r.editor) return;
      if (ok) continue;
      out.ok = false;
      return out.say(`warning: execution failed: ${text}\nYou can fix the problem, and then run\n\n  git rebase --continue\n`, "err");
    }
    if (action === "break") return out.say(`Stopped at ${short(needHead(r))}...  ${subject(r.commits[needHead(r)])}`);
    if (action === "update-ref") {
      (op.refs ??= {})[text.replace("refs/heads/", "")] = needHead(r);
      continue;
    }
    const pick = r.commits[id];
    op.action = action;
    // An untouched commit keeps its hash.
    if (op.type === "rebase" && !op.force && !isMeld({ action, id }) && pick.parents.length === 1 && pick.parents[0] === headId(r)) {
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
      res = applyChange(r, base, theirs, { ours: "HEAD", theirs: label, favor: op.favor, base: `parent of ${name}` }, op.noCommit);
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
    if (!changedPaths(headTree(r), r.index).length && !isMeld({ action, id }) && !op.empty) {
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
    const moved = Object.entries(op.refs ?? {}).filter(([b, id]) => r.branches[b] !== id);
    if (moved.length) out.say(`Updated the following refs with --update-refs:\n${moved.map(([b]) => `\trefs/heads/${b}`).join("\n")}`);
    for (const [b, id] of moved) r.branches[b] = id;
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
  const id = createCommit(r, old.parents, message, r.index, old);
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
  const id = createCommit(r, [needHead(r)], op.signoff ? signed(r, text) : text, r.index, op.type === "revert" ? undefined : pick);
  moveHead(r, id, `${op.type === "rebase" ? "rebase (pick)" : op.type}: ${text.split("\n")[0]}`);
  if (op.type !== "rebase") commitSummary(r, out, id);
  return pauseAfter(r, out, op, pick);
}

const signed = (r: Repo, text: string) => {
  const line = `Signed-off-by: ${me(r).author} <${mailOf(me(r))}>`;
  return text.includes(line) ? text : `${text}${/\n\n[^\n]*-by: [^\n]*$/.test(text) ? "\n" : "\n\n"}${line}`;
};

function sequencerFlags(r: Repo, out: Out, args: Args, type: Sequence["type"]): boolean {
  if (!args.has("--continue", "--abort", "--skip", "--quit")) return false;
  const op = r.op;
  if (!op && args.has("--quit") && type !== "rebase") return true;
  if (!op || op.type !== type)
    return fail(type === "rebase" ? "fatal: no rebase in progress" : `error: no ${type} in progress\nfatal: ${type} failed`);
  if (args.has("--quit")) {
    r.op = null;
    return true;
  }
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
    } else if (type === "rebase" && !empty) fail("error: you have staged changes in your working tree.\nhint: commit them first with 'git commit', then run 'git rebase --continue'.");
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
  if (resume.type === "edit-todo") return void ((r.op as Sequence).todo = readTodo(r, text));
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
  p: "pick", r: "reword", e: "edit", s: "squash", f: "fixup", d: "drop", x: "exec", b: "break", u: "update-ref",
};

const TODO_HELP = `
# Commands:
# p, pick <commit> = use commit
# r, reword <commit> = use commit, but edit the commit message
# e, edit <commit> = use commit, but stop for amending
# s, squash <commit> = use commit, but meld into previous commit
# f, fixup <commit> = like "squash" but keep only the previous message
# x, exec <command> = run command (the rest of the line) using shell
# b, break = stop here (continue rebase later with 'git rebase --continue')
# d, drop <commit> = remove commit
#
# These lines can be re-ordered; they are executed from top to bottom.
# If you remove a line here THAT COMMIT WILL BE LOST.
# However, if you remove everything, the rebase will be aborted.
`;

const todoLines = (r: Repo, todo: Pick[]) =>
  todo.map((t) => (t.id ? `${t.action} ${short(t.id)} # ${subject(r.commits[t.id])}` : `${t.action} ${t.text ?? ""}`.trim())).join("\n");

function readTodo(r: Repo, text: string): Pick[] {
  return stripComments(text).split("\n").filter((l) => l.trim() && l.trim() !== "noop").map((line): Pick => {
    const [word, rev] = line.trim().split(/\s+/);
    const action = ACTIONS[word] ?? Object.values(ACTIONS).find((a) => a === word);
    if (!action) return fail(`error: invalid command '${word}'\nerror: invalid line: ${line}\nThe rebase was not started. Run it again to retry.`);
    if (action === "exec" || action === "break" || action === "update-ref") return { action, id: "", text: line.trim().slice(word.length).trim() };
    const id = rev && resolve(r, rev);
    if (!id) return fail(`error: could not parse '${rev ?? ""}'\nerror: invalid line: ${line}\nThe rebase was not started. Run it again to retry.`);
    return { action, id };
  });
}

function startInteractive(r: Repo, out: Out, at: { upstream: string | null; onto: string | null; opts?: RebaseOptions }, text: string) {
  const todo = readTodo(r, text);
  if (!todo.length) fail("error: nothing to do");
  if (isMeld(todo.find((t) => t.action !== "drop"))) fail("error: cannot 'squash' or 'fixup' without a previous commit");
  startRebase(r, out, at.onto, todo, at.opts);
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

function startRebase(r: Repo, out: Out, onto: string | null, todo: Pick[], opts: RebaseOptions = {}) {
  const orig = needHead(r);
  const branch = currentBranch(r);
  // With --root there is nothing below the first commit, so begin on that commit itself.
  const first = onto ?? todo.find((t) => t.action !== "drop" && t.id)!.id;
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
  r.op = { type: "rebase", orig, todo, current: null, branch, favor: opts.favor, force: opts.force };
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

type CommandRunner = (r: Repo, command: string, out: Out) => boolean;
let commandRunner: CommandRunner = () => true;
export const setCommandRunner = (runner: CommandRunner) => void (commandRunner = runner);
export const runCommand: CommandRunner = (r, command, out) => commandRunner(r, command, out);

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

/** Write the conflict markers again, for git checkout -m and --conflict. */
function rebuildConflict(r: Repo, specs: string[], style = conf(r, "merge.conflictstyle")) {
  const paths = selectPaths(specs, Object.keys(r.conflicts));
  for (const p of paths) {
    const { base, ours, theirs } = r.conflicts[p];
    if (ours === undefined || theirs === undefined) continue;
    r.work[p] = mergeText(base, ours, theirs, { ours: "ours", theirs: "theirs", base: "base", style }).text;
  }
  return paths.length;
}

/* ---------- stashes ---------- */

function setEntry(tree: Tree, path: string, text: string | undefined) {
  if (text === undefined) delete tree[path];
  else tree[path] = text;
}

/** A stash is a commit too, which is why a dropped one can still be found. */
function makeStash(r: Repo, message: string, work: Tree, label?: string): StashEntry {
  const head = needHead(r);
  const where = currentBranch(r) ?? "(no branch)";
  const text = label ?? (message ? `On ${where}: ${message}` : `WIP on ${where}: ${short(head)} ${subject(r.commits[head])}`);
  // The clock stands still, so a stash does not change the hashes of later commits.
  return { id: storeCommit(r, { parents: [head], message: text, tree: work, time: r.clock, ...me(r) }), message: text, base: head, index: { ...r.index }, work: { ...work }, untracked: {} };
}

const stashFrom = (_r: Repo, c: Commit, message: string): StashEntry => ({ id: c.id, message, base: c.parents[0] ?? fail(`fatal: '${c.id}' is not a stash-like commit`), index: { ...c.tree }, work: { ...c.tree }, untracked: {} });

/** --autostash: put edits aside before the work starts. */
export function tuck(r: Repo, out: Out) {
  const st = getStatus(r);
  if ((!st.staged.length && !st.unstaged.length) || st.conflicts.length || r.op || !headId(r)) return;
  const work: Tree = {};
  for (const p of Object.keys(r.index)) if (r.work[p] !== undefined) work[p] = r.work[p];
  r.autostash = makeStash(r, "", work, "autostash");
  hardReset(r, headTree(r));
  out.say(`Created autostash: ${short(r.autostash.id)}`);
}

/** Bring the edits back once nothing is in progress. */
export function untuck(r: Repo, out: Out) {
  if (!r.autostash || r.op || r.editor) return;
  const entry = r.autostash;
  r.autostash = null;
  const quiet = new Out();
  stashApply(r, quiet, entry, false);
  if (quiet.ok) return out.say("Applied autostash.");
  r.stash.unshift(entry);
  out.say('Applying autostash resulted in conflicts.\nYour changes are safe in the stash.\nYou can run "git stash pop" or "git stash drop" at any time.');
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

function fetchRemote(r: Repo, out: Out, name: string, prune: boolean, pruneTags = false, tags = true) {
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
  const here = r.upstream[currentBranch(r) ?? ""];
  r.fetchHead = (here?.startsWith(name + "/") ? host.branches[here.slice(name.length + 1)] : undefined) ?? Object.values(host.branches)[0] ?? r.fetchHead;
  for (const [t, id] of Object.entries(tags ? host.tags : {}))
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
  if (pruneTags)
    for (const t of Object.keys(r.tags))
      if (!host.tags[t]) {
        delete r.tags[t];
        news.push(` - [deleted]         (none) -> ${t}`);
      }
  if (news.length) {
    out.say(`From ${url}`);
    news.forEach((n) => out.say(n));
  }
}

/** git fetch origin main, and git fetch origin pull/123/head:pr-123. */
function fetchSpecs(r: Repo, out: Out, name: string, specs: string[], force: boolean) {
  const bundle = r.remotes[name] ? null : readBundle(r, name);
  const { url, host } = bundle ? { url: name, host: bundle } : server(r, name);
  out.say(`From ${url}`);
  for (const raw of specs) {
    const [src, dst] = raw.replace(/^\+/, "").split(":");
    if (/^refs\/notes\//.test(src)) {
      if (!host.notes) fail(`fatal: couldn't find remote ref ${src}`);
      Object.assign(r.notes, host.notes);
      out.say(" * [new ref]         refs/notes/commits -> refs/notes/commits");
      continue;
    }
    const plain = src.replace(/^refs\/heads\//, "");
    const id = src === "HEAD" ? (host.branches.main ?? Object.values(host.branches)[0]) : (host.branches[plain] ?? host.tags[src.replace(/^refs\/tags\//, "")] ?? host.refs?.[src.replace(/^refs\//, "")]);
    if (!id) return fail(`fatal: couldn't find remote ref ${src}`);
    r.fetchHead = id;
    const kind = host.branches[plain] ? "branch" : "ref";
    if (!dst) out.say(` * ${kind.padEnd(17)} ${plain.padEnd(10)} -> FETCH_HEAD`);
    else {
      const to = checkBranchName(r, dst.replace(/^refs\/heads\//, ""));
      if (to === currentBranch(r) || branchInUse(r, to)) fail(`fatal: refusing to fetch into branch 'refs/heads/${to}' checked out at '~/${r.dir}'`);
      const old = r.branches[to];
      if (old && old !== id && !isAncestor(r, old, id) && !force && !raw.startsWith("+")) fail(` ! [rejected]        ${src} -> ${to}  (non-fast-forward)`);
      if (!old) out.say(` * [new ${kind}]${" ".repeat(11 - kind.length)} ${src} -> ${to}`);
      else if (old !== id) out.say(`   ${short(old)}..${short(id)}  ${src} -> ${to}`);
      r.branches[to] = id;
    }
    if (r.remotes[name] && host.branches[plain]) r.remoteRefs[`${name}/${plain}`] = id;
  }
}

const BUNDLE = "# v2 git bundle";

export function writeBundle(refs: Ref[]): string {
  return `${BUNDLE}\n${refs.map((x) => `${x.id} ${x.full}`).join("\n")}\n\nPACK (the commits, compressed)\n`;
}

/** A bundle file, read as if it were a server. Null when the name is no file. */
export function readBundle(r: Repo, path: string): Hosted | null {
  const text = r.work[path];
  if (text === undefined) return null;
  if (!text.startsWith(BUNDLE)) return fail(`error: '${path}' does not look like a v2 or v3 bundle file`);
  const host: Hosted = { branches: {}, tags: {} };
  for (const [, id, kind, name] of text.matchAll(/^([0-9a-f]{40}) refs\/(heads|tags)\/(.+)$/gm)) host[kind === "heads" ? "branches" : "tags"][name] = id;
  return host;
}

function favorOf(value: string | undefined): "ours" | "theirs" | undefined {
  if (value === undefined || value === "ours" || value === "theirs") return value;
  return fail(`fatal: unknown strategy option: -X${value}`);
}

export function mergeInto(
  r: Repo, out: Out, theirs: string,
  opts: { label: string; message: string; noFf?: boolean; ffOnly?: boolean; squash?: boolean; noCommit?: boolean; favor?: "ours" | "theirs"; keepOurs?: boolean; unrelated?: boolean; log: string },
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
  if (canFf && !opts.noFf && !opts.keepOurs) {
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
  if (!base && !opts.unrelated) fail("fatal: refusing to merge unrelated histories");
  const theirTree = opts.keepOurs ? treeOf(r, base) : treeOf(r, theirs);
  const res = applyChange(r, treeOf(r, base), theirTree, { ours: "HEAD", theirs: opts.label, favor: opts.favor, base: base ? short(base) : "empty tree" });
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
  const how = `Merge made by the '${opts.keepOurs ? "ours" : "ort"}' strategy.`;
  moveHead(r, id, `${opts.log}: ${how}`);
  out.say(how);
  stat(out, treeOf(r, ours), treeOf(r, id));
}

/** Join several branches with one commit. It only works when nothing clashes. */
function octopus(r: Repo, out: Out, tips: string[], message: string) {
  guardOperation(r, "merge");
  const ours = needHead(r);
  const fresh = tips.filter((t, i) => !isAncestor(r, t, ours) && !tips.some((o, j) => (j < i ? isAncestor(r, t, o) : j > i && o !== t && isAncestor(r, t, o))));
  if (!fresh.length) return out.say("Already up to date.");
  // A branch that is only behind the others is not worth naming as a parent.
  const forward = fresh.some((t) => isAncestor(r, ours, t));
  let tree = treeOf(r, ours);
  for (const [i, t] of fresh.entries()) {
    const base = [ours, ...fresh.slice(0, i)].map((o) => mergeBase(r, o, t)).filter((x) => x !== undefined).sort((a, b) => r.commits[b].time - r.commits[a].time)[0];
    if (!base) return fail("fatal: refusing to merge unrelated histories");
    const res = mergeTrees(treeOf(r, base), tree, treeOf(r, t), { ours: "HEAD", theirs: short(t) });
    if (Object.keys(res.conflicts).length) fail(`${res.notes.join("\n")}\nAutomated merge did not work.\nShould not be doing an octopus.\nMerge with strategy octopus failed.`);
    const name = Object.keys(r.branches).find((b) => r.branches[b] === t) ?? short(t);
    out.say(i || !forward ? `Trying simple merge with ${name}` : `Fast-forwarding to: ${name}`);
    tree = res.tree;
  }
  if (changedPaths(headTree(r), r.index).length) fail("error: Your index contains uncommitted changes.\nPlease commit or stash them before you continue.");
  switchTree(r, headTree(r), tree, "merge");
  r.origHead = ours;
  moveHead(r, createCommit(r, [...(forward ? [] : [ours]), ...fresh], message, r.index), "merge: Merge made by the 'octopus' strategy.");
  out.say("Merge made by the 'octopus' strategy.");
  stat(out, treeOf(r, ours), headTree(r));
}

export interface RebaseOptions {
  interactive?: boolean;
  autosquash?: boolean;
  exec?: string[];
  updateRefs?: boolean;
  favor?: "ours" | "theirs";
  force?: boolean;
}

const linearFrom = (r: Repo, tip: string, base: string | null) => between(r, base ?? undefined, tip).every((c) => c.parents.length < 2);

export function rebaseOnto(
  r: Repo, out: Out, upstream: string | null, onto: string | null,
  opts: RebaseOptions = {},
) {
  guardOperation(r, "rebase");
  const st = getStatus(r);
  if (st.unstaged.length) fail("error: cannot rebase: You have unstaged changes.\nerror: Please commit or stash them.");
  if (st.staged.length) fail("error: cannot rebase: Your index contains uncommitted changes.\nerror: Please commit or stash them.");
  const orig = needHead(r);
  const branch = currentBranch(r);
  const mine = between(r, upstream ?? undefined, orig);
  // Commits the other side already has under another hash are left out.
  const there = new Set((upstream ? between(r, orig, upstream) : []).filter((c) => c.parents.length < 2).map((c) => patchKey(r, c)));
  const picks = mine.filter((c) => c.parents.length < 2 && !(there.size && patchKey(r, c) && there.has(patchKey(r, c)))).reverse();
  const linear = picks.length === mine.length && linearFrom(r, orig, upstream);
  let todo = picks.map((c): Pick => ({ action: "pick", id: c.id }));
  if (opts.autosquash) todo = autosquash(r, todo);
  if (opts.updateRefs)
    todo = todo.flatMap((t) => [t, ...Object.keys(r.branches).filter((b) => b !== branch && r.branches[b] === t.id).map((b): Pick => ({ action: "update-ref", id: "", text: `refs/heads/${b}` }))]);
  if (opts.exec?.length)
    todo = todo.flatMap((t, i) => (t.id && !isMeld(todo[i + 1]) ? [t, ...opts.exec!.map((text): Pick => ({ action: "exec", id: "", text }))] : [t]));
  if (opts.interactive) {
    const range = `${upstream ? `${short(upstream)}..` : ""}${short(orig)}${onto ? ` onto ${short(onto)}` : ""}`;
    const text = `${todoLines(r, todo) || "noop"}\n\n# Rebase ${range} (${plural(todo.length, "command")})\n#${TODO_HELP}`;
    return openEditor(r, out, "rebase-merge/git-rebase-todo", text, { type: "todo", upstream, onto, opts });
  }
  const tidy = !opts.force && !todo.some((t) => t.action !== "pick");
  if (onto && upstream && isAncestor(r, onto, orig) && linear && tidy && mergeBase(r, upstream, orig) === onto)
    return out.say(branch ? `Current branch ${branch} is up to date.` : "HEAD is up to date.");
  startRebase(r, out, onto, todo, opts);
}

/* ---------- choosing hunks: git add -p and its relatives ---------- */

type PatchMode = PatchPrompt["mode"];
const PATCH: Record<PatchMode, [string, string]> = {
  stage: ["Stage this hunk", "stage"],
  unstage: ["Unstage this hunk", "unstage"],
  discard: ["Discard this hunk from worktree", "discard"],
  stash: ["Stash this hunk", "stash"],
};

/** The two versions being compared: staged edits, or edits in the files. */
const patchPair = (r: Repo, mode: PatchMode): [Tree, Tree] => (mode === "unstage" ? [headTree(r), r.index] : mode === "stash" ? [headTree(r), r.work] : [r.index, r.work]);
function patchEdits(r: Repo, { mode, files: [path] }: PatchPrompt) {
  const [a, b] = patchPair(r, mode);
  return edits(toLines(a[path]), toLines(b[path]));
}

function startPatch(r: Repo, out: Out, specs: string[], mode: PatchMode = "stage", message = "") {
  const [a, b] = patchPair(r, mode);
  const files = changedPaths(a, b).filter((p) => a[p] !== undefined && b[p] !== undefined && !(p in r.conflicts) && (!specs.length || specs.some((s) => matchPath(s, p))));
  if (!files.length) return out.say(mode === "stash" ? "No local changes to save" : "No changes.");
  r.prompt = { mode, message, taken: {}, files, hunks: [], total: 0, accepted: [] };
  openPatchFile(r, out);
}

function openPatchFile(r: Repo, out: Out) {
  const p = r.prompt!;
  const path = p.files[0];
  if (!path) return endPatch(r, out);
  p.hunks = hunkBlocks(changeBlocks(patchEdits(r, p)));
  p.total = p.hunks.length;
  p.accepted = [];
  const [a, b] = patchPair(r, p.mode);
  out.add(diffFile(path, a[path], b[path]).slice(0, 3));
  showPatchHunk(r, out);
}

function endPatch(r: Repo, out: Out) {
  const { mode, message, taken } = r.prompt!;
  r.prompt = null;
  if (mode !== "stash") return;
  if (!Object.keys(taken).length) return out.say("No changes selected");
  const entry = makeStash(r, message, { ...headTree(r), ...taken });
  r.stash.unshift(entry);
  out.say(`Saved working directory and index state ${entry.message}`);
}

function showPatchHunk(r: Repo, out: Out) {
  const p = r.prompt!;
  const list = patchEdits(r, p);
  const blocks = changeBlocks(list);
  const hunk = p.hunks[0];
  out.add(showHunk(list, blocks[hunk[0]][0], blocks[hunk[hunk.length - 1]][1]));
}

export function patchQuestion(p: PatchPrompt): string {
  const split = p.hunks[0].length > 1 ? ",s" : "";
  return `(${p.total - p.hunks.length + 1}/${p.total}) ${PATCH[p.mode][0]} [y,n,q,a,d${split},?]?`;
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
    const verb = PATCH[p.mode][1];
    out.say(`y - ${verb} this hunk\nn - do not ${verb} this hunk\nq - quit; do not ${verb} this hunk or any of the remaining ones\na - ${verb} this hunk and all later hunks in the file\nd - do not ${verb} this hunk or any of the later hunks in the file\ns - split the current hunk into smaller hunks\n? - print help`, "dim");
    return showPatchHunk(r, out);
  }
  if (key === "y") p.accepted.push(...p.hunks[0]);
  if (key === "a") p.accepted.push(...p.hunks.flat());
  p.hunks = key === "y" || key === "n" ? p.hunks.slice(1) : [];
  if (p.hunks.length) return showPatchHunk(r, out);
  const list = patchEdits(r, p);
  const blocks = changeBlocks(list);
  const taken = (i: number) => p.accepted.some((b) => i >= blocks[b][0] && i <= blocks[b][1]);
  /** The old version with the chosen hunks, or the new version without them. */
  const pick = (chosen: boolean) => fromLines(list.filter((e, i) => e.op === " " || (e.op === "+") === (taken(i) === chosen)).map((e) => e.text));
  if (p.accepted.length) {
    if (p.mode === "stage") r.index[path] = pick(true);
    if (p.mode === "stash") p.taken[path] = pick(true);
    if (p.mode === "unstage") r.index[path] = pick(false);
    if (p.mode === "discard" || p.mode === "stash") r.work[path] = pick(false);
  }
  p.files = key === "q" ? [] : p.files.slice(1);
  openPatchFile(r, out);
}

/* ---------- the commands ---------- */

const checkoutFlags: Spec = {
  flags: ["--detach", "-f", "--force", "--ours", "--theirs", "--track", "-t", "--no-track", "-m", "--merge", "--guess", "--no-guess", "--ignore-other-worktrees"],
  values: ["-b", "-B", "-c", "-C", "--create"],
};

const PICKS: Spec = {
  flags: ["--continue", "--abort", "--skip", "--quit", "-n", "--no-commit", "-x", "-e", "--edit", "--no-edit", "--ff", "--signoff", "--allow-empty", "--keep-redundant-commits"],
  values: ["-m", "--mainline", "-X", "--strategy-option"],
};

/** switch -m: when edits are in the way, put them aside and merge them in afterwards. */
function carry(r: Repo, command: "switch" | "checkout", argv: string[]) {
  try {
    COMMANDS[command].run(structuredClone(r), argv.filter((a) => a !== "-m" && a !== "--merge"), new Out());
  } catch {
    tuck(r, new Out());
  }
}

function stashApply(r: Repo, out: Out, from: number | StashEntry, drop: boolean, named = false) {
  const n = typeof from === "number" ? from : -1;
  const entry = typeof from === "number" ? (r.stash[n] ?? fail(n === 0 ? "No stash entries found." : `error: stash@{${n}} is not a valid reference`)) : from;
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
    out.say(`Dropped ${named ? "" : "refs/"}stash@{${n}} (${entry.id})`);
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
  let best: Commit;
  let score = -1;
  const open = suspects.filter((c) => c.id !== b.bad && !b.skip?.includes(c.id));
  if (!open.length) {
    out.ok = false;
    return out.say(`There are only 'skip'ped commits left to test.\nThe first bad commit could be any of:\n${suspects.map((c) => c.id).join("\n")}\nWe cannot bisect more!`);
  }
  best = open[0];
  for (const c of [...open].reverse()) {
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
      const args = parse("init", argv, { flags: ["--bare"], values: ["-b", "--initial-branch"] });
      if (r.initialized) return out.say(`Reinitialized existing Git repository in ~/${r.dir}/.git/`);
      r.initialized = true;
      r.head = { kind: "branch", name: checkBranchName(r, args.get("-b", "--initial-branch") ?? "main") };
      out.say(`Initialized empty Git repository in ~/${r.dir}/.git/`);
    },
  },

  clone: {
    usage: "git clone [--depth <n>] [-b <branch>] <url> [<folder>]",
    summary: "Copy a remote repository to your machine",
    anywhere: true,
    run(r, argv, out) {
      const args = parse("clone", counted(argv), {
        flags: ["--single-branch", "--no-single-branch", "--sparse", "--no-tags", "--bare", "--mirror", "-n", "--no-checkout", "-l", "--local"],
        values: ["--depth", "-b", "--branch", "-o", "--origin", "--filter", "-j", "--jobs", "-c", "--config"],
      });
      const { rest } = args;
      const url = rest[0] ?? fail("fatal: You must specify a repository to clone.");
      if (args.has("--bare", "--mirror")) fail("fatal: a bare repository has no files to work on, so this terminal cannot show one. Leave out --bare.");
      if (r.initialized) fail("fatal: this folder is already a git repository, so there is nowhere to clone into.");
      const host = r.hosted[url] ?? fail(`remote: Repository not found.\nfatal: repository '${url}' not found`);
      const dir = rest[1] === "." ? r.dir : rest[1] ? rest[1] : url.replace(/\/$/, "").split("/").pop()!.replace(/\.(git|bundle)$/, "");
      const depth = args.get("--depth");
      if (depth !== undefined && !(Number(depth) > 0)) fail(`fatal: depth ${depth} is not a positive number`);
      const origin = args.get("-o", "--origin") ?? "origin";
      const wanted = args.get("-b", "--branch");
      const main = wanted ?? (host.branches.main ? "main" : Object.keys(host.branches)[0]);
      if (wanted && !host.branches[wanted] && !host.tags[wanted]) fail(`warning: Could not find remote branch ${wanted} to clone.\nfatal: Remote branch ${wanted} not found in upstream ${origin}`);
      out.say(`Cloning into '${dir}'...`);
      Object.assign(r, { dir, mainDir: dir, cwd: "", initialized: true, work: {}, index: {}, dirs: [] });
      r.remotes[origin] = url;
      const single = args.has("--single-branch") || (depth !== undefined && !args.has("--no-single-branch"));
      for (const [b, id] of Object.entries(host.branches)) if (!single || b === main) r.remoteRefs[`${origin}/${b}`] = id;
      if (!args.has("--no-tags")) {
        const have = ancestors(r, ...Object.values(r.remoteRefs));
        for (const [t, id] of Object.entries(host.tags)) if (!single || t === main || (have.has(id) && depth === undefined)) r.tags[t] = id;
      }
      r.head = { kind: "branch", name: main ?? "main" };
      if (!main) return out.say("warning: You appear to have cloned an empty repository.");
      const filter = args.get("--filter");
      if (filter !== undefined) {
        if (!/^(blob:none|tree:0|blob:limit=\w+)$/.test(filter)) fail(`fatal: invalid filter-spec '${filter}'`);
        Object.assign(r.config, { [`remote.${origin}.promisor`]: "true", [`remote.${origin}.partialclonefilter`]: filter });
      }
      const tip = host.branches[main] ?? host.tags[main];
      if (depth !== undefined) cutHistory(r, [tip, ...Object.values(r.remoteRefs)], Number(depth));
      if (host.branches[main]) {
        r.upstream[main] = `${origin}/${main}`;
        moveHead(r, tip, `clone: from ${url}`);
      } else {
        r.head = { kind: "detached", id: tip };
        logRef(r, tip, `clone: from ${url}`);
        out.say(`Note: switching to '${main}'. You are in 'detached HEAD' state.`);
      }
      r.index = { ...headTree(r) };
      r.work = args.has("-n", "--no-checkout") ? {} : { ...headTree(r) };
      if (args.has("--sparse")) r.sparse = [];
      const count = ancestors(r, headId(r)).size * 3;
      out.say(`Receiving objects: 100% (${count}/${count}), done.`);
      if (filter !== undefined) out.say("(practice terminal: old file contents would now be fetched only when you open them)", "dim");
      out.say(`(practice terminal: moved you into ${dir}/ for you)`, "dim");
    },
  },

  config: {
    usage: 'git config [--global] <key> ["<value>"]',
    summary: "Read or change settings such as user.name",
    anywhere: true,
    run(r, argv, out) {
      const args = parse("config", argv, {
        flags: ["--global", "--local", "--system", "--worktree", "--list", "-l", "--get", "--get-all", "--get-regexp", "--unset", "--unset-all", "--add", "--replace-all", "--name-only", "--bool", "--int", "--show-origin", "--show-scope", "--remove-section"],
        values: ["--default", "--type"],
      });
      const sub = ["set", "get", "unset", "list"].includes(args.rest[0]) ? args.rest[0] : "";
      const [key, value] = sub ? args.rest.slice(1) : args.rest;
      const where = args.has("--show-origin") ? "file:.git/config\t" : args.has("--show-scope") ? "local\t" : "";
      const say = (k: string, join: string) => out.say(`${where}${args.has("--name-only") ? k : `${k}${join}${r.config[k]}`}`);
      if (args.has("--list", "-l") || sub === "list") return Object.keys(r.config).forEach((k) => say(k, "="));
      if (!key) fail(`usage: ${COMMANDS.config.usage}`);
      if (args.has("--get-regexp")) {
        const hits = Object.keys(r.config).filter((k) => toPattern(key, {}).test(k));
        hits.forEach((k) => say(k, " "));
        out.ok = hits.length > 0;
        return;
      }
      if (args.has("--remove-section")) {
        const hits = Object.keys(r.config).filter((k) => k.startsWith(key + "."));
        if (!hits.length) fail(`fatal: no such section: ${key}`);
        return hits.forEach((k) => delete r.config[k]);
      }
      if (!key.includes(".")) fail(`error: key does not contain a section: ${key}`);
      // Section and setting names ignore upper and lower case.
      const same = Object.keys(r.config).find((k) => k.toLowerCase() === key.toLowerCase()) ?? key;
      if (args.has("--unset", "--unset-all") || sub === "unset") {
        if (r.config[same] === undefined) out.ok = false;
        delete r.config[same];
      } else if (value !== undefined) r.config[same] = value;
      else if (r.config[same] !== undefined) out.say(where + r.config[same]);
      else if (args.get("--default") !== undefined) out.say(args.get("--default")!);
      else out.ok = false;
    },
  },

  status: {
    usage: "git status [-s]",
    summary: "Show what is staged, changed and untracked",
    run(r, argv, out) {
      const args = parse("status", argv, { flags: ["-s", "--short", "-b", "--branch", "--long", "--show-stash", "-v", "--verbose", "--ahead-behind", "--no-renames", "-uno", "-unormal", "-uall"], optional: ["--porcelain", "-u", "--untracked-files", "--ignored"] });
      const kind = args.get("--untracked-files") ?? (args.has("-uno") ? "no" : args.has("-uall", "-u") ? "all" : "normal");
      const st = getStatus(r);
      const rel = (p: string) => relativePath(r.cwd, p) || "./";
      const untracked = new Set<string>();
      const others = args.has("--ignored") ? Object.keys(r.work).filter((p) => !(p in r.index) && isIgnored(r, p)).sort() : [];
      for (const p of kind === "no" ? [] : st.untracked) {
        // Collapse a folder that holds nothing tracked, as git does.
        const parts = p.split("/");
        let shown = p;
        for (let i = 1; i < parts.length && kind !== "all"; i++) {
          const dir = parts.slice(0, i).join("/") + "/";
          if (!Object.keys(r.index).some((k) => k.startsWith(dir))) {
            shown = dir;
            break;
          }
        }
        untracked.add(shown);
      }
      if (args.has("-s", "--short", "--porcelain")) {
        const rows: Record<string, string> = {};
        const code = (k: string) => (k === "new file" ? "A" : k[0].toUpperCase());
        const moved = findRenames(headTree(r), r.index);
        for (const c of st.staged) if (!moved.gone.has(c.path)) rows[c.path] = moved.from[c.path] ? "R " : code(c.kind) + " ";
        for (const c of st.unstaged) rows[c.path] = (rows[c.path]?.[0] ?? " ") + code(c.kind);
        for (const p of st.conflicts) {
          const { ours, theirs, base } = r.conflicts[p];
          rows[p] = ours === undefined ? "DU" : theirs === undefined ? "UD" : base === undefined ? "AA" : "UU";
        }
        if (args.has("-b", "--branch")) {
          const b = currentBranch(r);
          const track = b && trackLabel(r, b);
          out.say(`## ${b ? `${headId(r) ? "" : "No commits yet on "}${b}${r.upstream[b] ? `...${r.upstream[b]}${track ? ` [${track}]` : ""}` : ""}` : "HEAD (no branch)"}`);
        }
        Object.keys(rows).sort().forEach((p) => out.say(`${rows[p]} ${moved.from[p] ? `${rel(moved.from[p])} -> ` : ""}${rel(p)}`));
        untracked.forEach((p) => out.say(`?? ${rel(p)}`));
        return others.forEach((p) => out.say(`!! ${rel(p)}`));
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
      if (r.sparse) {
        const all = Object.keys(r.index);
        out.say(`You are in a sparse checkout with ${100 - Math.floor((100 * all.filter((p) => !inSparse(r, p)).length) / (all.length || 1))}% of tracked files present.\n`);
      }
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
        const moved = findRenames(headTree(r), r.index);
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
      if (others.length) out.say(`Ignored files:\n  (use "git add -f <file>..." to include in what will be committed)\n${others.map((p) => `        ${rel(p)}`).join("\n")}\n`);
      if (args.has("--show-stash") && r.stash.length) out.say(`Your stash currently has ${r.stash.length} ${r.stash.length === 1 ? "entry" : "entries"}`);
      if (args.has("-v", "--verbose")) diffTrees(out, headTree(r), r.index);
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
      const args = parse("add", argv, { flags: ["-A", "--all", "-u", "--update", "-f", "--force", "-v", "--verbose", "-p", "--patch", "-N", "--intent-to-add", "-n", "--dry-run", "--renormalize", "--ignore-errors", "-i", "--interactive"] });
      if (args.has("-i", "--interactive")) fail("error: this terminal does not have the add -i menu. git add -p asks about each change instead.");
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
          if (args.has("-n", "--dry-run", "-v", "--verbose") && (r.work[p] !== r.index[p] || p in r.conflicts)) out.say(`${r.work[p] === undefined ? "remove" : "add"} '${p}'`);
          if (args.has("-n", "--dry-run")) continue;
          delete r.conflicts[p];
          setEntry(r.index, p, r.work[p]);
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
        flags: ["-a", "--all", "--amend", "--no-edit", "--allow-empty", "--allow-empty-message", "-v", "--verbose", "--no-verify", "-n", "--reset-author", "-s", "--signoff", "--dry-run", "-o", "--only", "-i", "--include", "--no-gpg-sign", "--no-post-rewrite"],
        values: ["-m", "--message", "-F", "--file", "-C", "--reuse-message", "--fixup", "--squash", "--author", "--trailer"],
        optional: ["-S", "--gpg-sign"],
      });
      if (args.has("-S", "--gpg-sign")) fail("error: gpg failed to sign the data. This terminal has no signing key.\nfatal: failed to write commit object");
      const specs = parts(args);
      const before = { index: { ...r.index }, conflicts: { ...r.conflicts } };
      // Naming files commits those alone. Whatever else is staged waits for the next commit.
      const later = specs.length && !args.has("-i", "--include") && !r.op && headId(r) ? { ...r.index } : null;
      if (later) r.index = { ...(args.has("--amend") ? headTree(r) : headTree(r)), ...Object.fromEntries(selectPaths(specs, Object.keys(later)).map((p) => [p, later[p]])) };
      if (args.has("-a", "--all") || specs.length) {
        const known = [...Object.keys(r.index), ...Object.keys(r.conflicts)];
        for (const p of specs.length ? selectPaths(specs, known) : known) {
          delete r.conflicts[p];
          if (r.work[p] === undefined) delete r.index[p];
          else r.index[p] = r.work[p];
        }
      }
      requireNoConflicts(r, "Committing");
      if (args.has("--dry-run")) {
        COMMANDS.status.run(r, [], out);
        return void Object.assign(r, before);
      }
      const reuse = args.get("-C", "--reuse-message");
      const from = reuse ? r.commits[mustResolve(r, reuse)] : null;
      const file = args.get("-F", "--file");
      const given = [...args.all("-m"), ...args.all("--message"), ...(from ? [from.message] : [])];
      if (file) given.push((file === "-" ? (out.stdin ?? []).join("\n") : (r.work[file] ?? fail(`fatal: could not read log file '${file}': No such file or directory`))).trim());
      for (const kind of ["fixup", "squash"]) {
        const rev = args.get(`--${kind}`);
        if (rev) given.unshift(`${kind}! ${subject(r.commits[mustResolve(r, rev.replace(/^(amend|reword):/, ""))])}`);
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
      let message = given.length ? given.join("\n\n") : preset;
      if (message && args.all("--trailer").length) message += `\n\n${args.all("--trailer").map((t) => t.replace(/^([^:=]+)[:=]\s*/, "$1: ")).join("\n")}`;
      if (message && args.has("-s", "--signoff")) message = signed(r, message);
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
      const [, name, email] = /^(.*?) *(?:<(.*)>)?$/.exec(args.get("--author") ?? "")!;
      const author = name ? { author: name, email } : from ?? (amend && !args.has("--reset-author") ? r.commits[head!] : undefined);
      const id = createCommit(r, [...parents], message, r.index, author);
      if (later) {
        const done = r.index;
        r.index = { ...later };
        for (const p of selectPaths(specs, [...Object.keys(later), ...Object.keys(headTree(r))])) setEntry(r.index, p, done[p]);
      }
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

  log,
  show,
  diff,

  branch: {
    usage: "git branch [<name> [<start>]]  |  -d <name>  |  -m <new-name>",
    summary: "List, create, rename or delete branches",
    run(r, argv, out) {
      const args = parse("branch", joinValues(argv), {
        flags: [
          "-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f", "--force", "--show-current", "--list", "-l",
          "--unset-upstream", "-t", "--track", "--no-track", "--no-column", "-i", "--ignore-case",
        ],
        values: ["-u", "--set-upstream-to", ...REFS.values],
        optional: REFS.optional,
      });
      const here = currentBranch(r);
      const force = args.has("-f", "--force");
      if (args.has("--show-current")) return here ? out.say(here) : undefined;
      const up = args.get("-u", "--set-upstream-to");
      if (up) {
        const name = args.rest[0] ?? here ?? fail("fatal: HEAD is detached, so there is no branch to track");
        if (!r.remoteRefs[up]) fail(`fatal: the requested upstream branch '${up}' does not exist`);
        r.upstream[name] = up;
        return out.say(`branch '${name}' set up to track '${up}'.`);
      }
      if (args.has("--unset-upstream")) return void delete r.upstream[args.rest[0] ?? here ?? ""];
      if (args.has("-d", "-D", "--delete")) {
        if (!args.rest.length) fail("fatal: branch name required");
        for (const name of args.rest) {
          if (args.has("-r", "--remotes")) {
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
          if (!args.has("-D") && !force && !(target && isAncestor(r, id, target)))
            fail(`error: the branch '${name}' is not fully merged\nhint: If you are sure you want to delete it, run 'git branch -D ${name}'`);
          delete r.branches[name];
          delete r.upstream[name];
          out.say(`Deleted branch ${name} (was ${short(id)}).`);
        }
        return;
      }
      if (args.has("-c", "-C", "--copy")) {
        const [from, to] = args.rest.length > 1 ? args.rest : [here ?? fail("fatal: cannot copy: HEAD is detached"), args.rest[0]];
        if (!r.branches[from]) fail(`fatal: no branch named '${from}'`);
        newBranch(r, out, to, from, args.has("-C") || force);
        if (r.upstream[from]) r.upstream[to] = r.upstream[from];
        return;
      }
      if (args.has("-m", "-M", "--move")) {
        const [from, to] = args.rest.length > 1 ? args.rest : [here ?? fail("fatal: cannot rename: HEAD is detached"), args.rest[0]];
        checkBranchName(r, to);
        if (r.branches[to] && to !== from && !args.has("-M") && !force) fail(`fatal: a branch named '${to}' already exists`);
        if (!r.branches[from] && from !== here) fail(`fatal: no branch named '${from}'`);
        const [id, tracking] = [r.branches[from], r.upstream[from]];
        delete r.branches[from];
        delete r.upstream[from];
        if (id) r.branches[to] = id;
        if (tracking) r.upstream[to] = tracking;
        for (const o of [r, ...Object.values(r.others)]) if (o.head.kind === "branch" && o.head.name === from) o.head = { kind: "branch", name: to };
        return;
      }
      if (args.rest.length && !args.has("--list", "-l", "-a", "--all", "-r", "--remotes", "-v", "-vv", ...REFS.values, ...REFS.optional)) {
        const [name, start] = args.rest;
        if (name === here && force) fail(`fatal: cannot force update the branch '${here}' used by worktree at '~/${r.dir}'`);
        needHead(r);
        newBranch(r, args.has("--no-track") ? new Out() : out, name, start, force);
        if (args.has("--no-track")) delete r.upstream[name];
        else if (args.has("-t", "--track") && start && r.branches[start]) out.say(`branch '${name}' set up to track '${start}'.`);
        return;
      }
      const wanted = { branch: !args.has("-r", "--remotes"), remote: args.has("-a", "--all", "-r", "--remotes"), tag: false };
      const list = pickRefs(r, listRefs(r).filter((x) => wanted[x.kind] && nameFits(args.rest, x.name)), args);
      const format = args.get("--format");
      if (format !== undefined) return list.forEach((x) => out.say(fillRef(r, x, format)));
      const verbose = args.has("-v", "-vv", "--verbose");
      const full = args.has("-vv") || args.all("-v").length > 1;
      const label = (x: Ref) => (x.kind === "remote" && args.has("-a", "--all") ? `remotes/${x.name}` : x.name);
      const detached = r.head.kind === "detached" && wanted.branch && !args.rest.length ? `(HEAD detached at ${short(r.head.id)})` : "";
      const width = Math.max(detached.length, ...list.map((x) => label(x).length), 0);
      const row = (mark: string, name: string, id: string, branch?: string) => {
        const track = branch && trackLabel(r, branch);
        const note = !branch || !r.upstream[branch] ? "" : full ? `[${r.upstream[branch]}${track ? `: ${track}` : ""}] ` : track ? `[${track}] ` : "";
        out.say(`${mark} ${verbose ? `${name.padEnd(width)} ${short(id)} ${note}${subject(r.commits[id])}` : name}`, mark === "*" ? "add" : undefined);
      };
      if (detached && r.head.kind === "detached") row("*", detached, r.head.id);
      for (const x of list) row(x.kind !== "branch" ? " " : x.name === here ? "*" : branchInUse(r, x.name) ? "+" : " ", label(x), x.id, x.kind === "branch" ? x.name : undefined);
    },
  },

  switch: {
    usage: "git switch <branch>  |  git switch -c <new-branch>",
    summary: "Move to another branch",
    run(r, argv, out) {
      const args = parse("switch", argv, { ...checkoutFlags, flags: [...checkoutFlags.flags!, "-d", "--discard-changes"] });
      if (args.has("-m", "--merge")) carry(r, "switch", argv);
      const force = args.has("-f", "--force", "--discard-changes");
      const name = args.get("-c", "-C", "--create");
      if (name) return createAndSwitch(r, out, name, args.rest[0], args.has("-C"), args.has("--no-track"));
      if (args.has("-t", "--track") && r.remoteRefs[args.rest[0]]) return createAndSwitch(r, out, args.rest[0].split("/").slice(1).join("/"), args.rest[0], false);
      const detach = args.has("--detach", "-d");
      if (!args.rest.length && !detach) fail("fatal: missing branch or commit argument");
      switchTo(r, out, args.rest[0] ?? "HEAD", { detach, allowCommit: false, force });
    },
  },

  checkout: {
    usage: "git checkout <branch>  |  -b <new-branch>  |  [<commit>] -- <file>",
    summary: "Move to a branch or commit, or restore files",
    run(r, argv, out) {
      const args = parse("checkout", argv, { ...checkoutFlags, flags: [...checkoutFlags.flags!, "-p", "--patch"], values: [...checkoutFlags.values!, "--conflict"] });
      if (args.has("-p", "--patch")) return startPatch(r, out, parts(args), "discard");
      const name = args.get("-b", "-B");
      if (name) return createAndSwitch(r, out, name, args.rest[0], args.has("-B"), args.has("--no-track"));
      if (args.has("-t", "--track") && r.remoteRefs[args.rest[0]]) return createAndSwitch(r, out, args.rest[0].split("/").slice(1).join("/"), args.rest[0], false);
      const side = args.has("--ours") ? "ours" : args.has("--theirs") ? "theirs" : null;
      const style = args.get("--conflict");
      if (side || style || (args.has("-m", "--merge") && parts(args).some((s) => Object.keys(r.conflicts).some((p) => matchPath(s, p))))) {
        const n = side ? takeSide(r, side, parts(args)) : rebuildConflict(r, parts(args), style);
        return out.say(`${side ? "Updated" : "Recreated"} ${plural(n, side ? "path" : "merge conflict")}${side ? " from the index" : ""}`);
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
      if (args.has("-m", "--merge")) carry(r, "checkout", argv);
      switchTo(r, out, first, { detach: args.has("--detach"), allowCommit: true, force: args.has("-f", "--force") });
    },
  },

  merge: {
    usage: "git merge <branch>  |  git merge --abort",
    summary: "Join another branch into the current one",
    run(r, argv, out) {
      const args = parse("merge", argv, {
        flags: ["--no-ff", "--ff-only", "--ff", "--squash", "--no-squash", "--abort", "--continue", "--quit", "--no-commit", "--commit", "--no-edit", "--edit", "-e", "--autostash", "--no-autostash", "--allow-unrelated-histories", "--no-verify", "--stat", "-n", "--no-stat", "--signoff"],
        values: ["-m", "-X", "--strategy-option", "-s", "--strategy", "-F"],
      });
      if (args.has("--abort", "--continue", "--quit")) {
        const op = r.op;
        if (op?.type !== "merge") return fail("fatal: There is no merge to abort (MERGE_HEAD missing).");
        if (args.has("--continue")) return COMMANDS.commit.run(r, ["--no-edit"], out);
        if (args.has("--abort")) hardReset(r, treeOf(r, op.orig));
        r.op = null;
        return;
      }
      const names = args.rest.length ? args.rest : [r.upstream[currentBranch(r) ?? ""] ?? fail("fatal: No remote for the current branch.")];
      const tips = names.map((n) => resolve(r, n) ?? fail(`merge: ${n} - not something we can merge`));
      const kindOf = (n: string) => (r.branches[n] ? "branch" : r.remoteRefs[n] ? "remote-tracking branch" : r.tags[n] ? "tag" : "commit");
      const here = currentBranch(r);
      const into = here && !["main", "master"].includes(here) ? ` into ${here}` : "";
      const typed = args.get("-m") ?? (args.get("-F") && (r.work[args.get("-F")!] ?? fail(`error: could not read file '${args.get("-F")}'`)).trim());
      const strategy = args.get("-s", "--strategy");
      if (strategy && !["ort", "recursive", "resolve", "ours", "octopus"].includes(strategy)) fail(`Could not find merge strategy '${strategy}'.\nAvailable strategies are: octopus ours recursive resolve subtree.`);
      if (args.has("--autostash") || conf(r, "merge.autostash") === "true") tuck(r, out);
      if (names.length > 1) return octopus(r, out, tips, typed ?? `Merge ${names.every((n) => kindOf(n) === "branch") ? "branches" : "commits"} ${names.slice(0, -1).map((n) => `'${n}'`).join(", ")} and '${names.at(-1)}'${into}`);
      const [name] = names;
      mergeInto(r, out, tips[0], {
        label: name,
        message: typed ?? `Merge ${kindOf(name)} '${name}'${into}`,
        noFf: args.has("--no-ff") || (conf(r, "merge.ff") === "false" && !args.has("--ff", "--ff-only")),
        ffOnly: args.has("--ff-only") || (conf(r, "merge.ff") === "only" && !args.has("--no-ff", "--ff")),
        squash: args.has("--squash"),
        noCommit: args.has("--no-commit"),
        favor: favorOf(args.get("-X", "--strategy-option")),
        keepOurs: strategy === "ours",
        unrelated: args.has("--allow-unrelated-histories"),
        log: `merge ${name}`,
      });
    },
  },

  rebase: {
    usage: "git rebase [-i] [--autosquash] <branch>  |  --continue  |  --skip  |  --abort",
    summary: "Replay your commits on top of another branch",
    run(r, argv, out) {
      const args = parse("rebase", argv, {
        flags: [
          "--continue", "--abort", "--skip", "--quit", "--edit-todo", "--show-current-patch", "-i", "--interactive", "--autosquash", "--no-autosquash", "--root", "--autostash", "--no-autostash", "--update-refs", "--no-update-refs",
          "--keep-empty", "--no-keep-empty", "--no-verify", "--merge", "-f", "--force-rebase", "--no-ff", "--no-fork-point", "--fork-point", "--stat",
        ],
        values: ["--onto", "-x", "--exec", "-X", "--strategy-option", "--empty"],
      });
      if (args.has("--edit-todo", "--show-current-patch")) {
        const op = r.op?.type === "rebase" ? r.op : fail("fatal: no rebase in progress");
        if (args.has("--show-current-patch")) return COMMANDS.show.run(r, [op.current ?? op.stopped ?? "HEAD"], out);
        return openEditor(r, out, "rebase-merge/git-rebase-todo", `${todoLines(r, op.todo)}\n${TODO_HELP}`, { type: "edit-todo" });
      }
      if (sequencerFlags(r, out, args, "rebase")) return;
      if (args.has("--autostash") || (conf(r, "rebase.autostash") === "true" && !args.has("--no-autostash"))) tuck(r, out);
      const opts: RebaseOptions = {
        interactive: args.has("-i", "--interactive"),
        autosquash: args.has("--autosquash") || (conf(r, "rebase.autosquash") === "true" && !args.has("--no-autosquash")),
        exec: [...args.all("-x"), ...args.all("--exec")],
        updateRefs: args.has("--update-refs") || (conf(r, "rebase.updateRefs") === "true" && !args.has("--no-update-refs")),
        favor: favorOf(args.get("-X", "--strategy-option")),
        force: args.has("-f", "--force-rebase", "--no-ff"),
      };
      if (args.has("--root")) return rebaseOnto(r, out, null, null, opts);
      if (args.rest[1]) switchTo(r, new Out(), args.rest[1], { detach: false, allowCommit: true, force: false });
      const name = args.rest[0] ?? r.upstream[currentBranch(r) ?? ""] ?? fail("fatal: There is no tracking information for the current branch.");
      const upstream = resolve(r, name === "-" ? (r.previous ?? "-") : name) ?? fail(`fatal: invalid upstream '${name}'`);
      const onto = args.get("--onto");
      rebaseOnto(r, out, upstream, onto ? mustResolve(r, onto) : upstream, opts);
    },
  },

  "cherry-pick": {
    usage: "git cherry-pick <commit>...  |  --continue  |  --abort",
    summary: "Copy a commit onto the current branch",
    run(r, argv, out) {
      const args = parse("cherry-pick", argv, PICKS);
      if (sequencerFlags(r, out, args, "cherry-pick")) return;
      startPicks(r, out, args, "cherry-pick");
    },
  },

  revert: {
    usage: "git revert <commit>  |  --continue  |  --abort",
    summary: "Add a new commit that undoes an old one",
    run(r, argv, out) {
      const args = parse("revert", argv, PICKS);
      if (sequencerFlags(r, out, args, "revert")) return;
      startPicks(r, out, args, "revert");
    },
  },

  reset: {
    usage: "git reset [--soft | --mixed | --hard] [<commit>]  |  git reset <file>",
    summary: "Move the branch back, or unstage files",
    run(r, argv, out) {
      const args = parse("reset", argv, { flags: ["--soft", "--mixed", "--hard", "--keep", "--merge", "-p", "--patch", "-N", "--no-refresh"] });
      if (args.has("-p", "--patch")) return startPatch(r, out, parts(args), "unstage");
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
      if (args.has("--keep", "--merge")) {
        // Both keep edits that the move does not touch. --merge also clears what is staged.
        if (args.has("--merge") && (r.op || Object.keys(r.conflicts).length || getStatus(r).staged.length)) {
          const loose = { ...r.work };
          const kept = getStatus(r).unstaged.map((c) => c.path);
          hardReset(r, treeOf(r, target));
          for (const p of kept) setEntry(r.work, p, loose[p]);
          r.op = null;
        } else switchTree(r, treeOf(r, old), treeOf(r, target), "checkout");
        r.origHead = old;
        return moveHead(r, target, `reset: moving to ${first ?? "HEAD"}`);
      }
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
    run(r, argv, out) {
      const args = parse("restore", argv, {
        flags: ["--staged", "-S", "--worktree", "-W", "--ours", "--theirs", "-p", "--patch", "-m", "--merge", "--overlay", "--no-overlay", "--ignore-unmerged"],
        values: ["--source", "-s", "--conflict"],
      });
      const specs = parts(args);
      const index = args.has("--staged", "-S");
      if (args.has("-p", "--patch")) return startPatch(r, out, specs, index ? "unstage" : "discard");
      if (!specs.length) fail("fatal: you must specify path(s) to restore");
      if (args.has("--ours", "--theirs")) return void takeSide(r, args.has("--ours") ? "ours" : "theirs", specs);
      if (args.has("-m", "--merge", "--conflict")) return void rebuildConflict(r, specs, args.get("--conflict"));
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
      const args = parse("stash", counted(argv[0] === sub ? argv.slice(1) : argv), {
        flags: ["-u", "--include-untracked", "-a", "--all", "--index", "-k", "--keep-index", "--no-keep-index", "-S", "--staged", ...DIFF.flags],
        values: ["-m", "--message", "-n", ...DIFF.values],
        optional: DIFF.optional,
      });
      if (sub === "list") return r.stash.slice(0, Number(args.get("-n") ?? r.stash.length)).forEach((s, i) => out.say(`stash@{${i}}: ${s.message}`));
      if (sub === "clear") return void (r.stash = []);
      const typed = args.rest[0];
      const n = Number(/^(?:stash@\{)?(\d+)\}?$/.exec(typed ?? "0")?.[1] ?? NaN);
      const entry = () => r.stash[n] ?? fail(r.stash.length ? `error: ${typed} is not a valid reference` : "No stash entries found.");
      if (sub === "store") {
        const c = r.commits[mustResolve(r, args.rest[0] ?? fail("usage: git stash store [-m <message>] <commit>"))];
        return void r.stash.unshift(stashFrom(r, c, args.get("-m", "--message") ?? c.message));
      }
      if (sub === "pop" || sub === "apply") {
        // A dropped stash is still a commit, so it can be applied by its hash.
        const lost = typed && Number.isNaN(n) && sub === "apply" ? stashFrom(r, r.commits[mustResolve(r, typed)], "") : null;
        const { index, base } = lost ?? entry();
        stashApply(r, out, lost ?? n, sub === "pop", !!typed?.startsWith("stash@"));
        if (args.has("--index") && out.ok) for (const p of changedPaths(treeOf(r, base), index)) {
          if (index[p] === undefined) delete r.index[p];
          else r.index[p] = index[p];
        }
        return;
      }
      if (sub === "drop") {
        const { id } = entry();
        r.stash.splice(n, 1);
        return out.say(`Dropped ${typed ?? "refs/stash@{0}"} (${id})`);
      }
      if (sub === "show") {
        const e = entry();
        const tree = args.has("-u", "--include-untracked") ? { ...e.work, ...e.untracked } : e.work;
        const named = args.has(...DIFF.flags, ...DIFF.values, ...DIFF.optional);
        return named ? diffTrees(out, treeOf(r, e.base), tree, args) : stat(out, treeOf(r, e.base), tree);
      }
      if (sub !== "push" && sub !== "save") fail(`error: unknown stash command: ${sub}`);
      requireNoConflicts(r, "Stashing");
      if (!headId(r)) fail("You do not have the initial commit yet");
      const message = args.get("-m", "--message") ?? (sub === "save" ? args.rest.join(" ") : "");
      const specs = sub === "push" ? parts(args) : [];
      if (args.has("-p", "--patch")) return startPatch(r, out, specs, "stash", message);
      const st = getStatus(r);
      if (args.has("-S", "--staged")) {
        if (!st.staged.length) return out.say("No staged changes");
        const kept = { ...r.index };
        const saved = makeStash(r, message, r.index);
        for (const { path } of st.staged) {
          const old = headTree(r)[path];
          // Edits made after staging stay in the file only when nothing else touched it.
          if (r.work[path] === kept[path]) setEntry(r.work, path, old);
          setEntry(r.index, path, old);
        }
        r.stash.unshift(saved);
        return out.say(`Saved working directory and index state ${saved.message}`);
      }
      const all = args.has("-a", "--all");
      const extra = all ? Object.keys(r.work).filter((p) => !(p in r.index)) : args.has("-u", "--include-untracked") ? st.untracked : [];
      if (st.clean && !extra.length) return out.say("No local changes to save");
      const only = specs.length ? new Set(selectPaths(specs, [...Object.keys(r.index), ...extra])) : null;
      const work: Tree = {};
      for (const p of Object.keys(r.index)) {
        const text = only && !only.has(p) ? headTree(r)[p] : r.work[p];
        if (text !== undefined) work[p] = text;
      }
      const saved = makeStash(r, message, work);
      for (const p of extra.filter((x) => !only || only.has(x))) {
        saved.untracked[p] = r.work[p];
        delete r.work[p];
      }
      r.stash.unshift(saved);
      const index = { ...r.index };
      if (only) restorePaths(r, [...only].filter((p) => p in r.index), headTree(r), { index: true, work: true });
      else hardReset(r, headTree(r));
      if (args.has("-k", "--keep-index"))
        for (const p of changedPaths(r.index, index)) {
          setEntry(r.work, p, index[p]);
          setEntry(r.index, p, index[p]);
        }
      out.say(`Saved working directory and index state ${saved.message}`);
    },
  },

  tag: {
    usage: 'git tag [<name> [<commit>]]  |  -a <name> -m "<message>"  |  -d <name>',
    summary: "Name a commit, usually a release",
    run(r, argv, out) {
      const args = parse("tag", joinValues(argv), {
        flags: ["-a", "--annotate", "-d", "--delete", "-l", "--list", "-f", "--force", "-s", "--sign", "-n", "--no-column", ...Array.from({ length: 9 }, (_, i) => `-n${i + 1}`)],
        values: ["-m", "--message", "-F", ...REFS.values],
        optional: REFS.optional,
      });
      const [name, rev] = args.rest;
      if (args.has("-s", "--sign")) fail("error: gpg failed to sign the data. This terminal has no signing key, so use -a instead.");
      if (args.has("-d", "--delete")) {
        for (const t of args.rest) {
          const id = r.tags[t] ?? fail(`error: tag '${t}' not found.`);
          delete r.tags[t];
          delete r.tagNotes[t];
          out.say(`Deleted tag '${t}' (was ${short(id)})`);
        }
        return;
      }
      const lines = Array.from({ length: 9 }, (_, i) => i + 1).find((i) => args.has(`-n${i}`)) ?? (args.has("-n") ? 1 : 0);
      if (!name || lines || args.has("-l", "--list", ...REFS.values, ...REFS.optional)) {
        const list = pickRefs(r, listRefs(r).filter((x) => x.kind === "tag" && nameFits(args.rest, x.name)), args);
        const text = (t: string) => (r.tagNotes[t] ?? r.commits[r.tags[t]].message).split("\n").slice(0, lines);
        return list.forEach((x) => out.say(args.get("--format") !== undefined ? fillRef(r, x, args.get("--format")!) : lines ? `${x.name.padEnd(15)} ${text(x.name).join("\n    ")}` : x.name));
      }
      if (r.tags[name] && !args.has("-f", "--force")) fail(`fatal: tag '${name}' already exists`);
      checkBranchName(r, name);
      const file = args.get("-F");
      const message = [...args.all("-m"), ...args.all("--message"), ...(file ? [(r.work[file] ?? fail(`error: could not open or read '${file}'`)).trim()] : [])].join("\n\n");
      if (args.has("-a", "--annotate") && !message)
        return openEditor(r, out, "TAG_EDITMSG", `\n#\n# Write a message for tag:\n#   ${name}\n# Lines starting with '#' will be ignored.\n`, { type: "tag", argv });
      if (r.tags[name]) out.say(`Updated tag '${name}' (was ${short(r.tags[name])})`);
      r.tags[name] = mustResolve(r, rev ?? "HEAD");
      delete r.tagNotes[name];
      if (message) r.tagNotes[name] = message;
    },
  },

  remote: {
    usage: "git remote [-v]  |  add <name> <url>  |  set-url <name> <url>  |  remove <name>",
    summary: "Manage links to other copies of the repository",
    run(r, argv, out) {
      const args = parse("remote", argv, { flags: ["-v", "--verbose", "-f", "--tags", "--push", "--add", "--prune", "-p"], values: ["-t", "-m"] });
      const [sub, name, url] = args.rest;
      if (!sub)
        return Object.entries(r.remotes).forEach(([n, u]) =>
          out.say(args.has("-v", "--verbose") ? `${n}\t${u} (fetch)\n${n}\t${u} (push)` : n),
        );
      if (sub === "add") {
        if (!name || !url) fail("usage: git remote add <name> <url>");
        if (r.remotes[name]) fail(`error: remote ${name} already exists.`);
        r.remotes[name] = url;
        if (args.has("-f")) fetchRemote(r, out, name, false);
        return;
      }
      if (sub === "update") return Object.keys(r.remotes).filter((n) => !name || n === name).forEach((n) => fetchRemote(r, out, n, args.has("--prune", "-p")));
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
    usage: "git fetch [<remote>] [--prune]  |  git fetch <remote> <branch>",
    summary: "Download new commits without touching your branch",
    run(r, argv, out) {
      const args = parse("fetch", argv, {
        flags: ["--all", "--prune", "-p", "--prune-tags", "-P", "--tags", "-t", "--no-tags", "--unshallow", "-f", "--force", "--atomic", "--dry-run", "--multiple", "--recurse-submodules", "--no-recurse-submodules"],
        values: ["--depth", "--deepen", "-j", "--jobs"],
      });
      const [name = r.upstream[currentBranch(r) ?? ""]?.split("/")[0] ?? "origin", ...specs] = args.rest;
      if (args.has("--unshallow")) {
        if (!Object.keys(r.shallow).length) fail("fatal: --unshallow on a complete repository does not make sense");
        cutHistory(r, [], Infinity);
        out.say("remote: Enumerating objects, done.");
      }
      const names = args.has("--all") ? Object.keys(r.remotes) : args.has("--multiple") ? args.rest : [name];
      if (specs.length && !args.has("--multiple", "--all")) fetchSpecs(r, out, name, specs, args.has("-f", "--force"));
      else names.forEach((n) => fetchRemote(r, out, n, args.has("--prune", "-p") || conf(r, "fetch.prune") === "true", args.has("--prune-tags", "-P"), !args.has("--no-tags")));
      const [depth, more] = [args.get("--depth"), args.get("--deepen")];
      const tips = [headId(r), ...Object.values(r.remoteRefs)];
      if (depth !== undefined) cutHistory(r, tips, Number(depth) > 0 ? Number(depth) : fail(`fatal: depth ${depth} is not a positive number`));
      if (more !== undefined && Object.keys(r.shallow).length) for (let i = 0; i < Number(more); i++) deepen(r);
    },
  },

  pull: {
    usage: "git pull [--rebase | --no-rebase | --ff-only] [<remote> <branch>]",
    summary: "Fetch, then merge or rebase the remote branch",
    run(r, argv, out) {
      const args = parse("pull", argv, {
        flags: ["--no-rebase", "--ff-only", "--ff", "--no-ff", "--no-edit", "--edit", "-r", "--autostash", "--no-autostash", "--squash", "--no-commit", "--prune", "-p", "--tags", "-t", "--all", "--allow-unrelated-histories", "--no-verify", "--unshallow"],
        values: ["-X", "--strategy-option", "--depth"],
        optional: ["--rebase"],
      });
      const here = currentBranch(r) ?? fail("fatal: You are not currently on a branch.");
      guardOperation(r, "pull");
      const up = r.upstream[here];
      const remote = args.rest[0] ?? up?.split("/")[0] ?? "origin";
      const branch = args.rest[1] ?? (up?.startsWith(remote + "/") ? up.slice(remote.length + 1) : undefined);
      const { url } = server(r, remote);
      if (args.has("--unshallow")) cutHistory(r, [], Infinity);
      fetchRemote(r, out, remote, args.has("--prune", "-p"));
      if (!branch)
        return fail(
          `There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=${remote}/<branch> ${here}`,
        );
      const theirs = r.remoteRefs[`${remote}/${branch}`] ?? fail(`fatal: couldn't find remote ref ${branch}`);
      const ours = headId(r);
      const config = conf(r, "pull.rebase");
      const asked = args.get("--rebase");
      const rebase = args.has("-r") || (asked !== undefined ? asked !== "false" : !!config && config !== "false" && !args.has("--no-rebase"));
      const favor = favorOf(args.get("-X", "--strategy-option"));
      const ffOnly = args.has("--ff-only") || (conf(r, "pull.ff") === "only" && !rebase && !args.has("--no-rebase", "--no-ff"));
      const setting = rebase ? "rebase.autostash" : "merge.autostash";
      if (args.has("--autostash") || (r.config[setting] === "true" && !args.has("--no-autostash"))) tuck(r, out);
      if (ours && !isAncestor(r, theirs, ours) && !isAncestor(r, ours, theirs)) {
        if (!rebase && !ffOnly && config === undefined && asked === undefined && !args.has("--no-rebase", "--no-ff", "--ff", "--squash")) {
          // The fetch half really happened, so keep it and stop without throwing.
          out.ok = false;
          return out.say(
            "hint: You have divergent branches and need to specify how to reconcile them.\nhint: You can do so by running one of these:\nhint:\nhint:   git pull --no-rebase  # merge\nhint:   git pull --rebase     # rebase\nhint:   git pull --ff-only    # fast-forward only\nfatal: Need to specify how to reconcile divergent branches.",
            "err",
          );
        }
        if (rebase) return rebaseOnto(r, out, theirs, theirs, { favor, interactive: asked === "interactive" || asked === "i" });
      }
      mergeInto(r, out, theirs, {
        label: theirs,
        message: `Merge branch '${branch}' of ${url.replace(/\.git$/, "")}${here === "main" ? "" : ` into ${here}`}`,
        ffOnly,
        noFf: args.has("--no-ff"),
        squash: args.has("--squash"),
        noCommit: args.has("--no-commit"),
        unrelated: args.has("--allow-unrelated-histories"),
        favor,
        log: "pull",
      });
    },
  },

  push: {
    usage: "git push [-u] [--force-with-lease] [<remote> [<branch>]]  |  --delete <branch>",
    summary: "Upload your commits to a remote",
    run(r, argv, out) {
      const args = parse("push", argv, {
        flags: ["-u", "--set-upstream", "-f", "--force", "--force-if-includes", "--delete", "-d", "--tags", "--follow-tags", "--all", "--branches", "--mirror", "--prune", "--atomic", "--no-verify", "-n", "--dry-run", "--porcelain"],
        values: ["-o", "--push-option"],
        optional: ["--force-with-lease"],
      });
      const here = currentBranch(r);
      const up = here ? r.upstream[here] : undefined;
      const remote = args.rest[0] ?? up?.split("/")[0] ?? conf(r, "remote.pushDefault") ?? "origin";
      const { url, host } = server(r, remote);
      if (!args.has("--no-verify") && !runHook(r, "pre-push", out)) return out.say(`error: failed to push some refs to '${url}'`, "err");
      const dry = args.has("-n", "--dry-run");
      const before = dry ? structuredClone({ host, refs: r.remoteRefs, upstream: r.upstream }) : null;
      const specs = args.rest.slice(1);
      const news: string[] = [];
      const setUp = args.has("-u", "--set-upstream") || (!up && !specs.length && conf(r, "push.autoSetupRemote") === "true");
      if (args.has("--delete", "-d")) specs.forEach((s, i) => (specs[i] = ":" + s));
      if (args.has("--all", "--branches", "--mirror")) specs.push(...Object.keys(r.branches));
      if (args.has("--prune", "--mirror")) for (const b of Object.keys(host.branches)) if (!r.branches[b]) specs.push(":" + b);
      if (!specs.length && !args.has("--tags")) {
        if (!here) return fail("fatal: You are not currently on a branch.\nTo push the history leading to the current (detached HEAD)\nstate now, use\n\n    git push origin HEAD:<name-of-remote-branch>");
        if (!up && !setUp && !args.rest[0])
          fail(
            `fatal: The current branch ${here} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${remote} ${here}`,
          );
        specs.push(here);
      }
      const lease = args.has("--force-with-lease");
      const [, expected] = (args.get("--force-with-lease") ?? "").split(":");
      for (const raw of specs) {
        if (/^\+?refs\/notes\//.test(raw)) {
          if (!Object.keys(r.notes).length) fail(`error: src refspec ${raw} does not match any`);
          const same = JSON.stringify(host.notes) === JSON.stringify(r.notes);
          if (!same) news.push(host.notes ? "   refs/notes/commits -> refs/notes/commits" : " * [new reference]   refs/notes/commits -> refs/notes/commits");
          host.notes = { ...r.notes };
          continue;
        }
        const force = raw.startsWith("+") || args.has("-f", "--force", "--mirror") || lease;
        const bare = (s: string) => s.replace(/^refs\/(heads|tags)\//, "");
        const [src, typed = src === "HEAD" ? (here ?? "HEAD") : src] = raw.replace(/^\+/, "").split(":");
        const dst = bare(typed);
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
        const tag = bare(src);
        if (typed.startsWith("refs/tags/") || (r.tags[tag] && !r.branches[src])) {
          const id = r.tags[tag] ?? resolve(r, src) ?? fail(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${url}'`);
          if (host.tags[dst] === id) continue;
          if (host.tags[dst] && !force) fail(`To ${url}\n ! [rejected]        ${tag} -> ${dst} (already exists)\nerror: failed to push some refs to '${url}'\nhint: Updates were rejected because the tag already exists in the remote.`);
          host.tags[dst] = id;
          news.push(` * [new tag]         ${tag} -> ${dst}`);
          continue;
        }
        const id = resolve(r, src);
        if (!id) return fail(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${url}'`);
        const reject = (why: string, hint: string): never =>
          fail(`To ${url}\n ! [rejected]        ${src} -> ${dst} (${why})\nerror: failed to push some refs to '${url}'\n${hint}`);
        if (lease && old && old !== id) {
          const seen = expected ? resolve(r, expected) : r.remoteRefs[ref];
          if (seen !== old) reject("stale info", "hint: Someone pushed since your last fetch. Run 'git fetch' and look first.");
        }
        if (old && old !== id && !isAncestor(r, old, id)) {
          if (!force) {
            if (r.remoteRefs[ref] === old)
              reject("non-fast-forward", "hint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.");
            reject("fetch first", "hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again.");
          }
          news.push(` + ${short(old)}...${short(id)} ${src} -> ${dst} (forced update)`);
        } else if (!old) news.push(` * [new branch]      ${src} -> ${dst}`);
        else if (old !== id) news.push(`   ${short(old)}..${short(id)}  ${src} -> ${dst}`);
        host.branches[dst] = id;
        r.remoteRefs[ref] = id;
        if (setUp && r.branches[src === "HEAD" ? (here ?? "") : src]) r.upstream[src === "HEAD" ? here! : src] = ref;
      }
      if (args.has("--tags", "--follow-tags", "--mirror") || conf(r, "push.followTags") === "true") {
        const pushed = ancestors(r, ...Object.values(host.branches));
        for (const [t, id] of Object.entries(r.tags)) {
          if (host.tags[t] === id || (!args.has("--tags", "--mirror") && (r.tagNotes[t] === undefined || !pushed.has(id)))) continue;
          host.tags[t] = id;
          news.push(` * [new tag]         ${t} -> ${t}`);
        }
      }
      if (!news.length) out.say("Everything up-to-date");
      else {
        out.say(`To ${url}`);
        news.forEach((n) => out.say(n));
      }
      if (before) return void Object.assign(r, { hosted: { ...r.hosted, [url]: before.host }, remoteRefs: before.refs, upstream: before.upstream });
      if (setUp && here && r.upstream[here]) out.say(`branch '${here}' set up to track '${r.upstream[here]}'.`);
    },
  },

  reflog: {
    usage: "git reflog  |  git reflog -n <count>",
    summary: "Show everywhere HEAD has been, even lost commits",
    run(r, argv, out) {
const args = parse("reflog", counted(argv), { flags: ["--oneline", "--all", "--no-abbrev", "--no-decorate"], values: ["-n", "--max-count", "--date", "--format", "--pretty"] });
      const refs = refsAt(r);
      r.reflog
        .slice(0, Number(args.get("-n", "--max-count") ?? r.reflog.length))
        .forEach((e, i) => out.say(`${short(e.id)}${decorate(refs[e.id])} HEAD@{${i}}: ${e.message}`));
    },
  },

  rm: {
    usage: "git rm [--cached] [-r] <file>",
    summary: "Stop tracking a file, and delete it unless --cached",
    run(r, argv, out) {
      const args = parse("rm", argv, { flags: ["--cached", "-r", "-f", "--force", "-n", "--dry-run", "--ignore-unmatch"] });
      const all = [...Object.keys(r.index), ...Object.keys(r.conflicts)];
      const specs = parts(args).filter((s) => !args.has("--ignore-unmatch") || all.some((p) => matchPath(s, p)));
      if (!specs.length && args.has("--ignore-unmatch")) return;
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
        if (!args.has("-n", "--dry-run")) {
          delete r.index[p];
          delete r.conflicts[p];
          if (!args.has("--cached")) delete r.work[p];
        }
        out.say(`rm '${p}'`);
      }
    },
  },

  mv: {
    usage: "git mv <from> <to>",
    summary: "Rename a file and stage the rename",
    run(r, argv, out) {
      const args = parse("mv", argv, { flags: ["-f", "--force", "-n", "--dry-run", "-v", "--verbose", "-k"] });
      const paths = [...args.rest];
      const to = paths.pop()?.replace(/^\.\//, "");
      if (!to || !paths.length) return fail("usage: git mv <source> <destination>");
      const isDir = to.endsWith("/") || to === "." || r.dirs.includes(to) || Object.keys(r.work).some((p) => p.startsWith(to + "/"));
      if (paths.length > 1 && !isDir) fail(`fatal: destination '${to}' is not a directory`);
      for (const typed of paths) {
        const from = typed.replace(/\/$/, "");
        const base = to === "." ? "" : to.replace(/\/$/, "") + "/";
        const dest = isDir ? base + from.split("/").pop() : to;
        const files = r.index[from] !== undefined ? [from] : Object.keys(r.index).filter((p) => p.startsWith(from + "/"));
        if (!files.length) {
          if (args.has("-k")) continue;
          fail(`fatal: ${r.work[from] === undefined ? "bad source" : "not under version control"}, source=${from}, destination=${dest}`);
        }
        for (const p of files) {
          const next = dest + p.slice(from.length);
          if (r.work[next] !== undefined && !args.has("-f", "--force")) fail(`fatal: destination exists, source=${p}, destination=${next}`);
          if (args.has("-n", "--dry-run", "-v", "--verbose")) out.say(`Renaming ${p} to ${next}`);
          if (args.has("-n", "--dry-run")) continue;
          r.index[next] = r.index[p];
          r.work[next] = r.work[p] ?? r.index[p];
          delete r.index[p];
          delete r.work[p];
        }
      }
    },
  },

  clean: {
    usage: "git clean -n  |  git clean -f [-d]",
    summary: "Delete untracked files (-n shows them first)",
    run(r, argv, out) {
      const args = parse("clean", argv, { flags: ["-f", "--force", "-n", "--dry-run", "-d", "-x", "-X"], values: ["-e", "--exclude"] });
      if (!args.has("-f", "--force", "-n", "--dry-run")) fail("fatal: clean.requireForce is true and -f not given: refusing to clean");
      const specs = parts(args);
      const keep = [...args.all("-e"), ...args.all("--exclude")];
      const tracked = Object.keys(r.index);
      const gone: string[] = [];
      for (const p of Object.keys(r.work).sort()) {
        if (p in r.index || p in r.conflicts) continue;
        if (args.has("-X") ? !isIgnored(r, p) : isIgnored(r, p) && !args.has("-x")) continue;
        if (keep.some((k) => matchPath(k, p) || matchPath(k, p.split("/").pop()!))) continue;
        if (specs.length && !specs.some((s) => matchPath(s, p))) continue;
        const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";
        if (dir && !args.has("-d") && !specs.length && !tracked.some((k) => k.startsWith(dir))) continue;
        gone.push(p);
      }
      const said = new Set<string>();
      for (const p of gone) {
        // A folder that goes away completely is named once.
        const folders = args.has("-d") ? p.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/") + "/") : [];
        said.add(folders.find((d) => !tracked.some((k) => k.startsWith(d)) && Object.keys(r.work).every((k) => !k.startsWith(d) || gone.includes(k))) ?? p);
      }
      if (!args.has("-n", "--dry-run")) gone.forEach((p) => delete r.work[p]);
      said.forEach((p) => out.say(`${args.has("-n", "--dry-run") ? "Would remove" : "Removing"} ${p}`));
    },
  },

  blame: {
    usage: "git blame [-L <first>,<last>] [<commit>] <file>",
    summary: "Show who last changed each line",
    run(r, argv, out) {
      const args = parse("blame", argv, { flags: ["-w", "-s", "-e", "-l", "-M", "-C"], values: ["-L"] });
      const all = parts(args);
      const file = all.pop() ?? fail("usage: git blame <file>");
      const at = r.commits[all[0] ? mustResolve(r, all[0]) : needHead(r)];
      if (at.tree[file] === undefined) fail(`fatal: no such path '${file}' in ${all[0] ?? "HEAD"}`);
      const lines = toLines(at.tree[file]);
      const owner = owners(r, at, file);
      const [, from, to] = /^(\d+)?,?([+]?\d+)?$/.exec(args.get("-L") ?? "") ?? fail("fatal: write the lines like this: git blame -L 3,8 <file>");
      const first = Number(from ?? 1);
      const last = to ? (to.startsWith("+") ? first + Number(to) - 1 : Number(to)) : lines.length;
      if (first > lines.length) fail(`fatal: file ${file} has only ${plural(lines.length, "line")}`);
      const who = (c: Commit) => (args.has("-e") ? `<${mailOf(c)}>` : c.author);
      const width = Math.max(...owner.map((o) => who(o).length));
      lines.forEach((l, i) => {
        if (i + 1 < first || i + 1 > last) return;
        const n = String(i + 1).padStart(String(lines.length).length);
        // Lines that go back to the very first commit are marked with ^.
        const size = args.has("-l") ? 40 : 8;
        const id = owner[i].parents.length ? owner[i].id.slice(0, size) : `^${owner[i].id.slice(0, size - 1)}`;
        out.say(args.has("-s") ? `${id} ${n}) ${l}` : `${id} (${who(owner[i]).padEnd(width)} ${n}) ${l}`);
      });
    },
  },

  bisect: {
    usage: "git bisect start  |  bad [<commit>]  |  good [<commit>]  |  skip  |  reset",
    summary: "Binary-search history for the commit that broke something",
    run(r, argv, out) {
      const [sub, ...revs] = argv;
      if (sub === "start") {
        guardOperation(r, "bisect");
        needHead(r);
        const ids = revs.filter((x) => x !== "--").map((x) => mustResolve(r, x));
        r.bisect = { bad: ids[0] ?? null, good: ids.slice(1), start: r.bisect?.start ?? r.head, log: [`git bisect start${revs.length ? ` ${revs.join(" ")}` : ""}`] };
        return bisectStep(r, out);
      }
      if (!["bad", "new", "good", "old", "reset", "skip", "log", "view", "visualize"].includes(sub)) fail(`usage: ${COMMANDS.bisect.usage}`);
      const b = r.bisect;
      if (!b) return sub === "reset" ? out.say("We are not bisecting.") : fail('You need to start by "git bisect start"');
      if (sub === "log") return (b.log ?? []).forEach((l) => out.say(l));
      if (sub === "view" || sub === "visualize") return b.bad ? log.run(r, ["--oneline", b.bad, ...b.good.map((g) => `^${g}`)], out) : fail("error: mark a bad commit first");
      if (sub === "reset") {
        if (revs[0]) switchTo(r, out, revs[0], { detach: false, allowCommit: true, force: false });
        else if (b.start.kind === "branch") switchTo(r, out, b.start.name, { detach: false, allowCommit: true, force: false });
        else switchTo(r, out, b.start.id, { detach: true, allowCommit: true, force: false });
        r.bisect = null;
        return;
      }
      const ids = (revs.length ? revs : ["HEAD"]).map((x) => mustResolve(r, x));
      const word = sub === "new" ? "bad" : sub === "old" ? "good" : sub;
      for (const id of ids) (b.log ??= []).push(`# ${word}: [${id}] ${subject(r.commits[id])}`, `git bisect ${sub} ${id}`);
      if (word === "bad") b.bad = ids[0];
      else if (word === "good") b.good.push(...ids);
      else b.skip = [...(b.skip ?? []), ...ids];
      bisectStep(r, out);
    },
  },

  "rev-parse": {
    usage: "git rev-parse [--short] <name>  |  --show-toplevel  |  --abbrev-ref HEAD",
    summary: "Turn a name into a commit hash",
    run(r, argv, out) {
      const args = parse("rev-parse", argv, {
        flags: ["--abbrev-ref", "--verify", "--symbolic-full-name", "--show-toplevel", "--show-prefix", "--show-cdup", "--git-dir", "--absolute-git-dir", "--git-common-dir", "--is-inside-work-tree", "--is-bare-repository", "--is-shallow-repository", "--quiet", "-q", "--branches", "--tags"],
        optional: ["--short"],
      });
      const root = `/home/you/${r.dir}`;
      const answers: Record<string, string> = {
        "--show-toplevel": root, "--show-prefix": r.cwd ? r.cwd + "/" : "", "--show-cdup": "../".repeat(r.cwd ? r.cwd.split("/").length : 0), "--git-dir": r.cwd ? `${root}/.git` : ".git", "--absolute-git-dir": `${root}/.git`,
        "--git-common-dir": r.dir === r.mainDir ? ".git" : `/home/you/${r.mainDir}/.git`, "--is-inside-work-tree": "true", "--is-bare-repository": "false", "--is-shallow-repository": String(Object.keys(r.shallow).length > 0),
      };
      for (const [flag, text] of Object.entries(answers)) if (args.has(flag)) out.say(text);
      if (args.has("--branches")) Object.values(r.branches).forEach((id) => out.say(id));
      if (args.has("--tags")) Object.values(r.tags).forEach((id) => out.say(id));
      for (const rev of args.rest) {
        const dots = /^(.*?)(\.{2,3})(.*)$/.exec(rev);
        if (dots) {
          const [a, b] = [mustResolve(r, dots[1] || "HEAD"), mustResolve(r, dots[3] || "HEAD")];
          out.say(dots[2] === ".." ? `${b}\n^${a}` : `${a}\n${b}\n^${mergeBase(r, a, b)}`);
          continue;
        }
        const id = resolve(r, rev);
        if (!id && args.has("-q", "--quiet")) return void (out.ok = false);
        if (!id && args.has("--verify")) fail("fatal: Needed a single revision");
        const up = /^(.*)@\{(?:u|upstream|push)\}$/.exec(rev);
        const name = rev === "HEAD" || rev === "@" ? currentBranch(r) : up ? r.upstream[up[1] || (currentBranch(r) ?? "")] : rev;
        if (args.has("--abbrev-ref")) out.say(mustResolve(r, rev) && (name ?? "HEAD"));
        else if (args.has("--symbolic-full-name")) out.say(mustResolve(r, rev) && !name ? "HEAD" : (listRefs(r).find((x) => x.name === name)?.full ?? ""));
        else out.say(args.has("--short") ? mustResolve(r, rev).slice(0, Number(args.get("--short")) || 7) : mustResolve(r, rev));
      }
    },
  },
};

function createAndSwitch(r: Repo, out: Out, name: string, start: string | undefined, reset: boolean, untracked = false) {
  guardOperation(r, "switch branch");
  const existed = !!r.branches[name];
  const target = start ? mustResolve(r, start) : headId(r);
  if (target) switchTree(r, headTree(r), treeOf(r, target), "checkout");
  const from = r.head;
  newBranch(r, untracked ? new Out() : out, name, start, reset);
  if (untracked) delete r.upstream[name];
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
    signoff: args.has("--signoff"),
    empty: args.has("--allow-empty", "--keep-redundant-commits"),
    favor: favorOf(args.get("-X", "--strategy-option")),
  };
  runSequence(r, out);
}
