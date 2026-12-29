import { answerPatch, closeEditor, COMMANDS, Out, patchQuestion, setHookRunner } from "./commands";
import { dehydrate, hydrate, MORE, runExtra, syncModules, watchConflicts } from "./commands-more";
import { allFiles, isFolder } from "./files";
import { at, GIT, PROGRAMS, RUN, save } from "./programs";
import { activeRepo, currentBranch, headId, headTree, joinPath, matchPath, moduleAt, normalize, relativePath, resolve, short } from "./repo";
import { parse, type Simple, type Statement, type Word } from "./syntax";
import { GitError, type Line, type Repo } from "./types";

export interface Result {
  repo: Repo;
  lines: Line[];
  ok: boolean;
  /** Something the page has to do, because the simulator cannot. */
  effect?: { clear: true } | { open: string };
}

function closest(word: string, options: string[]): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  const longer = options.find((o) => word.length > 1 && o.startsWith(word));
  if (longer) return longer;
  const best = options.map((o) => ({ o, d: distance(word, o) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= 2 ? best.o : undefined;
}

/* ---------- git ---------- */

/** Act on the repository around the current folder, which may be a submodule. */
function inRepo<T>(r: Repo, job: (repo: Repo) => T): T {
  const path = r.atHome ? undefined : moduleAt(r);
  if (path === undefined) return job(r);
  const m = r.modules[path];
  Object.assign(m, { commits: r.commits, hosted: r.hosted, clock: r.clock, cwd: r.cwd.slice(path.length + 1) });
  const result = inRepo(m, job);
  Object.assign(r, { commits: m.commits, hosted: m.hosted, clock: m.clock });
  m.cwd = "";
  return result;
}

const TAKES_PATHS = new Set(["add", "rm", "mv", "restore", "checkout", "diff", "log", "show", "blame", "clean", "commit", "reset", "stash", "grep", "ls-files", "check-ignore", "hash-object", "apply", "am"]);
const TAKES_VALUE = /^(-[mnbBcCSGeoL]|--(message|onto|author|grep|source|format|pretty|fixup|squash|max-count))$/;

/** Turn paths typed inside a folder into paths from the top of the project. */
function fromHere(r: Repo, name: string, argv: string[]): string[] {
  if (!TAKES_PATHS.has(name)) return argv;
  const known = [...new Set([...Object.keys(r.work), ...Object.keys(r.index), ...Object.keys(headTree(r))])];
  let after = false;
  let seen = false;
  const out = argv.map((arg, i) => {
    if (arg === "--") after = true;
    if (arg.startsWith("-") || (!after && TAKES_VALUE.test(argv[i - 1] ?? "") && name !== "checkout")) return arg;
    const full = joinPath(r.cwd, arg);
    if (full === undefined) {
      if (arg.startsWith("..") && !arg.includes("...")) throw new GitError(`fatal: ${arg}: '${arg}' is outside repository at '~/${r.dir}'`);
      return arg;
    }
    if (!after && arg !== "." && !arg.startsWith("./") && !arg.startsWith("../") && resolve(r, arg)) return arg;
    if (known.some((p) => matchPath(full || ".", p)) || known.some((p) => matchPath(arg, p)) || name === "mv") {
      seen = true;
      return full || ".";
    }
    return arg;
  });
  if (!seen && r.cwd && ["clean", "grep", "ls-files"].includes(name)) out.push(...(after ? [] : ["--"]), r.cwd);
  return out;
}

function git(r: Repo, argv: string[], out: Out) {
  while (argv[0]?.startsWith("-") && !["--help", "--version", "-h"].includes(argv[0])) {
    const [flag, value, ...rest] = argv;
    if (flag === "-C") {
      const [dir, cwd, home, old] = [r.dir, r.cwd, r.atHome, r.vars.OLDPWD];
      RUN.cd(r, [value ?? ""], out);
      git(r, rest, out);
      RUN.cd(r, [`~/${dir}${cwd ? `/${cwd}` : ""}`], out);
      r.atHome = home;
      r.vars.OLDPWD = old;
      return;
    }
    if (flag === "-c") {
      const [key, ...set] = (value ?? "").split("=");
      const old = r.config[key];
      r.config[key] = set.join("=");
      git(r, rest, out);
      if (old === undefined) delete r.config[key];
      else r.config[key] = old;
      return;
    }
    if (flag !== "--no-pager" && flag !== "-P") throw new GitError(`unknown option: ${flag}\nusage: git [-C <path>] [-c <name>=<value>] <command> [<args>]`);
    argv = argv.slice(1);
  }
  const [name, ...rest] = argv;
  if (!name || name === "help" || name === "--help" || name === "-h") {
    const topic = Object.hasOwn(GIT, rest[0] ?? "") ? GIT[rest[0]] : undefined;
    if (topic) return out.say(`${topic.summary}\n\n  ${topic.usage}`);
    const width = Math.max(...Object.keys(GIT).map((c) => c.length));
    out.say("Everyday commands", "strong");
    for (const [cmd, c] of Object.entries(GIT)) {
      if (cmd === "worktree") out.say("\nWorktrees, patches, search and internals", "strong");
      out.say(`  ${cmd.padEnd(width)}  ${c.summary}`);
    }
    return out.say("\nRun git help <command> to see how one is written.", "dim");
  }
  if (name === "--version" || name === "version") return out.say("git version 2.54.0 (practice terminal)");
  const alias = Object.hasOwn(GIT, name) ? undefined : r.config[`alias.${name}`];
  if (alias !== undefined) {
    const text = alias.startsWith("!") ? alias.slice(1) : `git ${alias}`;
    const nodes = parse(text);
    const last = nodes[nodes.length - 1];
    if (last?.type === "pipe") last.commands[last.commands.length - 1].words.push(...rest.map((t): Word => [{ kind: "text", text: t, quoted: true }]));
    return nested(r, nodes, out);
  }
  const command = Object.hasOwn(GIT, name) ? GIT[name] : undefined;
  if (!command) {
    const guess = closest(name, Object.keys(GIT));
    throw new GitError(
      `git: '${name}' is not a git command. See 'git help'.` + (guess ? `\n\nThe most similar command is\n        ${guess}` : ""),
    );
  }
  if (rest.includes("--help") || rest.includes("-h")) return out.say(`${command.summary}\n\n  ${command.usage}`);
  if (r.atHome) {
    if (command.anywhere && r.initialized && name !== "config") throw new GitError("This practice computer holds one project at a time. Use Restart for an empty one.");
    if (!command.anywhere) throw new GitError("fatal: not a git repository (or any of the parent directories): .git");
    r.atHome = false;
  }
  if (r.cwd === ".git" || r.cwd.startsWith(".git/")) throw new GitError("fatal: this operation must be run in a work tree");
  inRepo(r, (repo) => {
    if (!repo.initialized && !command.anywhere) throw new GitError("fatal: not a git repository (or any of the parent directories): .git");
    if (name === "bisect" && rest[0] === "run") return bisectRun(repo, rest.slice(1), out);
    hydrate(repo);
    const args = fromHere(repo, name, rest);
    if (!runExtra(repo, name, args, out)) command.run(repo, args, out);
    watchConflicts(repo, [name, ...rest], out);
    dehydrate(repo);
  });
  syncModules(r);
}

/** Test one commit after another with a command, until git names the culprit. */
function bisectRun(r: Repo, argv: string[], out: Out) {
  if (!argv.length) throw new GitError("usage: git bisect run <command>");
  if (!r.bisect?.bad || !r.bisect.good.length) throw new GitError("error: bisect run failed: mark one bad and one good commit first");
  const words = argv.map((text): Word => [{ kind: "text", text, quoted: true }]);
  for (let i = 0; i < 50; i++) {
    out.say(`running '${argv.join(" ")}'`);
    const res = execute(r, [{ type: "pipe", joiner: ";", not: false, commands: [{ words, sets: [], redirects: [] }] }], true);
    const step = new Out();
    COMMANDS.bisect.run(r, [res.ok ? "good" : "bad"], step);
    out.add(step.lines);
    if (step.lines.some((l) => l.text.endsWith("is the first bad commit"))) return out.say("bisect found first bad commit");
  }
}

/* ---------- running lines ---------- */

class Exit {
  constructor(public ok: boolean) {}
}

/** Run statements inside a running command and keep their effects. */
function nested(r: Repo, nodes: Statement[], out: Out) {
  const res = execute(r, nodes, true);
  Object.assign(r, res.repo);
  out.add(res.lines);
  out.ok = res.ok;
}

function script(r: Repo, text: string, args: string[], out: Out) {
  const old = r.vars;
  r.vars = { ...old, ...Object.fromEntries(args.map((a, i) => [String(i + 1), a])) };
  const res = execute(r, parse(text), true);
  Object.assign(r, res.repo);
  r.vars = old;
  out.add(res.lines);
  out.ok = res.ok;
}

setHookRunner((r, text, args, out) => {
  const inner = new Out();
  // Hooks start at the top of the project, whatever folder the user is in.
  const cwd = r.cwd;
  r.cwd = "";
  script(r, text, args, inner);
  r.cwd = cwd;
  out.add(inner.lines);
  return inner.ok;
});

function program(r: Repo, argv: string[], out: Out) {
  const [name, ...args] = argv;
  if (name === "git") return git(r, args, out);
  if (name === "exit") throw new Exit(args[0] === undefined || args[0] === "0");
  if (name === "set" || name === "export") return;
  if (name === "sh" || name === "bash" || /^\.\.?\//.test(name)) {
    const [file, ...rest] = name.startsWith(".") ? argv : args;
    if (file === "-c") return nested(r, parse(rest[0] ?? ""), out);
    if (!file) throw new GitError(`usage: ${name} <file>`);
    const inner = new Out();
    inner.stdin = null;
    RUN.cat(r, [file], inner);
    return script(r, inner.lines.map((l) => l.text).join("\n"), rest, out);
  }
  if (name === "xargs") {
    const words = (out.stdin ?? []).join(" ").split(/\s+/).filter(Boolean);
    if (words.length) program(r, [...(args.length ? args : ["echo"]), ...words], out);
    return;
  }
  if (Object.hasOwn(RUN, name)) return RUN[name](r, args, out);
  const guess = Object.hasOwn(GIT, name) ? `git ${name}` : closest(name, PROGRAMS);
  throw new GitError(`${name}: command not found.${guess ? ` Did you mean: ${guess}` : " Type help to see what works here."}`);
}

/** Fill in variables and $(commands). One word can become several. */
function expand(r: Repo, word: Word, ok: boolean, glob: boolean): string[] {
  const out: string[] = [];
  let current: string | null = null;
  for (const p of word) {
    let text = p.text;
    if (p.kind === "var") text = p.text === "?" ? (ok ? "0" : "1") : p.text === "@" ? Object.keys(r.vars).filter((k) => /^\d+$/.test(k)).map((k) => r.vars[k]).join(" ") : (r.vars[p.text] ?? "");
    if (p.kind === "sub") {
      const res = execute(r, parse(p.text), true, true);
      // $( ) runs in a shell of its own: what git stored stays, but folders and variables do not change.
      if (res.repo.dir === r.dir) Object.assign(r, res.repo, { vars: r.vars, cwd: r.cwd, atHome: r.atHome, pending: r.pending });
      const error = res.lines.find((l) => l.tone === "err");
      if (!res.ok && error) throw new GitError(res.lines.map((l) => l.text).join("\n"));
      text = res.lines.map((l) => l.text).join("\n");
    }
    if (p.kind === "text" || p.quoted) {
      current = (current ?? "") + text;
      continue;
    }
    const parts = text.split(/\s+/);
    parts.forEach((part, i) => {
      if (i) {
        if (current) out.push(current);
        current = null;
      }
      if (part) current = (current ?? "") + part;
    });
  }
  if (current !== null) out.push(current);
  if (!glob || word.some((p) => p.quoted) || !out.some((w) => /[*?]/.test(w))) return out;
  return out.flatMap((w) => {
    if (!/[*?]/.test(w) || r.atHome) return [w];
    const hits = at(r, w, (repo, path) => Object.keys(allFiles(repo)).filter((p) => p.split("/").length === path.split("/").length && matchPath(path, p)).map((p) => (repo.dir === r.dir ? relativePath(r.cwd, p) : `../${repo.dir}/${p}`)));
    return hits.length ? hits.sort() : [w];
  });
}

interface Run extends Result {
  /** Set when a script called exit. */
  exit?: boolean;
}

const waiting = (r: Repo) => {
  const a = activeRepo(r);
  return !!(a.editor || a.prompt);
};

function pipeline(repo: Repo, commands: Simple[], before: boolean, piped: boolean): Run {
  const lines: Line[] = [];
  let state = repo;
  let ok = true;
  let effect: Result["effect"];
  let stdin: string[] | null = null;
  for (const [i, cmd] of commands.entries()) {
    const last = i === commands.length - 1;
    const next = structuredClone(state);
    const out = new Out();
    const target = cmd.redirects.find((x) => x.op === ">" || x.op === ">>");
    out.piped = piped || !last || !!target;
    ok = true;
    try {
      const file = (w: Word) => expand(next, w, before, true)[0] ?? "";
      const input = cmd.redirects.find((x) => x.op === "<");
      if (input) {
        const from = new Out();
        RUN.cat(next, [file(input.file)], from);
        stdin = from.lines.map((l) => l.text);
      }
      out.stdin = stdin;
      for (const s of cmd.sets) next.vars[s.name] = expand(next, s.value, before, false).join(" ");
      const isGit = cmd.words[0]?.[0].text === "git";
      const argv = cmd.words.flatMap((w) => expand(next, w, before, !isGit));
      if (argv[0] === "clear") {
        effect = { clear: true };
        lines.length = 0;
      } else if (argv.length) program(next, argv, out);
      if (out.open) effect = { open: out.open };
      const text = out.lines.flatMap((l) => l.text.split("\n"));
      if (target) {
        const name = file(target.file);
        if (name !== "/dev/null") {
          const old = target.op === ">>" ? (at(next, name, (r, p) => allFiles(r)[p] ?? r.hooks[p.slice(11)]?.text) ?? "") : "";
          save(next, name, old + normalize(text.join("\n")));
        }
        out.lines = [];
      }
      if (last) lines.push(...out.lines);
      else stdin = target ? [] : text;
      ok = out.ok;
      state = next;
    } catch (e) {
      if (e instanceof Exit) return { repo: next, lines: [...lines, ...out.lines], ok: e.ok, exit: true };
      if (!(e instanceof GitError)) throw e;
      ok = false;
      stdin = [];
      if (cmd.redirects.some((x) => x.op === "2>")) continue;
      lines.push(...out.lines);
      e.message.split("\n").forEach((text) => lines.push({ text, tone: "err" }));
    }
  }
  return { repo: state, lines, ok, effect };
}

/** Run statements. The input repo is never changed. */
function execute(repo: Repo, nodes: Statement[], before: boolean, piped = false): Run {
  const all: Run = { repo, lines: [], ok: before };
  for (const [i, node] of nodes.entries()) {
    if ((node.joiner === "&&" && !all.ok) || (node.joiner === "||" && all.ok)) continue;
    const take = (res: Run) => {
      if (res.effect && "clear" in res.effect) all.lines = [];
      all.repo = res.repo;
      all.lines.push(...res.lines);
      all.ok = res.ok;
      all.effect = res.effect ?? all.effect;
      all.exit = res.exit;
    };
    if (node.type === "pipe") {
      take(pipeline(all.repo, node.commands, all.ok, piped));
      if (node.not && !all.exit) all.ok = !all.ok;
    } else {
      take(execute(all.repo, node.test, true, piped));
      const branch = all.ok ? node.then : node.other;
      all.ok = true;
      if (!all.exit) take(execute(all.repo, branch, true, piped));
    }
    if (all.exit) return all;
    if (waiting(all.repo)) {
      // The rest of the line runs once the editor closes.
      all.repo = { ...all.repo, pending: [...nodes.slice(i + 1), ...all.repo.pending] };
      return all;
    }
  }
  return all;
}

const refuse = (repo: Repo, message: string): Result => ({
  repo, ok: false, lines: message.split("\n").map((text) => ({ text, tone: "err" })),
});

/** Let git carry on after the editor or a question, then run what was left of the line. */
function resume(repo: Repo, job: (r: Repo, out: Out) => void): Result {
  const next = structuredClone(repo);
  const out = new Out();
  let ok: boolean;
  const lines: Line[] = [];
  try {
    inRepo(next, (r) => {
      job(r, out);
      watchConflicts(r, ["commit"], out);
    });
    syncModules(next);
    ok = out.ok;
    lines.push(...out.lines);
  } catch (e) {
    if (!(e instanceof GitError)) throw e;
    ok = false;
    Object.assign(next, structuredClone(repo));
    inRepo(next, (r) => {
      r.editor = null;
      r.prompt = null;
    });
    lines.push(...out.lines, ...e.message.split("\n").map((text): Line => ({ text, tone: "err" })));
  }
  if (waiting(next) || !next.pending.length) return { repo: next, lines, ok };
  const rest = next.pending;
  next.pending = [];
  const res = execute(next, rest, ok);
  return { ...res, lines: [...lines, ...res.lines] };
}

/** The user closed the editor that git opened. Unsaved closing passes the original text. */
export function finishEdit(repo: Repo, text: string): Result {
  return activeRepo(repo).editor ? resume(repo, (r, out) => closeEditor(r, text, out)) : { repo, lines: [], ok: false };
}

/** Run one terminal line. The input repo is never changed. */
export function run(repo: Repo, input: string): Result {
  const here = activeRepo(repo);
  if (here.editor) return refuse(repo, `Git is waiting for you to close ${here.editor.path} in the editor.`);
  if (here.prompt) return resume(repo, (r, out) => answerPatch(r, input, out));
  try {
    const { repo: next, lines, ok, effect } = execute(repo, parse(input), true);
    return { repo: next, lines, ok, effect };
  } catch (e) {
    if (e instanceof GitError) return refuse(repo, e.message);
    throw e;
  }
}

/** What stands in front of the cursor. */
export function promptOf(repo: Repo): string {
  if (repo.atHome) return "~ $";
  const r = activeRepo(repo);
  if (r.prompt) return patchQuestion(r.prompt);
  const path = `~/${repo.dir}${repo.cwd ? `/${repo.cwd}` : ""}`;
  if (!r.initialized) return `${path} $`;
  const where = currentBranch(r) ?? (headId(r) ? short(headId(r)!) : "?");
  return `${path} (${where}${r.op ? `|${r.op.type.toUpperCase()}` : r.bisect ? "|BISECT" : ""}) $`;
}

/** Tab completion: the full line with its last word completed, or the candidates. */
export function complete(repo: Repo, line: string): { line: string; options: string[] } {
  // Only the command being typed matters, not what came before && or ;
  const words = line.split(/&&|\|\|?|;/).pop()!.trimStart().split(/\s+/);
  const last = words[words.length - 1];
  const r = activeRepo(repo);
  const paths = [...new Set([...Object.keys(allFiles(repo)), ...Object.keys(r.index).map((p) => (r === repo ? p : `${moduleAt(repo)}/${p}`)), ...Object.keys(repo.hooks).map((h) => `.git/hooks/${h}`)])];
  const near = (list: string[]) => list.map((p) => relativePath(repo.cwd, p)).filter((p) => !p.startsWith("..") || last.startsWith(".."));
  const files = near(paths);
  const folders = near([...new Set([...paths.flatMap((p) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))), ...repo.dirs])]
    .filter((d) => d !== repo.cwd && isFolder(repo, d))).map((d) => d + "/");
  const places = [...folders, ...Object.keys(repo.others).map((d) => (repo.atHome ? d : `${"../".repeat(repo.cwd ? repo.cwd.split("/").length + 1 : 1)}${d}`)), ...(repo.atHome ? [repo.dir] : [])];
  const refs = [...Object.keys(r.branches), ...Object.keys(r.remoteRefs), ...Object.keys(r.tags), ...Object.keys(r.remotes)];
  const pool =
    words.length === 1 ? PROGRAMS
    : words[0] === "cd" ? places
    : words[0] !== "git" ? files
    : words.length === 2 ? [...Object.keys(GIT), ...Object.keys(r.config).flatMap((k) => (k.startsWith("alias.") ? [k.slice(6)] : []))]
    : words[1] === "worktree" ? [...refs, ...places, "add", "list", "remove", "prune"]
    : [...refs, ...files];
  let options = [...new Set(pool)].filter((o) => o.startsWith(last)).sort();
  // Everyday commands win over internals: "com" means commit, not commit-tree.
  if (words[0] === "git" && words.length === 2 && last && options.some((o) => o in COMMANDS)) options = options.filter((o) => !(o in MORE));
  if (!options.length) return { line, options };
  let common = options[0];
  while (!options.every((o) => o.startsWith(common))) common = common.slice(0, -1);
  return { line: line.slice(0, line.length - last.length) + common + (options.length === 1 && !common.endsWith("/") ? " " : ""), options };
}
