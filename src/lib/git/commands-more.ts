import { counted, fail, needHead, Out, parse, type Command } from "./base";
import { changedPaths, countChanges, diffFile, fileChanges, toLines } from "./diff";
import { COMMANDS, checkBranchName, goTo, newBranch, notInUse, runCommand } from "./commands";
import { readFile, readTyped } from "./files";
import { date, mailOf, patchKey, personOf, range, splitRevs, stat, toPattern, WALK, walk } from "./history";
import { applyPatch } from "./patch";
import {
  ancestors, between, createCommit, currentBranch, emptyCheckout, emptyRepo, getStatus, headId, ignoredBy, inSparse,
  isAncestor, isIgnored, joinPath, matchPath, mergeBase, moveHead, mustResolve, normalize, plural, relativePath,
  resolve, short, subject, treeOf, visibleTips, enterWorktree,
} from "./repo";
import { blobId, isLink, linkId, linkTo, treeEntries, treeId } from "./sha1";
import type { Commit, Repo, Tree } from "./types";

/* ---------- worktrees ---------- */

function worktreeName(r: Repo, typed: string): string {
  const full = joinPath(r.cwd ? `${r.dir}/${r.cwd}` : r.dir, typed.replace(/^(~|\/home\/you)\//, "../"));
  if (!full || full.includes("/"))
    return fail(`fatal: put the worktree next to the project, for example: git worktree add ../${typed.split("/").pop() || "hotfix"}`);
  return full;
}

/** Run something as if standing in another worktree, then come back. */
function visit<T>(r: Repo, dir: string, job: () => T): T {
  const [from, cwd] = [r.dir, r.cwd];
  enterWorktree(r, dir);
  const result = job();
  enterWorktree(r, from);
  r.cwd = cwd;
  return result;
}

/* ---------- submodules ---------- */

export function syncModules(r: Repo) {
  for (const [path, m] of Object.entries(r.modules)) if (r.work[path] !== undefined && headId(m)) r.work[path] = linkTo(headId(m)!);
}

function moduleUrls(r: Repo): Record<string, string> {
  const out: Record<string, string> = {};
  let path = "";
  for (const line of (r.work[".gitmodules"] ?? "").split("\n")) {
    const [, key, value] = /^\s*(path|url)\s*=\s*(.+?)\s*$/.exec(line) ?? [];
    if (key === "path") path = value;
    if (key === "url" && path) out[path] = value;
  }
  return out;
}

function cloneModule(r: Repo, path: string, url: string): Repo {
  const m = emptyRepo(path);
  Object.assign(m, { hosted: r.hosted, commits: r.commits, config: { ...r.config }, clock: r.clock });
  COMMANDS.clone.run(m, [url, path.split("/").pop()!], new Out());
  r.clock = m.clock;
  return (r.modules[path] = m);
}

function updateModules(r: Repo, out: Out, opts: { init: boolean; remote: boolean }, specs: string[] = []) {
  const urls = moduleUrls(r);
  for (const [path, text] of Object.entries(r.index)) {
    if (!isLink(text) || (specs.length && !specs.includes(path))) continue;
    let m = r.modules[path];
    if (!m) {
      if (!opts.init) continue;
      const url = urls[path] ?? fail(`fatal: No url found for submodule path '${path}' in .gitmodules`);
      out.say(`Submodule '${path}' (${url}) registered for path '${path}'\nCloning into '~/${r.dir}/${path}'...`);
      m = cloneModule(r, path, url);
    }
    m.commits = r.commits;
    m.hosted = r.hosted;
    if (opts.remote) COMMANDS.fetch.run(m, [], out);
    const id = opts.remote ? (m.remoteRefs["origin/main"] ?? headId(m)!) : linkId(text);
    if (!r.commits[id]) fail(`fatal: Fetched in submodule path '${path}', but it did not contain ${id}.`);
    if (headId(m) === id) continue;
    goTo(m, new Out(), { commit: id });
    out.say(`Submodule path '${path}': checked out '${id}'`);
  }
  syncModules(r);
}

/* ---------- objects ---------- */

type Found = { type: "commit"; id: string } | { type: "tree"; id: string; tree: Tree } | { type: "blob"; id: string; text: string };

/** The part of a tree below one folder, with shortened paths. */
const subtree = (tree: Tree, dir: string): Tree =>
  Object.fromEntries(Object.entries(tree).filter(([p]) => p.startsWith(dir + "/")).map(([p, t]) => [p.slice(dir.length + 1), t]));

export function findObject(r: Repo, name: string): Found {
  const peeled = /^(.*)\^\{tree\}$/.exec(name);
  if (peeled) return { type: "tree", tree: treeOf(r, mustResolve(r, peeled[1])), id: treeId(treeOf(r, mustResolve(r, peeled[1]))) };
  const colon = name.indexOf(":");
  if (colon >= 0) {
    const tree = colon ? treeOf(r, mustResolve(r, name.slice(0, colon))) : r.index;
    const path = name.slice(colon + 1);
    if (tree[path] !== undefined) return { type: "blob", id: blobId(tree[path]), text: tree[path] };
    const sub = path ? subtree(tree, path) : tree;
    if (!Object.keys(sub).length) fail(`fatal: path '${path}' does not exist in '${name.slice(0, colon)}'`);
    return { type: "tree", id: treeId(sub), tree: sub };
  }
  const commit = resolve(r, name);
  if (commit) return { type: "commit", id: commit };
  if (/^[0-9a-f]{4,40}$/.test(name)) {
    const search = (tree: Tree): Found | undefined => {
      const id = treeId(tree);
      if (id.startsWith(name)) return { type: "tree", id, tree };
      for (const e of treeEntries(tree)) {
        if (e.type === "blob" && e.id.startsWith(name)) return { type: "blob", id: e.id, text: tree[e.name] };
        const hit = e.type === "tree" && search(subtree(tree, e.name));
        if (hit) return hit;
      }
    };
    for (const tree of [r.index, ...Object.values(r.trees), ...Object.values(r.commits).map((c) => c.tree)]) {
      const hit = search(tree);
      if (hit) return hit;
    }
  }
  return fail(`fatal: Not a valid object name ${name}`);
}

function formatPatch(r: Repo, c: Commit, n: number, total: number): string {
  const before = treeOf(r, c.parents[0]);
  const summary = new Out();
  stat(summary, before, c.tree);
  const [first, ...body] = c.message.split("\n");
  return [
    `From ${c.id} Mon Sep 17 00:00:00 2001`,
    `From: ${personOf(c)}`,
    `Date: ${date(c.time)}`,
    `Subject: [PATCH${total > 1 ? ` ${n}/${total}` : ""}] ${first}`,
    "",
    ...(body.join("\n").trim() ? [body.join("\n").trim(), ""] : []),
    "---",
    ...summary.lines.map((l) => l.text),
    "",
    ...changedPaths(before, c.tree).flatMap((p) => diffFile(p, before[p], c.tree[p]).map((l) => l.text)),
    "-- ",
    "2.54.0",
    "",
  ].join("\n");
}

function setWork(r: Repo, next: Tree) {
  for (const p of changedPaths(r.work, next)) {
    if (next[p] === undefined) delete r.work[p];
    else r.work[p] = next[p];
  }
}

const patchText = (r: Repo, out: Out, files: string[]) =>
  files.length
    ? files.map((f) => readFile(r, f) ?? readTyped(r, f) ?? fail(`error: can't open patch '${f}': No such file or directory`))
    : [out.stdin?.splice(0).join("\n") ?? fail("error: name a patch file, for example: git apply fix.patch")];

export const MORE: Record<string, Command> = {
  worktree: {
    usage: "git worktree add [-b <new-branch>] ../<folder> [<branch>]  |  list  |  remove ../<folder>  |  prune",
    summary: "Have several branches checked out in separate folders",
    run(r, argv, out) {
      const [sub, ...rest] = argv;
      const args = parse("worktree", rest, { flags: ["--detach", "-d", "-f", "--force", "-v", "-n", "--porcelain", "--lock", "--track", "--no-track", "--guess-remote"], values: ["-b", "-B", "--reason", "--expire"] });
      if (sub === "list") {
        const all = [r.dir, ...Object.keys(r.others)].sort((a, b) => Number(b === r.mainDir) - Number(a === r.mainDir) || (a < b ? -1 : 1));
        const width = Math.max(...all.map((d) => d.length)) + 2;
        for (const d of all) {
          const o = d === r.dir ? { ...r, missing: false } : r.others[d];
          const id = o.head.kind === "detached" ? o.head.id : r.branches[o.head.name];
          const lock = d === r.dir ? undefined : r.others[d].locked;
          if (args.has("--porcelain")) {
            out.say(`worktree /home/you/${d}\nHEAD ${id ?? "0".repeat(40)}\n${o.head.kind === "detached" ? "detached" : `branch refs/heads/${o.head.name}`}${lock === undefined ? "" : `\nlocked${lock && ` ${lock}`}`}\n`);
            continue;
          }
          out.say(`~/${d.padEnd(width)} ${id ? short(id) : "0000000"} ${o.head.kind === "detached" ? "(detached HEAD)" : `[${o.head.name}]`}${lock !== undefined ? " locked" : o.missing ? " prunable" : ""}`);
        }
        return;
      }
      if (sub === "prune") {
        for (const [d, o] of Object.entries(r.others)) if (o.missing && o.locked === undefined) delete r.others[d];
        return;
      }
      if (sub === "repair") return;
      if (sub === "lock" || sub === "unlock") {
        const dir = worktreeName(r, args.rest[0] ?? fail(`usage: git worktree ${sub} <folder>`));
        if (dir === r.mainDir) fail("fatal: The main working tree cannot be locked or unlocked");
        const o = dir === r.dir ? fail("fatal: lock it from another worktree in this terminal") : (r.others[dir] ?? fail(`fatal: '${args.rest[0]}' is not a working tree`));
        if ((o.locked !== undefined) === (sub === "lock")) fail(`fatal: '${args.rest[0]}' is ${sub === "lock" ? "already" : "not"} locked`);
        if (sub === "lock") o.locked = args.get("--reason") ?? "";
        else delete o.locked;
        return;
      }
      if (sub === "move") {
        const [from, to] = [worktreeName(r, args.rest[0] ?? ""), worktreeName(r, args.rest[1] ?? "")];
        if (!r.others[from]) fail(`fatal: '${args.rest[0]}' is not a working tree`);
        if (to === r.dir || r.others[to]) fail(`fatal: target '${args.rest[1]}' already exists`);
        r.others[to] = r.others[from];
        delete r.others[from];
        return;
      }
      if (sub === "remove") {
        const typed = args.rest[0] ?? fail("usage: git worktree remove <folder>");
        const dir = worktreeName(r, typed);
        if (dir === r.mainDir) fail(`fatal: '${typed}' is a main working tree`);
        if (dir === r.dir) fail(`fatal: you are standing in '${typed}'. Run cd ../${r.mainDir} first.`);
        if (!r.others[dir]) fail(`fatal: '${typed}' is not a working tree`);
        const { locked } = r.others[dir];
        if (locked !== undefined && args.all("-f").length + args.all("--force").length < 2) fail(`fatal: cannot remove a locked working tree${locked && `, lock reason: ${locked}`}\nuse 'remove -f -f' to override or unlock first`);
        const st = visit(r, dir, () => getStatus(r));
        if ((!st.clean || st.untracked.length) && !r.others[dir].missing && !args.has("-f", "--force"))
          fail(`fatal: '${typed}' contains modified or untracked files, use --force to delete it`);
        delete r.others[dir];
        return;
      }
      if (sub !== "add") fail(`usage: ${MORE.worktree.usage}`);
      const typed = args.rest[0] ?? fail("usage: git worktree add <folder> [<branch>]");
      const dir = worktreeName(r, typed);
      if (dir === r.dir || r.others[dir]) fail(`fatal: '${typed}' already exists`);
      needHead(r);
      const made = args.get("-b", "-B");
      let name = made ?? args.rest[1];
      let start = made ? args.rest[1] : undefined;
      const detach = args.has("--detach", "-d");
      if (!name && !detach) name = dir;
      let note = "";
      if (!detach && name && !made && !r.branches[name]) {
        if (r.remoteRefs[`origin/${name}`]) start = `origin/${name}`;
        else if (args.rest[1] && !resolve(r, name)) fail(`fatal: invalid reference: ${name}`);
      }
      const asCommit = detach || (!made && !!args.rest[1] && !r.branches[name!] && !start);
      if (!asCommit && name) {
        if (made && r.branches[name] && !args.has("-B")) fail(`fatal: a branch named '${name}' already exists`);
        if (!r.branches[name] || made) {
          if (name === currentBranch(r)) fail(`fatal: '${name}' is already used by worktree at '~/${r.dir}'`);
          newBranch(r, out, name, start, args.has("-B"));
          note = `new branch '${name}'`;
        } else {
          if (name === currentBranch(r)) fail(`fatal: '${name}' is already used by worktree at '~/${r.dir}'`);
          notInUse(r, name);
          note = `checking out '${name}'`;
        }
      }
      const id = asCommit ? mustResolve(r, args.rest[1] ?? "HEAD") : r.branches[name!];
      out.say(`Preparing worktree (${note || `detached HEAD ${short(id)}`})`);
      const tree = treeOf(r, id);
      r.others[dir] = {
        ...emptyCheckout(),
        head: asCommit ? { kind: "detached", id } : { kind: "branch", name: name! },
        index: { ...tree },
        work: { ...tree },
        reflog: [{ id, message: "worktree add" }],
      };
      out.say(`HEAD is now at ${short(id)} ${subject(r.commits[id])}`);
    },
  },

  submodule: {
    usage: "git submodule add <url> [<path>]  |  status  |  update --init [--remote]  |  foreach '<command>'",
    summary: "Keep another repository inside this one, pinned to a commit",
    run(r, argv, out) {
      const [sub = "status", ...rest] = argv;
      if (sub === "foreach") {
        const command = rest.filter((a) => a !== "--recursive").join(" ") || fail("usage: git submodule foreach '<command>'");
        const { cwd } = r;
        for (const path of Object.keys(r.modules)) {
          out.say(`Entering '${path}'`);
          r.cwd = path;
          const ok = runCommand(r, command, out);
          r.cwd = cwd;
          if (!ok) fail(`fatal: run_command returned non-zero status for ${path}`);
        }
        return;
      }
      const args = parse("submodule", rest, { flags: ["--init", "--remote", "--recursive", "-f", "--force", "--all", "--merge", "--rebase", "--cached"], values: ["-b", "--branch", "--name", "--depth"] });
      const links = Object.entries(r.index).filter(([, t]) => isLink(t));
      if (sub === "add") {
        const url = args.rest[0] ?? fail("usage: git submodule add <url> [<path>]");
        const path = (args.rest[1] ?? url.split("/").pop()!.replace(/\.git$/, "")).replace(/\/$/, "");
        if (r.index[path] !== undefined || Object.keys(r.work).some((p) => p === path || p.startsWith(path + "/"))) fail(`fatal: '${path}' already exists in the index`);
        out.say(`Cloning into '~/${r.dir}/${path}'...`);
        const m = cloneModule(r, path, url);
        r.work[path] = linkTo(headId(m) ?? fail("fatal: that repository has no commits yet"));
        r.work[".gitmodules"] = `${r.work[".gitmodules"] ?? ""}[submodule "${path}"]\n\tpath = ${path}\n\turl = ${url}\n`;
        r.index[path] = r.work[path];
        r.index[".gitmodules"] = r.work[".gitmodules"];
        return;
      }
      if (sub === "status") {
        for (const [path, text] of links) {
          const m = r.modules[path];
          const id = m ? headId(m)! : linkId(text);
          out.say(`${!m ? "-" : id !== linkId(text) ? "+" : " "}${id} ${path}${m ? ` (${m.head.kind === "branch" ? `heads/${m.head.name}` : short(id)})` : ""}`);
        }
        return;
      }
      if (sub === "init") {
        const urls = moduleUrls(r);
        return links.forEach(([p]) => out.say(`Submodule '${p}' (${urls[p]}) registered for path '${p}'`));
      }
      if (sub === "sync") return Object.entries(moduleUrls(r)).forEach(([p, url]) => {
        out.say(`Synchronizing submodule url for '${p}'`);
        if (r.modules[p]) r.modules[p].remotes.origin = url;
      });
      if (sub === "set-url") {
        const [path, url] = args.rest;
        const old = moduleUrls(r)[path] ?? fail(`fatal: no submodule mapping found in .gitmodules for path '${path}'`);
        r.work[".gitmodules"] = r.work[".gitmodules"].replace(`url = ${old}`, `url = ${url ?? fail("usage: git submodule set-url <path> <newurl>")}`);
        if (r.modules[path]) r.modules[path].remotes.origin = url;
        return;
      }
      if (sub === "deinit") {
        for (const [p] of links.filter(([p]) => args.has("--all") || args.rest.includes(p))) {
          delete r.modules[p];
          out.say(`Cleared directory '${p}'`);
        }
        return;
      }
      if (sub === "update") return updateModules(r, out, { init: args.has("--init"), remote: args.has("--remote") }, args.rest);
      fail(`error: unknown subcommand: '${sub}'\nusage: ${MORE.submodule.usage}`);
    },
  },

  "sparse-checkout": {
    usage: "git sparse-checkout set <folder>...  |  add <folder>  |  list  |  disable",
    summary: "Keep only some folders of a big repository on disk",
    run(r, argv, out) {
      const [sub, ...rest] = argv;
      const dirs = parse("sparse-checkout", rest, { flags: ["--cone"] }).rest.map((d) => d.replace(/\/$/, ""));
      if (sub === "list") return r.sparse ? [...r.sparse].sort().forEach((d) => out.say(d)) : fail("fatal: this worktree is not sparse");
      // The caller has put every tracked file back, so only the wanted folders have to be recorded.
      if (sub === "disable") r.sparse = null;
      else if (sub === "set" || sub === "init") r.sparse = dirs;
      else if (sub === "add") r.sparse = [...new Set([...(r.sparse ?? []), ...dirs])];
      else fail(`usage: ${MORE["sparse-checkout"].usage}`);
    },
  },

  notes: {
    usage: 'git notes add -m "<text>" [<commit>]  |  show [<commit>]  |  remove [<commit>]',
    summary: "Attach remarks to a commit without changing it",
    run(r, argv, out) {
      const [sub = "list", ...rest] = argv;
      const args = parse("notes", rest, { flags: ["-f", "--force", "--ignore-missing"], values: ["-m", "--message", "-F", "--ref"] });
      const id = mustResolve(r, args.rest[0] ?? "HEAD");
      if (sub === "list") return Object.keys(r.notes).forEach((n) => out.say(n));
      if (sub === "add" || sub === "append") {
        const text = args.get("-m", "--message") ?? (args.get("-F") && readFile(r, args.get("-F")!)?.trim()) ?? fail('error: pass the note inline: git notes add -m "<text>"');
        if (r.notes[id] && sub === "add" && !args.has("-f", "--force"))
          fail(`error: Cannot add notes. Found existing notes for object ${id}. Use '-f' to overwrite existing notes`);
        r.notes[id] = sub === "append" && r.notes[id] ? `${r.notes[id]}\n\n${text}` : text;
        return;
      }
      if (r.notes[id] === undefined) fail(`error: no note found for object ${id}.`);
      if (sub === "show") return out.say(r.notes[id]);
      if (sub !== "remove") fail(`error: unknown subcommand: '${sub}'`);
      delete r.notes[id];
    },
  },

  describe: {
    usage: "git describe [--tags] [<commit>]",
    summary: "Name a commit by its nearest tag",
    run(r, argv, out) {
      const args = parse("describe", argv, { flags: ["--tags", "--all", "--always", "--long", "--exact-match", "--contains", "--first-parent"], values: ["--abbrev", "--match", "--exclude"], optional: ["--dirty"] });
      const id = mustResolve(r, args.rest[0] ?? "HEAD");
      const wild = (p: string, t: string) => matchPath(p, t) || new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(t);
      const tags = Object.keys(r.tags).filter((t) => (args.has("--tags", "--all") || r.tagNotes[t] !== undefined) && (!args.has("--match") || args.all("--match").some((p) => wild(p, t))) && !args.all("--exclude").some((p) => wild(p, t)));
      const st = getStatus(r);
      const dirty = args.has("--dirty") && (st.staged.length || st.unstaged.length) ? args.get("--dirty") || "-dirty" : "";
      const near = tags.filter((t) => isAncestor(r, r.tags[t], id)).sort((a, b) => between(r, r.tags[a], id).length - between(r, r.tags[b], id).length)[0];
      if (!near) {
        if (args.has("--always")) return out.say(short(id) + dirty);
        if (Object.keys(r.tags).length && !args.has("--tags"))
          fail(`fatal: No annotated tags can describe '${id}'.\nHowever, there were unannotated tags: try --tags.`);
        fail("fatal: No names found, cannot describe anything.");
      }
      const n = between(r, r.tags[near], id).length;
      if (n && args.has("--exact-match")) fail(`fatal: no tag exactly matches '${id}'`);
      const size = Number(args.get("--abbrev") ?? 7);
      out.say(((n || args.has("--long")) && size ? `${near}-${n}-g${id.slice(0, size)}` : near) + dirty);
    },
  },

  shortlog: {
    usage: "git shortlog [-s] [-n]",
    summary: "Count and group commits by author",
    run(r, argv, out) {
      const args = parse("shortlog", argv, { flags: ["-s", "--summary", "--numbered", "-n", "-e", "--email", "-c", ...WALK.flags], values: WALK.values.filter((v) => v !== "-n") });
      const by = new Map<string, Commit[]>();
      for (const c of walk(r, { ...args, get: (...n) => args.get(...n.filter((x) => x !== "-n")) }).list.reverse()) by.set(c.author, [...(by.get(c.author) ?? []), c]);
      const rows = [...by].sort((a, b) => (args.has("-n", "--numbered") ? b[1].length - a[1].length : 0) || (a[0] < b[0] ? -1 : 1));
      for (const [who, list] of rows) {
        const name = args.has("-e", "--email") ? `${who} <${mailOf(list[0])}>` : who;
        if (args.has("-s", "--summary")) out.say(`${String(list.length).padStart(6)}\t${name}`);
        else out.say(`${name} (${list.length}):\n${list.map((c) => `      ${subject(c)}`).join("\n")}\n`);
      }
    },
  },

  grep: {
    usage: 'git grep [-n] [-i] [-l] "<text>" [<commit>] [-- <file>]',
    summary: "Search the tracked files",
    run(r, argv, out) {
      const args = parse("grep", argv, { flags: ["-n", "--line-number", "-i", "--ignore-case", "-l", "--name-only", "--files-with-matches", "-L", "-q", "-F", "-E", "-G", "-P", "-w", "-c", "--count", "-v", "-h", "-H", "-I", "--cached", "--heading", "--break", "--untracked"], values: ["-e", "-A", "-B", "-C", "--max-depth"] });
const patterns = args.all("-e");
      const [first, ...more] = patterns.length ? ["", ...args.rest] : args.rest;
      if (!patterns.length) patterns.push(first ?? fail("fatal: no pattern given"));
      const { revs, paths } = splitRevs(r, { ...args, rest: more });
      const tree = revs[0] ? treeOf(r, mustResolve(r, revs[0])) : args.has("--cached") ? r.index : r.work;
      const res = patterns.map((p) => toPattern(args.has("-w") ? `\\b${p}\\b` : p, { ignoreCase: args.has("-i", "--ignore-case"), fixed: args.has("-F") }));
      const numbers = args.has("-n", "--line-number") || r.config["grep.lineNumber"] === "true";
      const around = (side: string) => Number(args.get(side, "-C") ?? 0);
      const [above, below] = [around("-B"), around("-A")];
      let found = false;
      let shown = false;
      for (const path of Object.keys(tree).sort()) {
        if ((!revs[0] && !(path in r.index) && !(args.has("--untracked") && !isIgnored(r, path))) || isLink(tree[path]) || (paths.length && !paths.some((p) => matchPath(p, path)))) continue;
        const name = `${revs[0] ? `${revs[0]}:` : ""}${relativePath(r.cwd, path)}`;
        const lines = toLines(tree[path]);
        const hits = lines.flatMap((text, i) => (res.some((re) => re.test(text)) !== args.has("-v") ? [i] : []));
        if (args.has("-L")) {
          if (!hits.length) out.say(name);
          found ||= !hits.length;
          continue;
        }
        if (!hits.length) continue;
        found = true;
        if (args.has("-q")) continue;
        if (args.has("-l", "--name-only", "--files-with-matches")) out.say(name);
        else if (args.has("-c", "--count")) out.say(`${name}:${hits.length}`);
        else {
          if (args.has("--heading")) out.say(name);
          let last = -1;
          lines.forEach((text, i) => {
            const hit = hits.includes(i);
            if (!hit && !hits.some((h) => i >= h - above && i <= h + below)) return;
            if ((above || below) && shown && last !== i - 1) out.say("--");
            const sign = hit ? ":" : "-";
            out.say(`${args.has("-h", "--heading") ? "" : name + sign}${numbers ? `${i + 1}${sign}` : ""}${text}`);
            [last, shown] = [i, true];
          });
        }
      }
      out.ok = found;
    },
  },

  "ls-remote": {
    usage: "git ls-remote [<remote>]",
    summary: "List the branches on the server without fetching",
    run(r, argv, out) {
      const args = parse("ls-remote", argv, { flags: ["--heads", "--branches", "--tags", "--refs"] });
      const url = r.remotes[args.rest[0] ?? "origin"] ?? args.rest[0];
      const host = r.hosted[url ?? ""] ?? fail(`fatal: '${args.rest[0] ?? "origin"}' does not appear to be a git repository`);
      const plain = !args.has("--heads", "--branches", "--tags");
      const head = host.branches.main ?? Object.values(host.branches)[0];
      if (plain && head && !args.has("--refs")) out.say(`${head}\tHEAD`);
      if (!args.has("--tags")) Object.keys(host.branches).sort().forEach((b) => out.say(`${host.branches[b]}\trefs/heads/${b}`));
      if (!args.has("--heads", "--branches")) Object.keys(host.tags).sort().forEach((t) => out.say(`${host.tags[t]}\trefs/tags/${t}`));
      if (plain) Object.keys(host.refs ?? {}).sort().forEach((x) => out.say(`${host.refs![x]}\trefs/${x}`));
    },
  },

  cherry: {
    usage: "git cherry [-v] <upstream> [<branch>]",
    summary: "Show which commits the other branch does not have yet",
    run(r, argv, out) {
      const args = parse("cherry", argv, { flags: ["-v"] });
      const up = mustResolve(r, args.rest[0] ?? r.upstream[currentBranch(r) ?? ""] ?? fail("usage: git cherry <upstream>"));
      const mine = mustResolve(r, args.rest[1] ?? "HEAD");
      const theirs = new Set(between(r, mine, up).map((c) => patchKey(r, c)));
      for (const c of between(r, up, mine).reverse())
        if (c.parents.length < 2) out.say(`${theirs.has(patchKey(r, c)) ? "-" : "+"} ${c.id}${args.has("-v") ? ` ${subject(c)}` : ""}`);
    },
  },

  "range-diff": {
    usage: "git range-diff <base> <old-tip> <new-tip>",
    summary: "Compare a branch before and after a rebase",
    run(r, argv, out) {
      const { rest } = parse("range-diff", argv, {});
      const sides = rest.length === 1 && rest[0].includes("...") ? rest[0].split("...") : null;
      const pairs = rest.length === 2 ? rest.map((x) => x.split("..")) : sides ? [[sides[1], sides[0]], [sides[0], sides[1]]] : rest.length === 3 ? [[rest[0], rest[1]], [rest[0], rest[2]]] : fail(`usage: ${MORE["range-diff"].usage}`);
      const [olds, news] = pairs.map(([base, tip]) => between(r, mustResolve(r, base), mustResolve(r, tip || "HEAD")).filter((c) => c.parents.length < 2).reverse());
      const left = new Set(olds);
      news.forEach((c, i) => {
        const same = olds.find((o) => left.has(o) && patchKey(r, o) === patchKey(r, c));
        const match = same ?? olds.find((o) => left.has(o) && subject(o) === subject(c));
        if (match) left.delete(match);
        const old = match ? `${olds.indexOf(match) + 1}:  ${short(match.id)}` : "-:  -------";
        out.say(`${old} ${same ? "=" : match ? "!" : ">"} ${i + 1}:  ${short(c.id)} ${subject(c)}`, same ? undefined : "add");
      });
      olds.forEach((o, i) => left.has(o) && out.say(`${i + 1}:  ${short(o.id)} < -:  ------- ${subject(o)}`, "del"));
    },
  },

  "format-patch": {
    usage: "git format-patch <base>  |  -1 [<commit>]",
    summary: "Write commits as patch files to send",
    run(r, argv, out) {
      const args = parse("format-patch", counted(argv), { flags: ["--stdout", "--root", "-s", "--signoff"], values: ["-n", "-o", "--output-directory", "-v", "--subject-prefix"] });
      const count = args.get("-n");
      const list = (count ? range(r, [args.rest[0] ?? "HEAD"]).slice(0, Number(count))
        : range(r, [args.rest[0]?.includes("..") ? args.rest[0] : `${args.rest[0] ?? fail(`usage: ${MORE["format-patch"].usage}`)}..HEAD`]))
        .filter((c) => c.parents.length < 2).reverse();
      const dir = args.has("-o", "--output-directory") ? joinPath(r.cwd, args.get("-o", "--output-directory")!) + "/" : r.cwd ? r.cwd + "/" : "";
      list.forEach((c, i) => {
        const version = args.get("-v");
        const text = formatPatch(r, c, i + 1, list.length).replace("[PATCH", `[${args.get("--subject-prefix") ?? "PATCH"}${version ? ` v${version}` : ""}`);
        if (args.has("--stdout")) return out.say(text);
        const name = `${dir}${version ? `v${version}-` : ""}${String(i + 1).padStart(4, "0")}-${subject(c).replace(/[^\w.]+/g, "-").replace(/^-|[-.]+$/g, "").slice(0, 52)}.patch`;
        r.work[name] = normalize(text);
        out.say(relativePath(r.cwd, name));
      });
    },
  },

  apply: {
    usage: "git apply [--check] [--index] [-R] <file.patch>",
    summary: "Change files as a patch says, without committing",
    run(r, argv, out) {
      const args = parse("apply", argv, { flags: ["--check", "--index", "--cached", "-R", "--reverse", "--stat", "--numstat", "--summary", "--apply", "-3", "--3way", "-v", "--verbose", "--recount", "--ignore-whitespace"], values: ["-p", "--whitespace"] });
      for (const text of patchText(r, out, args.rest)) {
        const [index, reverse] = [args.has("--index", "--cached", "-3", "--3way"), args.has("-R", "--reverse")];
        const work = args.has("--cached") ? r.work : applyPatch(r.work, text, reverse);
        const staged = index ? applyPatch(r.index, text, reverse) : r.index;
        if (args.has("--stat", "--numstat") && !args.has("--apply")) {
          stat(out, args.has("--cached") ? r.index : r.work, args.has("--cached") ? staged : work);
          continue;
        }
        if (args.has("--check")) continue;
        setWork(r, work);
        r.index = { ...staged };
      }
    },
  },

  am: {
    usage: "git am <file.patch>...",
    summary: "Turn emailed patches back into commits",
    run(r, argv, out) {
      const args = parse("am", argv, { flags: ["--3way", "-3", "--abort", "--continue", "--skip", "--quit", "-s", "--signoff", "-k", "--keep-cr"] });
      if (args.has("--abort", "--continue", "--skip", "--quit")) fail("fatal: Resolve operation not in progress, we are not resuming.\n(here a patch that does not fit changes nothing, so there is nothing to abort)");
      if (!getStatus(r).clean) fail("fatal: Dirty index: cannot apply patches. Commit or stash your changes first.");
      const specs = args.rest.flatMap((f) => {
        const hits = Object.keys(r.work).filter((p) => matchPath(f, p));
        return hits.length ? hits.sort() : [f];
      });
      for (const text of patchText(r, out, specs)) {
        const title = /^Subject: (?:\[PATCH[^\]]*\] )?(.*)$/m.exec(text)?.[1] ?? fail("fatal: Patch format detection failed. Use a file made by git format-patch.");
        const [, author, email] = /^From: (.*?) *<(.*?)>/m.exec(text) ?? [];
        const usual = author && mailOf({ author }) === email;
        const body = /^Subject: .*\n\n([\s\S]*?)\n?---$/m.exec(text)?.[1].trim();
        out.say(`Applying: ${title}`);
        r.index = applyPatch(r.index, text);
        setWork(r, applyPatch(r.work, text));
        moveHead(r, createCommit(r, headId(r) ? [headId(r)!] : [], body ? `${title}\n\n${body}` : title, r.index, author ? { author, ...(!usual && { email }) } : undefined), `am: ${title}`);
      }
    },
  },

  mergetool: {
    usage: "git mergetool",
    summary: "Open the next conflicted file in an editor",
    run(r, _argv, out) {
      const path = Object.keys(r.conflicts)[0];
      if (!path) return out.say("No files need merging");
      out.say(`Merging:\n${path}`);
      out.open = path;
    },
  },

  rerere: {
    usage: "git config rerere.enabled true  |  git rerere status",
    summary: "Remember how you solved a conflict and reuse it",
    run(r, argv, out) {
      if (argv[0] === "clear") return void (r.watching = {});
      if (argv[0] === "forget") return void (r.resolutions = {});
      if (r.config["rerere.enabled"] !== "true") out.say("rerere is off. Turn it on with: git config rerere.enabled true", "dim");
      Object.keys(r.watching).forEach((p) => out.say(p));
    },
  },

  "check-ignore": {
    usage: "git check-ignore <file>",
    summary: "Ask whether .gitignore covers a file",
    run(r, argv, out) {
      const args = parse("check-ignore", argv, { flags: ["-v", "--verbose", "--no-index", "-n"] });
      const hits = args.rest.filter((p) => !(p in r.index) && isIgnored(r, p));
      hits.forEach((p) => out.say(args.has("-v", "--verbose") ? `${ignoredBy(r, p)}\t${relativePath(r.cwd, p)}` : relativePath(r.cwd, p)));
      out.ok = hits.length > 0;
    },
  },

  gc: {
    usage: "git gc [--prune=now]",
    summary: "Clean up, and with --prune=now delete unreachable commits",
    run(r, argv, out) {
      const args = parse("gc", argv, { flags: ["--aggressive", "--auto"], values: ["--prune"] });
      if (args.get("--prune") !== "now")
        return out.say("Packed the repository. Unreachable commits younger than two weeks were kept.", "dim");
      if (r.op) fail(`fatal: finish or abort the ${r.op.type} first`);
      const keep = ancestors(
        r, ...visibleTips(r), ...r.stash.flatMap((s) => [s.base, s.id]), r.fetchHead ?? undefined, ...[r, ...Object.values(r.others)].flatMap((o) => o.reflog.map((e) => e.id)),
        ...Object.values(r.hosted).flatMap((h) => [...Object.values(h.branches), ...Object.values(h.tags), ...Object.values(h.refs ?? {})]),
        ...Object.values(r.modules).flatMap((m) => [...visibleTips(m), ...m.reflog.map((e) => e.id)]),
      );
      const gone = Object.keys(r.commits).filter((id) => !keep.has(id));
      for (const id of gone) delete r.commits[id];
      if (r.origHead && !r.commits[r.origHead]) r.origHead = null;
      if (r.previous && /^[0-9a-f]{40}$/.test(r.previous) && !r.commits[r.previous]) r.previous = null;
      out.say(`Deleted ${plural(gone.length, "unreachable commit")}.`, "dim");
    },
  },

  fsck: {
    usage: "git fsck [--lost-found] [--no-reflogs]",
    summary: "Check the repository and list dangling commits",
    run(r, argv, out) {
      const args = parse("fsck", argv, { flags: ["--lost-found", "--no-reflogs", "--full", "--unreachable", "--no-progress", "--dangling", "--no-dangling", "--strict"] });
      const known = ancestors(
        r, ...visibleTips(r), ...(args.has("--no-reflogs") ? [] : r.reflog.map((e) => e.id)),
        ...r.stash.map((s) => s.id), ...Object.values(r.hosted).flatMap((h) => [...Object.values(h.branches), ...Object.values(h.tags), ...Object.values(h.refs ?? {})]),
      );
      const lost = Object.values(r.commits).filter((c) => !known.has(c.id));
      const parents = new Set(lost.flatMap((c) => c.parents));
      for (const c of lost)
        if (args.has("--unreachable")) out.say(`unreachable commit ${c.id}`);
        else if (!parents.has(c.id)) out.say(`dangling commit ${c.id}`);
    },
  },

  "ls-files": {
    usage: "git ls-files [-s] [--others] [--deleted] [--modified]",
    summary: "List the files git tracks",
    run(r, argv, out) {
      const args = parse("ls-files", argv, {
        flags: ["-s", "--stage", "-o", "--others", "-d", "--deleted", "-m", "--modified", "-u", "--unmerged", "--exclude-standard", "-c", "--cached", "-i", "--ignored", "--full-name", "--error-unmatch", "-t"],
      });
      const specs = [...args.rest, ...(args.paths ?? [])];
      const show = (list: string[], line = (p: string) => relativePath(r.cwd, p)) =>
        list.filter((p) => !specs.length || specs.some((s) => matchPath(s, p))).sort().forEach((p) => out.say(line(p)));
      const st = getStatus(r);
      if (args.has("--error-unmatch")) for (const x of specs) if (!Object.keys(r.index).some((p) => matchPath(x, p))) fail(`error: pathspec '${x}' did not match any file(s) known to git`);
      if (args.has("-i", "--ignored")) return show((args.has("-o", "--others") ? Object.keys(r.work).filter((p) => !(p in r.index)) : Object.keys(r.index)).filter((p) => isIgnored(r, p)));
      if (args.has("-u", "--unmerged")) {
        for (const p of st.conflicts)
          (["base", "ours", "theirs"] as const).forEach((side, i) => {
            const text = r.conflicts[p][side];
            if (text !== undefined) out.say(`100644 ${blobId(text)} ${i + 1}\t${p}`);
          });
        return;
      }
      if (args.has("-o", "--others")) return show(args.has("--exclude-standard") ? st.untracked : Object.keys(r.work).filter((p) => !(p in r.index)));
      if (args.has("-d", "--deleted")) return show(st.unstaged.filter((c) => c.kind === "deleted").map((c) => c.path));
      if (args.has("-m", "--modified")) return show(st.unstaged.map((c) => c.path));
      const staged = args.has("-s", "--stage");
      show(Object.keys(r.index), (p) => {
        const text = r.index[p];
        return `${staged ? `${isLink(text) ? `160000 ${linkId(text)}` : `100644 ${blobId(text)}`} 0\t` : ""}${relativePath(r.cwd, p)}`;
      });
    },
  },

  "ls-tree": {
    usage: "git ls-tree [-r] <commit> [<folder>]",
    summary: "List what a commit's folder contains",
    run(r, argv, out) {
      const args = parse("ls-tree", argv, { flags: ["-r", "-t", "-d", "--name-only", "--name-status", "-l", "--long", "--full-tree"] });
      const found = findObject(r, args.rest[0] ?? fail(`usage: ${MORE["ls-tree"].usage}`));
      const all = found.type === "commit" ? treeOf(r, found.id) : found.type === "tree" ? found.tree : fail("fatal: not a tree object");
      const dir = args.rest[1]?.replace(/\/$/, "");
      const list = (tree: Tree, prefix: string) => {
        for (const e of treeEntries(tree)) {
          if (args.has("-d") && e.type !== "tree") continue;
          if (args.has("-r") && e.type === "tree") list(subtree(tree, e.name), `${prefix}${e.name}/`);
          else out.say(args.has("--name-only") ? prefix + e.name : `${e.mode} ${e.type} ${e.id}${args.has("-l", "--long") ? ` ${(e.type === "blob" ? String(new TextEncoder().encode(tree[e.name]).length) : "-").padStart(7)}` : ""}\t${prefix}${e.name}`);
        }
      };
      list(dir ? subtree(all, dir) : all, dir ? dir + "/" : "");
    },
  },

  "cat-file": {
    usage: "git cat-file -p <object>  |  -t <object>  |  -s <object>",
    summary: "Print a raw object: commit, tree or file",
    run(r, argv, out) {
      const args = parse("cat-file", argv, { flags: ["-p", "-t", "-s", "-e"] });
      const found = findObject(r, args.rest[0] ?? fail(`usage: ${MORE["cat-file"].usage}`));
      if (args.has("-t")) return out.say(found.type);
      const body = new Out();
      if (found.type === "blob") toLines(found.text).forEach((l) => body.say(l));
      else if (found.type === "tree") for (const e of treeEntries(found.tree)) body.say(`${e.mode} ${e.type} ${e.id}\t${e.name}`);
      else {
        const c = r.commits[found.id];
        body.say(`tree ${treeId(c.tree)}`);
        c.parents.forEach((p) => body.say(`parent ${p}`));
        const when = `${Date.UTC(2026, 0, 5, 9, 0) / 1000 + c.time * 37 * 60} +0000`;
        body.say(`author ${personOf(c)} ${when}\ncommitter ${personOf(c)} ${when}\n\n${c.message}`);
      }
      if (args.has("-s")) return out.say(String(body.lines.reduce((n, l) => n + new TextEncoder().encode(l.text).length + 1, 0)));
      if (args.has("-p")) out.add(body.lines);
    },
  },

  "hash-object": {
    usage: "git hash-object <file>  |  --stdin",
    summary: "Compute the hash git gives to some content",
    run(r, argv, out) {
      const args = parse("hash-object", argv, { flags: ["-w", "--stdin"] });
      if (args.has("--stdin")) return out.say(blobId((out.stdin ?? []).map((l) => l + "\n").join("")));
      if (!args.rest.length) fail(`usage: ${MORE["hash-object"].usage}`);
      for (const f of args.rest) out.say(blobId(readFile(r, f) ?? fail(`fatal: could not open '${f}' for reading: No such file or directory`)));
    },
  },

  "write-tree": {
    usage: "git write-tree",
    summary: "Store the staging area as a tree object",
    run(r, _argv, out) {
      const id = treeId(r.index);
      r.trees[id] = { ...r.index };
      out.say(id);
    },
  },

  "commit-tree": {
    usage: 'git commit-tree <tree> [-p <parent>] -m "<message>"',
    summary: "Make a commit object from a tree, by hand",
    run(r, argv, out) {
      const args = parse("commit-tree", argv, { values: ["-p", "-m"] });
      const found = findObject(r, args.rest[0] ?? fail(`usage: ${MORE["commit-tree"].usage}`));
      if (found.type !== "tree") return fail(`fatal: ${args.rest[0]} is not a valid 'tree' object`);
      const message = args.get("-m") ?? fail("error: pass a message with -m");
      out.say(createCommit(r, args.all("-p").map((p) => mustResolve(r, p)), message, found.tree));
    },
  },

  "update-ref": {
    usage: "git update-ref refs/heads/<branch> <commit>",
    summary: "Point a branch at a commit, by hand",
    run(r, argv) {
      const args = parse("update-ref", argv, { flags: ["-d", "--no-deref"], values: ["-m"] });
      const [ref, rev] = args.rest;
      const name = /^refs\/heads\/(.+)$/.exec(ref ?? "")?.[1] ?? (/^refs\/tags\/./.test(ref ?? "") ? "" : null) ?? (ref === "HEAD" ? currentBranch(r) : null) ?? (/^refs\/original\//.test(ref ?? "") && args.has("-d") ? null : fail(`usage: ${MORE["update-ref"].usage}`));
      // The backup of git filter-branch. Here the reflog has the old commits anyway.
      if (name === null) return;
      if (!name) {
        if (args.has("-d")) delete r.tags[ref.slice(10)];
        else r.tags[ref.slice(10)] = mustResolve(r, rev ?? "");
        return;
      }
      if (args.has("-d")) return void delete r.branches[name];
      const id = mustResolve(r, rev ?? "");
      if (name === currentBranch(r)) moveHead(r, id, "update-ref");
      else r.branches[checkBranchName(r, name)] = id;
    },
  },

  "symbolic-ref": {
    usage: "git symbolic-ref HEAD [refs/heads/<branch>]",
    summary: "Read or change what HEAD points at",
    run(r, argv, out) {
      const args = parse("symbolic-ref", argv, { flags: ["--short"] });
      if (args.rest[0] !== "HEAD") fail(`usage: ${MORE["symbolic-ref"].usage}`);
      if (!args.rest[1]) {
        if (r.head.kind === "detached") return fail("fatal: ref HEAD is not a symbolic ref");
        return out.say(args.has("--short") ? r.head.name : `refs/heads/${r.head.name}`);
      }
      const name = /^refs\/heads\/(.+)$/.exec(args.rest[1])?.[1] ?? fail("fatal: Refusing to point HEAD outside of refs/");
      r.head = { kind: "branch", name };
    },
  },

  "show-ref": {
    usage: "git show-ref",
    summary: "List every branch and tag with its hash",
    run(r, argv, out) {
      const args = parse("show-ref", argv, { flags: ["--heads", "--branches", "--tags", "--verify", "--exists", "-s"] });
      if (args.has("--verify", "--exists") || args.rest.length) {
        const all = { heads: r.branches, remotes: r.remoteRefs, tags: r.tags } as Record<string, Record<string, string>>;
        const hits = Object.entries(all).flatMap(([k, refs]) => Object.keys(refs).sort().map((n) => ({ full: `refs/${k}/${n}`, id: refs[n] }))).filter((x) => args.rest.some((t) => x.full === t || (!args.has("--verify") && x.full.endsWith("/" + t))));
        hits.forEach((x) => out.say(`${x.id} ${x.full}`));
        out.ok = hits.length > 0;
        return;
      }
      const [heads, tags] = [args.has("--heads", "--branches"), args.has("--tags")];
      const list = (prefix: string, refs: Record<string, string>) =>
        Object.keys(refs).sort().forEach((n) => out.say(`${refs[n]} refs/${prefix}/${n}`));
      if (heads || !tags) list("heads", r.branches);
      if (!heads && !tags) list("remotes", r.remoteRefs);
      if (tags || !heads) list("tags", r.tags);
    },
  },

  "rev-list": {
    usage: "git rev-list [--count] <range>",
    summary: "List commit hashes, or count them",
    run(r, argv, out) {
      const args = parse("rev-list", counted(argv), { flags: ["--count", "--oneline", "--parents", "--objects", ...WALK.flags], values: WALK.values });
      if (!args.rest.length && !args.has("--all", "--branches", "--tags", "--remotes")) fail(`usage: ${MORE["rev-list"].usage}`);
      const { list, mark } = walk(r, args);
      if (args.has("--count")) {
        if (!args.has("--left-right")) return out.say(String(list.length));
        const left = list.filter((c) => mark(c) === "<").length;
        return out.say(`${left}\t${list.length - left}`);
      }
      if (args.has("--reverse")) list.reverse();
      list.forEach((c) => out.say(`${mark(c)}${args.has("--oneline") ? `${short(c.id)} ${subject(c)}` : c.id}${args.has("--parents") ? c.parents.map((p) => ` ${p}`).join("") : ""}`));
    },
  },

  "merge-base": {
    usage: "git merge-base <commit> <commit>",
    summary: "Find where two branches split",
    run(r, argv, out) {
      const args = parse("merge-base", argv, { flags: ["--is-ancestor", "-a", "--all", "--fork-point", "--octopus"] });
      const [a, b] = [0, 1].map((i) => mustResolve(r, args.rest[i] ?? fail(`usage: ${MORE["merge-base"].usage}`)));
      if (args.has("--is-ancestor")) return void (out.ok = isAncestor(r, a, b));
      const base = mergeBase(r, a, b);
      if (base) out.say(base);
      else out.ok = false;
    },
  },

  "diff-tree": {
    usage: "git diff-tree --stat <commit> <commit>",
    summary: "Compare two commits, for scripts",
    run(r, argv, out) {
      const args = parse("diff-tree", argv, { flags: ["-r", "--stat", "--name-only", "--name-status", "--no-commit-id", "-p", "--root"] });
      const ids = args.rest.map((x) => mustResolve(r, x));
      if (!ids.length) fail(`usage: ${MORE["diff-tree"].usage}`);
      const [a, b] = ids.length > 1 ? [treeOf(r, ids[0]), treeOf(r, ids[1])] : [treeOf(r, r.commits[ids[0]].parents[0]), treeOf(r, ids[0])];
      if (args.rest.length === 1 && !args.has("--no-commit-id")) out.say(ids[0]);
      if (args.has("--name-status")) return fileChanges(a, b, undefined, false).forEach((c) => out.say(`${c.kind}\t${c.path}`));
      for (const p of changedPaths(a, b))
        if (args.has("-p")) out.add(diffFile(p, a[p], b[p]));
        else out.say(args.has("--stat") ? ` ${p} | ${Object.values(countChanges(a[p], b[p])).reduce((x, y) => x + y)}` : p);
    },
  },
};

/* ---------- options added to the everyday commands ---------- */

/** Handle a newer form of a command. False means the ordinary version should run. */
export function runExtra(r: Repo, name: string, argv: string[], out: Out): boolean {
  const [first, second, third] = argv;
  if (name === "clone" && argv.some((a) => a === "--recurse-submodules" || a === "--recursive")) {
    COMMANDS.clone.run(r, argv.filter((a) => !a.startsWith("--recurs") && a !== "--shallow-submodules"), out);
    updateModules(r, out, { init: true, remote: false });
    return true;
  }
  if (name === "rm" && argv.some((a) => isLink(r.index[a.replace(/\/$/, "")])) && !argv.includes("--cached")) {
    const gone = argv.map((a) => a.replace(/\/$/, "")).filter((a) => isLink(r.index[a]));
    COMMANDS.rm.run(r, argv, out);
    for (const path of gone) {
      delete r.modules[path];
      const rest = (r.work[".gitmodules"] ?? "").split(/(?=^\[submodule )/m).filter((s) => !s.includes(`\tpath = ${path}\n`)).join("");
      r.work[".gitmodules"] = r.index[".gitmodules"] = rest;
    }
    return true;
  }
  if (name === "remote" && first === "rename") {
    if (!r.remotes[second]) fail(`error: No such remote: '${second}'`);
    if (!third || r.remotes[third]) fail(`error: remote ${third} already exists.`);
    r.remotes[third] = r.remotes[second];
    delete r.remotes[second];
    const moved = (ref: string) => (ref.startsWith(second + "/") ? third + ref.slice(second.length) : ref);
    r.remoteRefs = Object.fromEntries(Object.entries(r.remoteRefs).map(([k, v]) => [moved(k), v]));
    r.upstream = Object.fromEntries(Object.entries(r.upstream).map(([k, v]) => [k, moved(v)]));
    return true;
  }
  if (name === "remote" && first === "prune") {
    COMMANDS.fetch.run(r, [second ?? "origin", "--prune"], out);
    return true;
  }
  if (name === "remote" && first === "show" && second) {
    const url = r.remotes[second] ?? fail(`fatal: '${second}' does not appear to be a git repository`);
    out.say(`* remote ${second}\n  Fetch URL: ${url}\n  Push  URL: ${url}\n  Remote branches:`);
    Object.keys(r.hosted[url]?.branches ?? {}).forEach((b) => out.say(`    ${b} ${r.remoteRefs[`${second}/${b}`] ? "tracked" : "new (next fetch will store in remotes)"}`));
    return true;
  }
  if (name === "reflog" && first === "expire") {
    if (argv.includes("--expire=now")) for (const o of [r, ...Object.values(r.others)]) o.reflog = [];
    return true;
  }
  if (name === "reflog" && first === "show") {
    COMMANDS.reflog.run(r, argv.slice(1).filter((a) => a !== "HEAD"), out);
    return true;
  }
  if ((name === "switch" || name === "checkout") && first === "--orphan") {
    checkBranchName(r, second);
    if (r.branches[second]) fail(`fatal: a branch named '${second}' already exists`);
    if (name === "switch") {
      if (!getStatus(r).clean) fail("error: commit or stash your changes before starting an empty branch");
      for (const p of Object.keys(r.index)) delete r.work[p];
      r.index = {};
    }
    r.head = { kind: "branch", name: second };
    out.say(`Switched to a new branch '${second}'`);
    return true;
  }
  if (name === "stash" && first === "branch") {
    const entry = r.stash[Number(/\d+/.exec(third ?? "0")?.[0])] ?? fail("No stash entries found.");
    newBranch(r, out, second, entry.base, false);
    goTo(r, new Out(), { branch: second });
    out.say(`Switched to a new branch '${second}'`);
    COMMANDS.stash.run(r, ["pop", "--index", third ?? "stash@{0}"], out);
    return true;
  }
  if (name === "diff" && argv.includes("--check")) {
    const st = getStatus(r);
    for (const p of [...st.unstaged.map((c) => c.path), ...st.conflicts])
      toLines(r.work[p]).forEach((l, i) => {
        const why = /^(<{7}|={7}|>{7})( |$)/.test(l) ? "leftover conflict marker" : /[ \t]+$/.test(l) ? "trailing whitespace." : "";
        if (why) out.say(`${p}:${i + 1}: ${why}`, "err");
      });
    out.ok = !out.lines.length;
    return true;
  }
  if (name === "rev-parse" && argv.length === 1 && /:|\^\{tree\}$/.test(first)) {
    out.say(findObject(r, first).id);
    return true;
  }
  return false;
}

/** The files outside a sparse checkout: put back before a command, taken away after it. */
export function hydrate(r: Repo) {
  if (r.sparse) for (const p of Object.keys(r.index)) if (r.work[p] === undefined && !inSparse(r, p)) r.work[p] = r.index[p];
}

export function dehydrate(r: Repo) {
  if (r.sparse) for (const p of Object.keys(r.index)) if (!inSparse(r, p) && r.work[p] === r.index[p]) delete r.work[p];
}

/** Record new conflicts and reuse old answers, when rerere is on. */
export function watchConflicts(r: Repo, argv: string[], out: Out) {
  const key = (text: string) => blobId(text.replace(/^(<{7}|>{7}).*$/gm, "$1"));
  for (const [path, id] of Object.entries(r.watching)) {
    if (path in r.conflicts) continue;
    if (argv.includes("--abort") || argv.includes("--skip") || argv[0] === "reset") delete r.watching[path];
    else if (argv[0] === "commit" || argv.includes("--continue")) {
      if (r.index[path] !== undefined) r.resolutions[id] = r.index[path];
      out.say(`Recorded resolution for '${path}'.`);
      delete r.watching[path];
    }
  }
  if (r.config["rerere.enabled"] !== "true") return;
  for (const path of Object.keys(r.conflicts)) {
    const text = r.work[path];
    if (path in r.watching || !text?.includes("<<<<<<<")) continue;
    const id = key(text);
    if (r.resolutions[id] !== undefined) {
      r.work[path] = r.resolutions[id];
      out.say(`Resolved '${path}' using previous resolution.`);
    } else out.say(`Recorded preimage for '${path}'`);
    r.watching[path] = id;
  }
}

