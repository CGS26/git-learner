/** Commands for moving whole repositories around, rewriting them, and reading them from scripts. */
import { counted, fail, needHead, Out, parse, type Command } from "./base";
import { COMMANDS, runCommand, writeBundle, readBundle } from "./commands";
import { findObject, MORE } from "./commands-more";
import { fillRef, joinValues, listRefs, nameFits, pickRefs, REFS } from "./history";
import {
  ancestors, currentBranch, getStatus, hardReset, headId, headTree, joinPath, logRef, matchPath, mergeBase, mergeTrees, mustResolve, newestFirst, normalize, plural, short, storeCommit, subject, treeOf, visibleTips,
} from "./repo";
import { treeId } from "./sha1";
import type { Commit, Repo, Tree } from "./types";

/* ---------- archives ---------- */

const ARCHIVE = /^(PK|ustar|gzip) \((zip|tar|tar\.gz) archive of \d+ files?\)\n(.*)\n?$/;

/** The files inside an archive made by git archive. */
export function openArchive(text: string | undefined): Tree | null {
  const found = ARCHIVE.exec(text ?? "");
  return found ? (JSON.parse(found[3]) as Tree) : null;
}

/* ---------- rewriting history ---------- */

type Change = Pick<Commit, "tree" | "message" | "author" | "email">;

/** Build every commit again with a change, oldest first. Commits that end up empty are left out. */
function rewrite(r: Repo, change: (c: Commit) => Change): { moved: Map<string, string | null>; count: number } {
  const all = newestFirst(r, ancestors(r, ...visibleTips(r))).reverse();
  const moved = new Map<string, string | null>();
  for (const c of all) {
    const parents = [...new Set(c.parents.map((p) => moved.get(p)).filter((p): p is string => !!p))];
    const next = change(c);
    const same = (a: Tree, b: Tree) => treeId(a) === treeId(b);
    const emptied = parents.length < 2 && same(next.tree, treeOf(r, parents[0])) && !(c.parents.length < 2 && same(c.tree, treeOf(r, c.parents[0])));
    moved.set(c.id, emptied ? (parents[0] ?? null) : storeCommit(r, { ...next, parents, time: c.time }));
  }
  return { moved, count: all.length };
}

function filterRepo(r: Repo, argv: string[], out: Out) {
  const args = parse("filter-repo", argv, {
    flags: ["--invert-paths", "-f", "--force"],
    values: ["--path", "--path-glob", "--path-regex", "--path-rename", "--subdirectory-filter", "--to-subdirectory-filter", "--replace-text", "--mailmap", "--replace-message"],
  });
  if (!argv.some((a) => a !== "--force" && a !== "-f")) fail("No arguments specified.");
  const st = getStatus(r);
  const why = r.reflog.length > 1 ? "expected at most one entry in the reflog for HEAD" : Object.keys(r.remotes).join() !== "origin" ? "expected one remote, origin"
    : !st.clean || st.untracked.length ? "you have uncommitted or untracked files" : r.stash.length ? "has stashed changes" : "";
  if (why && !args.has("-f", "--force"))
    fail(`Aborting: Refusing to destructively overwrite repo history since\nthis does not look like a fresh clone.\n  (${why})\nPlease operate on a fresh clone instead.  If you want to proceed\nanyway, use --force.`);
  if (r.op) fail(`fatal: finish or abort the ${r.op.type} first`);
  needHead(r);
  if (Object.keys(r.others).length) fail("Aborting: remove the other worktrees first.");
  const file = (name: string) => r.work[name] ?? r.index[name] ?? fail(`fatal: could not open '${name}'`);
  const specs = args.all("--path").map((p) => (x: string) => matchPath(p, x));
  args.all("--path-glob").forEach((g) => specs.push((x) => nameFits([g], x)));
  args.all("--path-regex").forEach((g) => specs.push((x) => new RegExp(g).test(x)));
  const sub = args.get("--subdirectory-filter")?.replace(/\/$/, "");
  const into = args.get("--to-subdirectory-filter")?.replace(/\/$/, "");
  const swaps = (name: string | undefined) => (name ? file(name).split("\n").filter(Boolean) : []).map((l) => {
    const [from, to = "***REMOVED***"] = l.split("==>");
    return from.startsWith("regex:") ? { from: new RegExp(from.slice(6), "g"), to } : { from: from.replace(/^literal:/, ""), to };
  });
  const [texts, messages] = [swaps(args.get("--replace-text")), swaps(args.get("--replace-message"))];
  const swap = (text: string, list: typeof texts) => list.reduce((t, { from, to }) => t.replaceAll(from, to), text);
  const people = (args.get("--mailmap") ? file(args.get("--mailmap")!).split("\n") : []).flatMap((l) => {
    const m = /^(.*?) *<([^>]*)>(?: *(.*?) *<([^>]*)>)?/.exec(l);
    return m ? [{ name: m[1], mail: m[2], old: m[4] ?? m[2] }] : [];
  });
  const move = (path: string): string | null => {
    if (specs.length && specs.some((hit) => hit(path)) === args.has("--invert-paths")) return null;
    let next = path;
    if (sub) {
      if (!next.startsWith(sub + "/")) return null;
      next = next.slice(sub.length + 1);
    }
    for (const rename of args.all("--path-rename")) {
      const [from, to] = rename.split(":");
      if (next.startsWith(from)) next = to + next.slice(from.length);
    }
    return into ? `${into}/${next}` : next;
  };
  const { moved, count } = rewrite(r, (c) => {
    const tree: Tree = {};
    for (const [p, text] of Object.entries(c.tree)) {
      const next = move(p);
      if (next !== null) tree[next] = swap(text, texts);
    }
    const mail = c.email ?? `${c.author.toLowerCase().replace(/\W+/g, ".")}@example.com`;
    const person = people.find((p) => p.old.toLowerCase() === mail.toLowerCase());
    return { tree, message: swap(c.message, messages), author: person?.name || c.author, email: person ? person.mail : c.email };
  });
  const old = headTree(r);
  // Branches that only existed on the server become branches here, and the server link goes away.
  for (const [ref, id] of Object.entries(r.remoteRefs)) if (ref.startsWith("origin/")) r.branches[ref.slice(7)] ??= id;
  for (const refs of [r.branches, r.tags])
    for (const [name, id] of Object.entries(refs)) {
      const next = moved.get(id);
      if (next) refs[name] = next;
      else delete refs[name];
    }
  if (r.head.kind === "detached") r.head.id = moved.get(r.head.id) ?? r.head.id;
  const loose = Object.fromEntries(Object.entries(r.work).filter(([p]) => !(p in old) && !(p in r.index)));
  r.work = {};
  r.index = {};
  hardReset(r, headTree(r));
  Object.assign(r.work, loose);
  out.say(`Parsed ${plural(count, "commit")}`);
  if (r.remotes.origin) out.say("NOTICE: Removing 'origin' remote; see 'Why is my origin removed?'\n        in the manual if you want to push back there.\n        (was " + r.remotes.origin + ")");
  delete r.remotes.origin;
  for (const ref of Object.keys(r.remoteRefs)) if (ref.startsWith("origin/")) delete r.remoteRefs[ref];
  for (const [b, up] of Object.entries(r.upstream)) if (up.startsWith("origin/")) delete r.upstream[b];
  Object.assign(r, { reflog: [], origHead: null, previous: null, fetchHead: null, stash: [], shallow: {} });
  MORE.gc.run(r, ["--prune=now"], new Out());
  out.say("New history written; now repacking/cleaning...\nRepacking your repo and cleaning out old unneeded objects");
  const tip = headId(r);
  if (tip) {
    logRef(r, tip, "filter-repo");
    out.say(`HEAD is now at ${short(tip)} ${subject(r.commits[tip])}`);
  }
  out.say("Completely finished.");
}

const tidyUp = (name: string, summary: string, said: string): Command => ({
  usage: `git ${name}`, summary, run: (_r, _argv, out) => out.say(said, "dim"),
});

export const RARE: Record<string, Command> = {
  archive: {
    usage: "git archive --format=zip -o <file.zip> <commit> [<folder>]",
    summary: "Pack the files of one commit, without the history",
    run(r, argv, out) {
      const args = parse("archive", argv, { flags: ["-l", "--list", "-v", "--verbose"], values: ["--format", "--prefix", "-o", "--output"] });
      if (args.has("-l", "--list")) return out.say("tar\ntgz\ntar.gz\nzip");
      const file = args.get("-o", "--output");
      const ending = /\.(zip|tar|tar\.gz|tgz)$/.exec(file ?? "")?.[1];
      const format = (args.get("--format") ?? ending ?? "tar").replace("tgz", "tar.gz");
      if (!["zip", "tar", "tar.gz"].includes(format)) fail(`fatal: Unknown archive format '${format}'`);
      const [rev = fail("fatal: must specify tree-ish"), ...specs] = [...args.rest, ...(args.paths ?? [])];
      const found = findObject(r, rev);
      const tree = found.type === "commit" ? treeOf(r, found.id) : found.type === "tree" ? found.tree : fail("fatal: not a tree object");
      for (const s of specs) if (!Object.keys(tree).some((p) => matchPath(s, p))) fail(`fatal: pathspec '${s}' did not match any files`);
      const skip = (tree[".gitattributes"] ?? "").split("\n").flatMap((l) => (/\sexport-ignore\b/.test(l) ? [l.split(/\s/)[0].replace(/^\//, "")] : []));
      const list = Object.keys(tree).filter((p) => (!specs.length || specs.some((s) => matchPath(s, p))) && !skip.some((s) => matchPath(s, p))).sort();
      if (args.has("-v", "--verbose")) list.forEach((p) => out.say(p));
      const kind = { zip: "PK", tar: "ustar", "tar.gz": "gzip" }[format];
      const text = `${kind} (${format} archive of ${plural(list.length, "file")})\n${JSON.stringify(Object.fromEntries(list.map((p) => [(args.get("--prefix") ?? "") + p, tree[p]])))}`;
      if (!file) return out.piped ? out.say(text) : fail("fatal: that would print the archive on the screen. Add -o release.zip");
      const path = joinPath(r.cwd, file) ?? fail(`fatal: could not create archive file '${file}'`);
      r.work[path] = normalize(text);
    },
  },

  bundle: {
    usage: "git bundle create <file> --all  |  verify <file>  |  list-heads <file>",
    summary: "Put a whole repository, history included, into one file",
    run(r, argv, out) {
      const [sub, typed, ...revs] = argv;
      if (!["create", "verify", "list-heads"].includes(sub) || !typed) fail(`usage: ${RARE.bundle.usage}`);
      const file = joinPath(r.cwd, typed) ?? fail(`error: cannot open '${typed}'`);
      if (sub !== "create") {
        const host = readBundle(r, file) ?? fail(`error: could not open '${typed}'`);
        const lines = [...Object.entries(host.branches).map(([b, id]) => `${id} refs/heads/${b}`), ...Object.entries(host.tags).map(([t, id]) => `${id} refs/tags/${t}`)];
        if (sub === "verify") out.say(`The bundle contains ${lines.length === 1 ? "this ref" : `these ${lines.length} refs`}:`);
        lines.forEach((l) => out.say(l));
        if (sub === "verify") out.say(`The bundle records a complete history.\n${typed} is okay`);
        return;
      }
      if (!revs.length) fail("fatal: Refusing to create empty bundle.");
      const all = listRefs(r).filter((x) => x.kind !== "remote");
      const names = revs.map((x) => x.split("..").pop()! || "HEAD").map((x) => (x === "HEAD" ? (currentBranch(r) ?? "HEAD") : x));
      const refs = all.filter((x) => revs.includes("--all") || (revs.includes("--branches") && x.kind === "branch") || (revs.includes("--tags") && x.kind === "tag") || names.includes(x.name));
      revs.filter((x) => !x.startsWith("-")).forEach((x) => x.split("..").forEach((y) => y && mustResolve(r, y)));
      if (!refs.length) fail("fatal: Refusing to create empty bundle.");
      r.work[file] = writeBundle(refs);
      const n = ancestors(r, ...refs.map((x) => x.id)).size * 3;
      out.say(`Writing objects: 100% (${n}/${n}), done.\nTotal ${n} (delta 0), reused 0 (delta 0)`);
    },
  },

  "filter-repo": {
    usage: "git filter-repo --invert-paths --path <file>  |  --path <folder>  |  --replace-text <file>",
    summary: "Rewrite the whole history (a separate tool in real life)",
    run: filterRepo,
  },

  "for-each-ref": {
    usage: "git for-each-ref [--sort=<key>] [--format='%(refname:short)'] [refs/heads]",
    summary: "List branches and tags in any format, for scripts",
    run(r, argv, out) {
      const args = parse("for-each-ref", joinValues(argv), { values: ["--count", ...REFS.values], optional: REFS.optional });
      const hit = (full: string) => !args.rest.length || args.rest.some((p) => full === p || full.startsWith(p.replace(/\/$/, "") + "/") || nameFits([p], full));
      const list = pickRefs(r, listRefs(r).filter((x) => hit(x.full)), args);
      list.slice(0, Number(args.get("--count") ?? list.length)).forEach((x) => out.say(fillRef(r, x, args.get("--format") ?? "%(objectname) %(objecttype)%09%(refname)")));
    },
  },

  "merge-tree": {
    usage: "git merge-tree --write-tree <branch> <branch>",
    summary: "Try a merge without touching any file",
    run(r, argv, out) {
      const args = parse("merge-tree", argv, { flags: ["--write-tree", "--name-only", "--messages", "--no-messages"] });
      if (args.rest.length !== 2) fail(`usage: ${RARE["merge-tree"].usage}`);
      const [a, b] = args.rest.map((x) => mustResolve(r, x));
      const base = mergeBase(r, a, b) ?? fail("fatal: refusing to merge unrelated histories");
      const res = mergeTrees(treeOf(r, base), treeOf(r, a), treeOf(r, b), { ours: args.rest[0], theirs: args.rest[1] });
      const tree = { ...res.tree, ...res.marked };
      r.trees[treeId(tree)] = tree;
      out.say(treeId(tree));
      const clash = Object.keys(res.conflicts);
      if (!clash.length) return;
      out.ok = false;
      clash.forEach((p) => out.say(p));
      if (!args.has("--no-messages")) out.say(`\n${res.notes.join("\n")}`);
    },
  },

  "name-rev": {
    usage: "git name-rev <commit>",
    summary: "Describe a hash by the branch or tag it belongs to",
    run(r, argv, out) {
      const args = parse("name-rev", argv, { flags: ["--name-only", "--tags"] });
      for (const rev of args.rest) {
        const id = mustResolve(r, rev);
        const names = listRefs(r).filter((x) => !args.has("--tags") || x.kind === "tag").flatMap((x) => {
          let c: string | undefined = x.id;
          for (let n = 0; c; n++, c = r.commits[c].parents[0]) if (c === id) return [{ n, text: `${x.kind === "tag" ? "tags/" : x.kind === "remote" ? "remotes/" : ""}${x.name}${n ? `~${n}` : ""}` }];
          return [];
        });
        const best = names.sort((a, b) => Number(b.text.startsWith("tags/")) - Number(a.text.startsWith("tags/")) || a.n - b.n)[0]?.text ?? "undefined";
        out.say(args.has("--name-only") ? best : `${rev} ${best}`);
      }
    },
  },

  "read-tree": {
    usage: "git read-tree <tree>",
    summary: "Load a tree into the staging area, by hand",
    run(r, argv) {
      const args = parse("read-tree", argv, { flags: ["--empty", "-u", "-m", "--reset"] });
      if (args.has("--empty")) return void (r.index = {});
      const found = findObject(r, args.rest[0] ?? fail(`usage: ${RARE["read-tree"].usage}`));
      const tree = found.type === "commit" ? treeOf(r, found.id) : found.type === "tree" ? found.tree : fail("fatal: not a tree object");
      if (args.has("-u")) hardReset(r, tree);
      else r.index = { ...tree };
    },
  },

  "checkout-index": {
    usage: "git checkout-index -f -a  |  <file>",
    summary: "Write files from the staging area to the folder",
    run(r, argv, out) {
      const args = parse("checkout-index", argv, { flags: ["-f", "--force", "-a", "--all"] });
      for (const p of args.has("-a", "--all") ? Object.keys(r.index) : args.rest) {
        if (r.index[p] === undefined) fail(`git checkout-index: ${p} is not in the cache`);
        if (r.work[p] !== undefined && r.work[p] !== r.index[p] && !args.has("-f", "--force")) out.say(`${p} already exists, no checkout`, "err");
        else r.work[p] = r.index[p];
      }
    },
  },

  "count-objects": {
    usage: "git count-objects [-v]",
    summary: "Count what the repository stores",
    run(r, argv, out) {
      const args = parse("count-objects", argv, { flags: ["-v", "-H"] });
      const list = Object.values(r.commits);
      const n = list.length + new Set(list.flatMap((c) => [treeId(c.tree), ...Object.values(c.tree)])).size;
      out.say(args.has("-v") ? `count: ${n}\nsize: ${n * 4}\nin-pack: 0\npacks: 0\nsize-pack: 0\nprune-packable: 0\ngarbage: 0\nsize-garbage: 0` : `${n} objects, ${n * 4} kilobytes`);
    },
  },

  difftool: {
    usage: "git difftool [<file>]",
    summary: "Show changes in a separate program (here: as git diff)",
    run: (r, argv, out) => COMMANDS.diff.run(r, argv.filter((a) => a !== "-y" && a !== "--no-prompt"), out),
  },

  stage: { usage: "git stage <file>", summary: "Another name for git add", run: (r, argv, out) => COMMANDS.add.run(r, argv, out) },
  whatchanged: { usage: "git whatchanged", summary: "Old name for git log --stat", run: (r, argv, out) => COMMANDS.log.run(r, ["--stat", "--no-merges", ...counted(argv)], out) },

  "filter-branch": {
    usage: "git filter-branch --tree-filter '<command>' HEAD",
    summary: "The old, slow way to rewrite history",
    run(r, argv, out) {
      const args = parse("filter-branch", argv, { flags: ["-f", "--force", "--prune-empty", "--all"], values: ["--tree-filter", "--index-filter", "--msg-filter", "--env-filter"] });
      const [tree, index, message] = [args.get("--tree-filter"), args.get("--index-filter"), args.get("--msg-filter")];
      if (args.has("--env-filter") || (!tree && !index && !message)) fail("fatal: this terminal knows --tree-filter, --index-filter and --msg-filter. git filter-repo is the better tool.");
      if (!getStatus(r).clean) fail("Cannot rewrite branches: You have unstaged changes.");
      out.say("WARNING: git-filter-branch has a glut of gotchas generating mangled history\n\t rewrites.  Please use an alternative filtering tool such as 'git filter-repo' instead.", "dim");
      const tip = needHead(r);
      const { moved, count } = rewrite(r, (c) => {
        // Work on a copy, so that the command cannot disturb the real folder.
        const box: Repo = { ...structuredClone(r), work: { ...c.tree }, index: { ...c.tree }, cwd: "", head: { kind: "detached", id: c.id }, conflicts: {}, hooks: {} };
        const said = new Out();
        said.stdin = c.message.split("\n");
        const command = tree ?? index ?? message!;
        if (!runCommand(box, command, said)) fail(`${said.lines.map((l) => l.text).join("\n")}\n${tree ? "tree" : index ? "index" : "msg"} filter failed: ${command}`);
        return { ...c, tree: tree ? box.work : index ? box.index : c.tree, message: message ? said.lines.map((l) => l.text).join("\n") : c.message };
      });
      const names = args.has("--all") || args.rest.includes("--all") ? Object.keys(r.branches) : [currentBranch(r) ?? fail("fatal: switch to a branch first")];
      for (const b of names) r.branches[b] = moved.get(r.branches[b]) ?? r.branches[b];
      out.say(`Rewrite ${tip} (${count}/${count})\n${names.map((b) => `Ref 'refs/heads/${b}' was rewritten`).join("\n")}`);
      hardReset(r, headTree(r));
      logRef(r, needHead(r), "filter-branch: rewrite");
    },
  },

  prune: { usage: "git prune", summary: "Delete commits nothing points at", run: (r, _argv, out) => MORE.gc.run(r, ["--prune=now"], out) },
  repack: tidyUp("repack -a -d", "Pack stored objects into one file", "Packed the repository."),
  "pack-refs": tidyUp("pack-refs --all", "Pack branch and tag pointers into one file", "Packed the refs."),
  maintenance: tidyUp("maintenance run", "Do the regular clean-up jobs", "Done. Commits that nothing points at were kept."),
};
