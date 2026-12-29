import { answerPatch, closeEditor, COMMANDS, Out, patchQuestion, setCommandRunner, setHookRunner, untuck } from "./commands";
import { dehydrate, hydrate, MORE, runExtra, syncModules, watchConflicts } from "./commands-more";
import { allFiles, isFolder } from "./files";
import { at, GIT, PROGRAMS, RUN, save } from "./programs";
import { activeRepo, currentBranch, enterWorktree, headId, headTree, joinPath, matchPath, moduleAt, normalize, relativePath, resolve, short } from "./repo";
import { parse, sum, type Compound, type Piece, type Stage, type Statement, type Word } from "./syntax";
import { GitError, type Job, type Line, type Repo } from "./types";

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

const TAKES_PATHS = new Set(["add", "rm", "mv", "restore", "checkout", "diff", "log", "show", "blame", "clean", "commit", "reset", "stash", "grep", "ls-files", "check-ignore", "hash-object", "apply", "am", "stage", "checkout-index", "whatchanged"]);
const TAKES_VALUE = /^(-[mnbBcCSGeoLU]|--(message|onto|author|grep|source|format|pretty|fixup|squash|max-count|since|until|after|before|date|exclude))$/;

/** Commands that only talk less with -q. For the others -q means something of its own. */
const CHATTY = new Set(["init", "clone", "commit", "add", "switch", "checkout", "restore", "reset", "merge", "rebase", "cherry-pick", "revert", "stash", "fetch", "pull", "push", "rm", "mv", "clean", "am", "gc", "submodule", "worktree", "format-patch", "branch", "tag", "notes", "bundle", "check-ignore", "maintenance", "repack", "read-tree"]);
/** Options about colors and progress bars, which change nothing here. */
const COSMETIC = /^--(no-)?(color(=\w+)?|progress|ext-diff|textconv|column(=\w+)?)$/;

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
      if (cmd === "archive") out.say("\nWhole repositories, rewriting history and scripts", "strong");
      out.say(`  ${cmd.padEnd(width)}  ${c.summary}`);
    }
    return out.say("\nRun git help <command> to see how one is written.", "dim");
  }
  if (name === "--version" || name === "version") return out.say("git version 2.54.0 (practice terminal)");
  const alias = Object.hasOwn(GIT, name) ? undefined : r.config[`alias.${name}`];
  if (alias !== undefined) {
    const nodes = parse(alias.startsWith("!") ? alias.slice(1) : `git ${alias}`);
    const last = nodes[nodes.length - 1];
    const stage = last?.type === "pipe" ? last.stages[last.stages.length - 1] : undefined;
    if (stage && "words" in stage) stage.words.push(...text(rest));
    return void nested(r, nodes, out);
  }
  const known = Object.hasOwn(GIT, name) ? GIT[name] : undefined;
  if (!known) {
    const guess = closest(name, Object.keys(GIT));
    throw new GitError(
      `git: '${name}' is not a git command. See 'git help'.` + (guess ? `\n\nThe most similar command is\n        ${guess}` : ""),
    );
  }
  if (rest.includes("--help") || (rest.length === 1 && rest[0] === "-h")) return out.say(`${known.summary}\n\n  ${known.usage}`);
  if (r.atHome) {
    if (known.anywhere && r.initialized && name !== "config") throw new GitError("This practice computer holds one project at a time. Use Restart for an empty one.");
    if (!known.anywhere) throw new GitError("fatal: not a git repository (or any of the parent directories): .git");
    r.atHome = false;
  }
  if (r.cwd === ".git" || r.cwd.startsWith(".git/")) throw new GitError("fatal: this operation must be run in a work tree");
  const end = rest.includes("--") ? rest.indexOf("--") : rest.length;
  const isQuiet = (a: string, i: number) => i < end && CHATTY.has(name) && (a === "-q" || a === "--quiet");
  if (name === "commit" && rest.some((a, i) => i < end && (a === "-p" || a === "--patch" || a === "--interactive"))) {
    const others = rest.filter((a) => a !== "-p" && a !== "--patch" && a !== "--interactive");
    return void nested(r, [command("git", "add", "-p"), command("git", "commit", ...others)], out);
  }
  const quiet = rest.some(isQuiet);
  const before = out.lines.length;
  const typed = rest.filter((a, i) => !isQuiet(a, i) && !(i < end && COSMETIC.test(a)));
  inRepo(r, (repo) => {
    if (!repo.initialized && !known.anywhere) throw new GitError("fatal: not a git repository (or any of the parent directories): .git");
    if (name === "bisect" && rest[0] === "run") return bisectRun(repo, rest.slice(1), out);
    hydrate(repo);
    const args = fromHere(repo, name, typed);
    asPerson(repo, r.vars, () => {
      if (!runExtra(repo, name, args, out)) known.run(repo, args, out);
    });
    untuck(repo, out);
    watchConflicts(repo, [name, ...rest], out);
    dehydrate(repo);
  });
  syncModules(r);
  if (quiet) out.lines = [...out.lines.slice(0, before), ...out.lines.slice(before).filter((l) => l.tone === "err")];
}

/** GIT_AUTHOR_NAME and GIT_AUTHOR_EMAIL beat the settings. */
function asPerson(repo: Repo, vars: Record<string, string>, job: () => void) {
  const { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email } = vars;
  if (!name && !email) return job();
  const old = repo.config;
  repo.config = { ...old, ...(name && { "user.name": name }), ...(email && { "user.email": email }) };
  job();
  repo.config = old;
}

/** Test one commit after another with a command, until git names the culprit. */
function bisectRun(r: Repo, argv: string[], out: Out) {
  if (!argv.length) throw new GitError("usage: git bisect run <command>");
  if (!r.bisect?.bad || !r.bisect.good.length) throw new GitError("error: bisect run failed: mark one bad and one good commit first");
  for (let i = 0; i < 50; i++) {
    out.say(`running '${argv.join(" ")}'`);
    const res = execute(r, [command(...argv)], true);
    const step = new Out();
    COMMANDS.bisect.run(r, [res.ok ? "good" : "bad"], step);
    out.add(step.lines);
    if (step.lines.some((l) => l.text.endsWith("is the first bad commit"))) return out.say("bisect found first bad commit");
  }
}

/* ---------- running lines ---------- */

/** break, continue, return and exit: leave what is running, up to the right place. */
class Leave {
  constructor(public kind: "break" | "continue" | "return" | "exit", public ok: boolean, public levels = 1) {}
}

interface Run extends Result {
  leave?: Leave;
}

const text = (words: string[]): Word[] => words.map((t) => [{ kind: "text", text: t, quoted: true }]);
const command = (...words: string[]): Statement => ({ type: "pipe", joiner: ";", not: false, stages: [{ words: text(words), sets: [], redirects: [] }] });

/** Loops share one budget for each typed line, so a mistake cannot freeze the page. */
const ROUNDS = 500;
let rounds = 0;

/** Run statements inside a running command and keep their effects. */
function nested(r: Repo, nodes: Statement[], out: Out) {
  const res = execute(r, nodes, true, out.piped, out.stdin);
  Object.assign(r, res.repo);
  out.add(res.lines);
  out.ok = res.ok;
  return res.leave;
}

function script(r: Repo, body: string, args: string[], out: Out) {
  nested(r, [{ type: "group", joiner: ";", body: parse(body), sub: false, args }], out);
}

setHookRunner((r, body, args, out) => {
  const inner = new Out();
  // Hooks start at the top of the project, whatever folder the user is in.
  const cwd = r.cwd;
  r.cwd = "";
  script(r, body, args, inner);
  r.cwd = cwd;
  out.add(inner.lines);
  return inner.ok;
});

/** What git rebase --exec and git submodule foreach run. */
setCommandRunner((r, line, out) => {
  const inner = new Out();
  inner.stdin = out.stdin;
  nested(r, parse(line), inner);
  out.add(inner.lines);
  return inner.ok;
});

type Place = Pick<Repo, "dir" | "cwd" | "atHome" | "vars" | "funcs">;
const placeOf = ({ dir, cwd, atHome, vars, funcs }: Repo): Place => ({ dir, cwd, atHome, vars, funcs });

/** A shell of its own, such as ( ) or $( ), cannot move the one around it or change its variables. */
function goTo(r: Repo, place: Place) {
  if (place.dir === r.dir || r.others[place.dir]) {
    enterWorktree(r, place.dir);
    Object.assign(r, place, { vars: { ...place.vars } });
  } else Object.assign(r, { vars: { ...place.vars }, funcs: place.funcs });
}

/* ---------- background jobs ---------- */

/** Lines a job with a sleep in it keeps running for, unless somebody waits. */
const SLEEPS = 3;

const jobLine = (r: Repo, job: Job, state: string) => `[${job.id}]${job.id === r.jobs[r.jobs.length - 1]?.id ? "+" : "-"}  ${state.padEnd(22)}  ${job.text}`;

/** The work of a job happens here, in the folder it was started from. */
function finishJob(r: Repo, job: Job, out: Out) {
  const label = (state: string) => jobLine(r, job, state);
  const back = placeOf(r);
  const next = structuredClone(r);
  goTo(next, job);
  const res = execute(next, job.body, true);
  let state = res.ok ? "Done" : "Exit 1";
  if (waiting(res.repo)) {
    out.say("error: git needs an editor, and a background job cannot open one", "err");
    state = "Exit 1";
  } else {
    goTo(res.repo, back);
    Object.assign(r, res.repo);
    out.add(res.lines);
  }
  out.say(label(state), "dim");
  r.jobs = r.jobs.filter((j) => j.id !== job.id);
  return state === "Done";
}

const pickJob = (r: Repo, typed = "%+", who: string) => {
  const id = /^%[+%]?$/.test(typed) ? r.jobs[r.jobs.length - 1]?.id : typed.startsWith("%") ? Number(typed.slice(1)) : r.jobs.find((j) => String(j.pid) === typed)?.id;
  const job = r.jobs.find((j) => j.id === id);
  if (!job) throw new GitError(`${who}: ${typed === "%+" ? "current" : typed}: no such job`);
  return job;
};

/** Jobs end by themselves once the line they started on is over. */
function settle(res: Run): Run {
  if (!res.repo.jobs.length || waiting(res.repo)) return res;
  const repo = structuredClone(res.repo);
  const out = new Out();
  for (const job of [...repo.jobs]) if (--job.left <= 0) finishJob(repo, job, out);
  return { ...res, repo, lines: [...res.lines, ...out.lines] };
}

const BUILT_IN: Record<string, (r: Repo, args: string[], out: Out) => void> = {
  jobs: (r, _args, out) => r.jobs.forEach((j) => out.say(`${jobLine(r, j, "Running")} &`)),
  wait(r, args, out) {
    const list = args.length ? args.map((a) => pickJob(r, a, "wait")) : [...r.jobs];
    for (const job of list) {
      const ok = finishJob(r, job, out);
      if (args.length) out.ok = ok;
    }
  },
  fg(r, args, out) {
    const job = pickJob(r, args[0], "fg");
    out.say(job.text);
    const inner = new Out();
    out.ok = finishJob(r, job, inner);
    out.add(inner.lines.slice(0, -1));
  },
  bg(r, args, out) {
    out.say(`bg: job ${pickJob(r, args[0], "bg").id} already in background`);
  },
  kill(r, args, out) {
    const names = args.filter((a) => !a.startsWith("-"));
    if (!names.length) throw new GitError("usage: kill %<job>");
    for (const name of names) {
      const job = pickJob(r, name, "kill");
      out.say(jobLine(r, job, "Terminated"), "dim");
      r.jobs = r.jobs.filter((j) => j !== job);
    }
  },
  sleep(_r, args) {
    if (!/^[\d.]+[smh]?$/.test(args[0] ?? "")) throw new GitError("usage: sleep <seconds>");
  },
  read(r, args, out) {
    const names = args.filter((a) => !a.startsWith("-"));
    if (!out.stdin) throw new GitError("read: send it lines with a pipe: git branch | while read name; do echo $name; done");
    const line = out.stdin.shift();
    out.ok = line !== undefined;
    const parts = (line ?? "").trim().split(/\s+/);
    if (!names.length) names.push("REPLY");
    names.forEach((n, i) => (r.vars[n] = i === names.length - 1 ? (i ? parts.slice(i).join(" ") : r.vars.IFS === "" ? (line ?? "") : (line ?? "").trim()) : (parts[i] ?? "")));
  },
  let(r, args, out) {
    out.ok = args.map((a) => sum(a, r.vars)).pop() !== 0;
  },
  export: (r, args) => assign(r, args),
  local: (r, args) => assign(r, args),
  unset: (r, args) => args.forEach((a) => delete r.vars[a]),
  shift(r, args) {
    const rest = positional(r).slice(Number(args[0] ?? 1));
    setPositional(r, rest);
  },
  set() {},
  ":"() {},
  break: (_r, args) => {
    throw new Leave("break", true, Number(args[0] ?? 1));
  },
  continue: (_r, args) => {
    throw new Leave("continue", true, Number(args[0] ?? 1));
  },
  return: (_r, args) => {
    throw new Leave("return", !Number(args[0] ?? 0));
  },
  exit: (_r, args) => {
    throw new Leave("exit", !Number(args[0] ?? 0));
  },
};

function assign(r: Repo, args: string[]) {
  for (const a of args) {
    const set = /^([A-Za-z_]\w*)=([^]*)$/.exec(a);
    if (set) r.vars[set[1]] = set[2];
  }
}

const positional = (r: Repo) => Object.keys(r.vars).filter((k) => /^[1-9]\d*$/.test(k)).map((k) => r.vars[k]);
function setPositional(r: Repo, args: string[]) {
  r.vars = { ...Object.fromEntries(Object.entries(r.vars).filter(([k]) => !/^\d+$/.test(k))), ...Object.fromEntries(args.map((a, i) => [String(i + 1), a])) };
}

function program(r: Repo, argv: string[], out: Out) {
  const [name, ...args] = argv;
  if (Object.hasOwn(r.funcs, name)) {
    const leave = nested(r, [{ type: "group", joiner: ";", body: r.funcs[name], sub: false, args }], out);
    if (leave) throw leave;
    return;
  }
  if (name === "git") {
    git(r, args, out);
    return autoEdit(r, out);
  }
  if (Object.hasOwn(BUILT_IN, name)) return BUILT_IN[name](r, args, out);
  if (name === "eval") return void nested(r, parse(args.join(" ")), out);
  if (name === "sh" || name === "bash" || name === "zsh" || /^\.{0,2}\//.test(name)) {
    const [file, ...rest] = /^[.\/]/.test(name) ? argv : args.filter((a, i) => i || !/^-[ex]+$/.test(a));
    if (file === "-c") return script(r, rest[0] ?? "", rest.slice(2), out);
    if (!file) throw new GitError(`usage: ${name} <file>`);
    const inner = new Out();
    RUN.cat(r, [file], inner);
    return script(r, inner.lines.map((l) => l.text).join("\n"), rest, out);
  }
  if (name === "xargs") {
    const lines = (out.stdin ?? []).splice(0).filter((l) => l.trim());
    let words = lines.join(" ").split(/\s+/).filter(Boolean);
    let [size, slot] = [Infinity, ""];
    while (args[0]?.startsWith("-")) {
      const flag = args.shift()!;
      if (/^-[nLP]/.test(flag)) {
        const n = Number(flag.slice(2) || args.shift());
        if (flag[1] !== "P") size = n;
      } else if (flag.startsWith("-I")) {
        slot = flag.slice(2) || args.shift() || "{}";
        [size, words] = [1, lines.map((l) => l.trim())];
      } else if (!/^-(r|t|0)$/.test(flag)) throw new GitError(`xargs: this terminal knows -n, -I and -r, not ${flag}`);
    }
    const base = args.length ? args : ["echo"];
    if (size !== Infinity && !(size > 0)) throw new GitError("xargs: -n needs a number above 0");
    let ok = true;
    for (let i = 0; i < words.length; i += size) {
      const part = words.slice(i, i + size);
      nested(r, [command(...(slot ? base.map((b) => b.replaceAll(slot, part[0])) : [...base, ...part]))], out);
      ok &&= out.ok;
      if (size === Infinity) break;
    }
    out.ok = ok;
    return;
  }
  if (Object.hasOwn(RUN, name)) return RUN[name](r, args, out);
  const guess = Object.hasOwn(GIT, name) ? `git ${name}` : closest(name, PROGRAMS);
  throw new GitError(`${name}: command not found.${guess ? ` Did you mean: ${guess}` : " Type help to see what works here."}`);
}

/** GIT_EDITOR=true and the like: a program answers in place of the person. */
function autoEdit(r: Repo, out: Out) {
  for (let i = 0; i < 50; i++) {
    const { editor } = activeRepo(r);
    if (!editor) return;
    const list = editor.resume.type === "todo" && (r.vars.GIT_SEQUENCE_EDITOR ?? r.config["sequence.editor"]);
    const by = (list || (r.vars.GIT_EDITOR ?? r.config["core.editor"] ?? r.vars.EDITOR) || "").trim();
    let saved = editor.text;
    if (by.startsWith("sed ")) {
      const inner = new Out();
      inner.stdin = editor.text.split("\n");
      nested(r, parse(by.replace(/ -i(\.\w+| (''|""))?(?= )/, "")), inner);
      saved = inner.lines.map((l) => l.text).join("\n");
    } else if (by !== "true" && by !== ":" && by !== "cat") return;
    inRepo(r, (repo) => {
      closeEditor(repo, saved, out);
      untuck(repo, out);
      watchConflicts(repo, ["commit"], out);
    });
    syncModules(r);
  }
}

/** file{1..3}.txt and {a,b}.txt. */
function braces(word: Word): Word[] {
  for (const [i, p] of word.entries()) {
    if (p.kind !== "text" || p.quoted) continue;
    const hit = /\{(?:(-?\d+)\.\.(-?\d+)|([^{}]*,[^{}]*))\}/.exec(p.text);
    if (!hit) continue;
    const [from, to] = [Number(hit[1]), Number(hit[2])];
    if (Math.abs(to - from) > ROUNDS) throw new GitError(`${hit[0]} is too long for this terminal`);
    const options = hit[3]?.split(",") ?? Array.from({ length: Math.abs(to - from) + 1 }, (_, n) => String(from + (to < from ? -n : n)));
    const piece = (t: string): Word => (t ? [{ ...p, text: t }] : []);
    return options.flatMap((o) => braces([...word.slice(0, i), ...piece(p.text.slice(0, hit.index) + o), ...piece(p.text.slice(hit.index + hit[0].length)), ...word.slice(i + 1)]));
  }
  return [word];
}

/** ${name:-text}, ${name#text} and ${name%text}. */
function changed(value: string, { op, by }: { op: string; by: string }): string {
  if (op === ":-") return value || by;
  const cuts = Array.from({ length: value.length + 1 }, (_, n) => n);
  const fits = (part: string) => new RegExp(`^${by.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "s").test(part);
  if (op.startsWith("#")) {
    const cut = (op === "##" ? cuts.reverse() : cuts).find((n) => fits(value.slice(0, n)));
    return value.slice(cut ?? 0);
  }
  const cut = (op === "%" ? cuts.reverse() : cuts).find((n) => fits(value.slice(n)));
  return value.slice(0, cut ?? value.length);
}

function variable(r: Repo, p: Piece, ok: boolean): string {
  const special: Record<string, () => string> = {
    "?": () => (ok ? "0" : "1"), "@": () => positional(r).join(" "), "*": () => positional(r).join(" "), "#": () => String(positional(r).length), "!": () => r.vars["!"] ?? "",
  };
  const value = special[p.text]?.() ?? r.vars[p.text] ?? "";
  return p.change ? changed(value, p.change) : value;
}

/** Fill in variables and $(commands). One word can become several. */
function expand(r: Repo, word: Word, ok: boolean, glob: boolean): string[] {
  if (word.length === 1 && word[0].kind === "var" && word[0].text === "@") return positional(r);
  const out: string[] = [];
  let current: string | null = null;
  for (const p of word) {
    let text = p.text;
    if (p.kind === "var") text = variable(r, p, ok);
    // $( ) runs first, so its answer can be part of a sum.
    if (p.kind === "math") text = String(sum(p.text.replace(/\$\(([^()]*)\)/g, (_, cmd: string) => output(r, cmd, true)).replace(/\$\{?(\w+)\}?/g, (_, n: string) => r.vars[n] ?? "0"), r.vars));
    if (p.kind === "sub") text = output(r, p.text, false);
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

/** What a command inside $( ) prints. What git stored stays; folders and variables do not change. */
function output(r: Repo, cmd: string, quiet: boolean): string {
  const res = execute(r, [{ type: "group", joiner: ";", sub: true, body: parse(cmd) }], true, true);
  if (!waiting(res.repo)) Object.assign(r, res.repo);
  const error = res.lines.find((l) => l.tone === "err");
  if (!res.ok && error && !quiet) throw new GitError(res.lines.map((l) => l.text).join("\n"));
  return res.lines.map((l) => l.text).join("\n");
}

const words = (r: Repo, list: Word[], ok: boolean, glob: boolean) => list.flatMap(braces).flatMap((w) => expand(r, w, ok, glob));

const waiting = (r: Repo) => {
  const a = activeRepo(r);
  return !!(a.editor || a.prompt);
};

function pipeline(repo: Repo, stages: Stage[], before: boolean, piped: boolean, input: string[] | null): Run {
  const lines: Line[] = [];
  const home = placeOf(repo);
  let state = repo;
  let ok = true;
  let effect: Result["effect"];
  let leave: Leave | undefined;
  let stdin = input;
  for (const [i, stage] of stages.entries()) {
    const last = i === stages.length - 1;
    let next = structuredClone(state);
    const out = new Out();
    const target = stage.redirects.find((x) => x.op === ">" || x.op === ">>");
    const merged = stage.redirects.some((x) => x.op === "2>&1");
    const muted = stage.redirects.some((x) => x.op === "2>");
    let name = "";
    let errors: string[] = [];
    out.piped = piped || !last || !!target;
    const file = (w: Word) => expand(next, w, before, true)[0] ?? "";
    const attempt = (job: () => void) => {
      try {
        job();
      } catch (e) {
        if (e instanceof Leave) {
          leave = e;
          ok = e.ok;
          return;
        }
        if (!(e instanceof GitError)) throw e;
        ok = false;
        next = structuredClone(state);
        errors = e.message.split("\n");
      }
    };
    attempt(() => {
      const from = stage.redirects.find((x) => x.op === "<" || x.op === "<<<");
      if (from?.op === "<") {
        const read = new Out();
        if (file(from.file) !== "/dev/null") RUN.cat(next, [file(from.file)], read);
        stdin = read.lines.map((l) => l.text);
      } else if (from) stdin = expand(next, from.file, before, false).join(" ").split("\n");
      if (target) name = file(target.file);
      out.stdin = stdin;
      if ("body" in stage) {
        const res = execute(next, [stage.body], before, out.piped, stdin);
        next = res.repo;
        out.add(muted ? res.lines.filter((l) => l.tone !== "err") : res.lines);
        effect = res.effect ?? effect;
        leave = res.leave;
        out.ok = res.ok;
      } else {
        const old = { ...next.vars };
        for (const s of stage.sets) {
          const value = expand(next, s.value, before, false).join(" ");
          next.vars[s.name] = value;
        }
        const isGit = stage.words[0]?.[0].text === "git";
        const argv = words(next, stage.words, before, !isGit);
        if (argv[0] === "clear") {
          effect = { clear: true };
          lines.length = 0;
        } else if (argv.length) {
          program(next, argv, out);
          // NAME=value in front of a command counts for that command only.
          for (const s of stage.sets) {
            if (s.name in old) next.vars[s.name] = old[s.name];
            else delete next.vars[s.name];
          }
        }
        if (out.open) effect = { open: out.open };
      }
      ok = out.ok;
    });
    if (merged) out.add(errors.splice(0).map((t) => ({ text: t, tone: last && !target ? "err" : undefined })));
    const shown = out.lines.flatMap((l) => l.text.split("\n"));
    if (target && name) {
      if (name !== "/dev/null")
        attempt(() => {
          const old = target.op === ">>" ? (at(next, name, (r, p) => allFiles(r)[p] ?? r.hooks[p.slice(11)]?.text) ?? "") : "";
          save(next, name, old + normalize(shown.join("\n")));
        });
      out.lines = [];
    }
    state = next;
    if (last) lines.push(...out.lines);
    else stdin = target ? [] : shown;
    if (stages.length > 1) {
      // Every part of a pipe has a shell of its own.
      state = structuredClone(state);
      goTo(state, home);
    }
    if (!muted) errors.forEach((t) => lines.push({ text: t, tone: "err" }));
    if (leave) return { repo: state, lines: last ? lines : [...lines, ...out.lines], ok, effect, leave: stages.length > 1 ? undefined : leave };
  }
  return { repo: state, lines, ok, effect };
}

/** Loops, conditions, groups and jobs. */
function compound(repo: Repo, node: Compound, before: boolean, piped: boolean, stdin: string[] | null): Run {
  const all: Run = { repo, lines: [], ok: before };
  const go = (nodes: Statement[], ok = all.ok, input = stdin) => {
    const res = execute(all.repo, nodes, ok, piped, input);
    if (res.effect && "clear" in res.effect) all.lines = [];
    all.lines.push(...res.lines);
    Object.assign(all, { repo: res.repo, ok: res.ok, effect: res.effect ?? all.effect, leave: res.leave });
    return !res.leave && !waiting(res.repo);
  };
  /** Git's editor is open. Say what has to run once it closes. */
  const later = (...nodes: Statement[]) => {
    if (waiting(all.repo) && !all.leave) all.repo = { ...all.repo, pending: nodes };
    return all;
  };
  const left = () => all.repo.pending;
  switch (node.type) {
    case "if": {
      if (!go(node.test)) return later(...left(), { ...node, joiner: ";", test: [] });
      const branch = all.ok ? node.then : node.other;
      if (!branch.length) all.ok = true;
      go(branch);
      return all;
    }
    case "case": {
      all.repo = structuredClone(repo);
      const word = expand(all.repo, node.word, before, false).join(" ");
      all.ok = true;
      const arm = node.arms.find((a) => a.patterns.some((p) => expand(all.repo, p, before, false).some((t) => changed(word, { op: "##", by: t }) === "" && (word || !t))));
      if (arm) go(arm.body);
      return all;
    }
    case "function":
      return { ...all, repo: { ...repo, funcs: { ...repo.funcs, [node.name]: node.body } }, ok: true };
    case "job": {
      const id = Math.max(0, ...repo.jobs.map((j) => j.id)) + 1;
      const pid = 4200 + (repo.vars["!"] ? Number(repo.vars["!"]) - 4200 : 0) + 1;
      const slow = /\bsleep\s/.test(node.text);
      const job: Job = { ...placeOf(repo), id, pid, text: node.text, body: node.body, left: slow ? SLEEPS + 1 : 1 };
      if (!piped) all.lines.push({ text: `[${id}] ${pid}`, tone: "dim" });
      return { ...all, repo: { ...repo, vars: { ...repo.vars, "!": String(pid) }, jobs: [...repo.jobs, job] }, ok: true };
    }
    case "group": {
      const input = node.input ?? stdin;
      const home = placeOf(repo);
      if (node.args) {
        all.repo = structuredClone(repo);
        setPositional(all.repo, node.args);
      }
      const done = go(node.body, before, input);
      if (!done && !all.leave) return later({ ...node, joiner: ";", body: left(), ...(input && { input: [...input] }) });
      all.repo = structuredClone(all.repo);
      if (node.sub) goTo(all.repo, home);
      else if (node.args) setPositional(all.repo, Object.keys(home.vars).filter((k) => /^\d+$/.test(k)).map((k) => home.vars[k]));
      if (all.leave && (node.sub || (node.args && all.leave.kind === "return"))) all.leave = undefined;
      return all;
    }
  }
  // Loops.
  let items: string[] = [];
  let { first } = node;
  if (node.type === "for") {
    all.repo = structuredClone(repo);
    items = words(all.repo, node.items, before, true);
  }
  for (let ok = true; ; ) {
    if (!first) {
      if (node.type === "for") {
        if (!items.length) return { ...all, ok };
        all.repo = { ...all.repo, vars: { ...all.repo.vars, [node.name]: items.shift()! } };
      } else {
        if (!go(node.test)) return all.leave ? all : later(...left(), { ...node, joiner: ";" });
        if (all.ok === node.until) return { ...all, ok };
      }
      if (++rounds > ROUNDS) throw new GitError(`Stopped: this loop went round ${ROUNDS} times without ending. In a real terminal, press Ctrl+C.`);
    }
    go(first ?? node.body);
    first = undefined;
    ok = all.ok;
    const { leave } = all;
    if (leave) {
      if (leave.kind !== "break" && leave.kind !== "continue") return all;
      all.leave = undefined;
      all.ok = ok = true;
      if (leave.levels > 1) return { ...all, leave: new Leave(leave.kind, true, leave.levels - 1) };
      if (leave.kind === "break") return all;
    }
    if (waiting(all.repo)) {
      const rest: Statement = node.type === "for" ? { ...node, joiner: ";", items: text(items), first: left() } : { ...node, joiner: ";", first: left() };
      return later(stdin ? { type: "group", joiner: ";", sub: false, input: [...stdin], body: [rest] } : rest);
    }
    if (node.type === "while" && node.step.length) go(node.step);
  }
}

/** Run statements. The input repo is never changed. */
function execute(repo: Repo, nodes: Statement[], before: boolean, piped = false, stdin: string[] | null = null): Run {
  const all: Run = { repo, lines: [], ok: before };
  for (const [i, node] of nodes.entries()) {
    if ((node.joiner === "&&" && !all.ok) || (node.joiner === "||" && all.ok)) continue;
    let res: Run;
    try {
      res = node.type === "pipe" ? pipeline(all.repo, node.stages, all.ok, piped, stdin) : compound(all.repo, node, all.ok, piped, stdin);
    } catch (e) {
      if (!(e instanceof GitError)) throw e;
      res = { repo: all.repo, ok: false, lines: e.message.split("\n").map((t) => ({ text: t, tone: "err" })), leave: rounds > ROUNDS ? new Leave("exit", false) : undefined };
    }
    if (res.effect && "clear" in res.effect) all.lines = [];
    all.lines.push(...res.lines);
    Object.assign(all, { repo: res.repo, ok: node.type === "pipe" && node.not ? !res.ok : res.ok, effect: res.effect ?? all.effect, leave: res.leave });
    if (all.leave) return all;
    if (waiting(all.repo)) {
      // The rest of the line runs once the editor closes, after what is left inside this statement.
      all.repo = { ...all.repo, pending: [...all.repo.pending, ...nodes.slice(i + 1)] };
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
  rounds = 0;
  const next = structuredClone(repo);
  const out = new Out();
  let ok: boolean;
  const lines: Line[] = [];
  try {
    inRepo(next, (r) => {
      job(r, out);
      untuck(r, out);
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
  if (waiting(next)) return { repo: next, lines, ok };
  const rest = next.pending;
  next.pending = [];
  const res = settle(execute(next, rest, ok));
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
    rounds = 0;
    const { repo: next, lines, ok, effect } = settle(execute(repo, parse(input), true));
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
