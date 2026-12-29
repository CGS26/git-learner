import { toLines } from "./diff";
import { COMMANDS, Out } from "./commands";
import { matchPath, normalize } from "./repo";
import { GitError, type Line, type Repo } from "./types";

export interface Result {
  repo: Repo;
  lines: Line[];
  ok: boolean;
  /** Something the page has to do, because the simulator cannot. */
  effect?: { clear: true } | { open: string };
}

type Token = { text: string; quoted: boolean };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let current: Token | null = null;
  let quote = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && /["\\$`]/.test(input[i + 1] ?? "")) current!.text += input[++i];
      else current!.text += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current ??= { text: "", quoted: true };
      current.quoted = true;
    } else if (/\s/.test(ch)) {
      if (current) tokens.push(current);
      current = null;
    } else if (ch === "#" && !current) break;
    else if (/[;&|><]/.test(ch)) {
      if (current) tokens.push(current);
      current = null;
      const pair = input.slice(i, i + 2);
      const op = ["&&", "||", ">>"].includes(pair) ? pair : ch;
      i += op.length - 1;
      tokens.push({ text: op, quoted: false });
    } else {
      current ??= { text: "", quoted: false };
      current.text += ch === "\\" && i + 1 < input.length ? input[++i] : ch;
    }
  }
  if (quote) throw new GitError(`That line has an opening ${quote} but no closing one.`);
  if (current) tokens.push(current);
  return tokens;
}

const isOp = (t: Token, ...ops: string[]) => !t.quoted && ops.includes(t.text);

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

function git(r: Repo, argv: string[], out: Out) {
  const [name, ...rest] = argv;
  if (!name || name === "help" || name === "--help") {
    const topic = COMMANDS[rest[0]];
    if (topic) return out.say(`${topic.summary}\n\n  ${topic.usage}`);
    const width = Math.max(...Object.keys(COMMANDS).map((c) => c.length));
    out.say("Commands this practice terminal understands:\n");
    for (const [cmd, c] of Object.entries(COMMANDS)) out.say(`  ${cmd.padEnd(width)}  ${c.summary}`);
    return out.say("\nRun git help <command> to see how one is written.", "dim");
  }
  if (name === "--version" || name === "version") return out.say("git version 2.54.0 (practice terminal)");
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    const guess = closest(name, Object.keys(COMMANDS));
    throw new GitError(
      `git: '${name}' is not a git command. See 'git help'.` + (guess ? `\n\nThe most similar command is\n        ${guess}` : ""),
    );
  }
  if (rest.includes("--help") || rest.includes("-h")) return out.say(`${command.summary}\n\n  ${command.usage}`);
  if (!r.initialized && !command.anywhere)
    throw new GitError("fatal: not a git repository (or any of the parent directories): .git");
  command.run(r, rest, out);
}

const SHELL: Record<string, string> = {
  ls: "ls [-a]             list files",
  cat: "cat <file>          print a file",
  echo: 'echo "text" > file  write a file (>> adds a line)',
  edit: "edit <file>         open a file in the editor (nano, vim and code work too)",
  touch: "touch <file>        create an empty file",
  rm: "rm <file>           delete a file",
  mv: "mv <from> <to>      rename a file",
  clear: "clear               empty the screen",
  git: "git help            list the git commands",
};

const cleanPath = (p: string) => p.replace(/^(\.\/)+/, "").replace(/\/+$/, "");

function shell(r: Repo, argv: string[], out: Out): Result["effect"] {
  const [name, ...args] = argv;
  const flags = args.filter((a) => a.startsWith("-")).join("");
  const files = args.filter((a) => !a.startsWith("-")).map(cleanPath);
  const expand = (specs: string[], verb: string) =>
    specs.flatMap((s) => {
      const hits = Object.keys(r.work).filter((p) => matchPath(s, p));
      if (!hits.length || s === "" || s === ".") throw new GitError(`${verb}: ${s || "/"}: No such file or directory`);
      return hits;
    });
  switch (name) {
    case "git":
      git(r, args, out);
      return;
    case "help":
      Object.values(SHELL).forEach((l) => out.say(`  ${l}`));
      return;
    case "clear":
      return { clear: true };
    case "pwd":
      return void out.say(`/home/you/${r.dir}`);
    case "ls": {
      const dir = files[0] && files[0] !== "." ? files[0] + "/" : "";
      const names = new Set<string>();
      if (dir && r.work[files[0]] !== undefined) names.add(files[0]);
      for (const p of Object.keys(r.work))
        if (p.startsWith(dir)) {
          const [head, ...more] = p.slice(dir.length).split("/");
          names.add(more.length ? head + "/" : head);
        }
      if (dir && !names.size) throw new GitError(`ls: ${files[0]}: No such file or directory`);
      if (!dir && r.initialized) names.add(".git/");
      const shown = [...names].filter((n) => /a/i.test(flags) || !n.startsWith(".")).sort();
      if (shown.length) out.say(shown.join(flags.includes("l") ? "\n" : "  "));
      return;
    }
    case "cat":
      if (!files.length) throw new GitError("usage: cat <file>");
      for (const f of files) {
        if (r.work[f] === undefined) throw new GitError(`cat: ${f}: No such file or directory`);
        toLines(r.work[f]).forEach((l) => out.say(l));
      }
      return;
    case "echo":
      if (args[0] === "-e") return void out.say(args.slice(1).join(" ").replaceAll("\\n", "\n"));
      return void out.say(args.join(" "));
    case "touch":
      if (!files.length) throw new GitError("usage: touch <file>");
      files.forEach((f) => (r.work[f] ??= ""));
      return;
    case "rm": {
      if (files.includes(".git")) throw new GitError("rm: leaving .git alone. Use the Restart button for a fresh start.");
      if (!files.length) throw new GitError("usage: rm <file>");
      for (const s of files)
        if (r.work[s] === undefined && !/[*?]/.test(s) && !/r/i.test(flags) && Object.keys(r.work).some((p) => p.startsWith(s + "/")))
          throw new GitError(`rm: ${s}: is a directory`);
      expand(files, "rm").forEach((p) => delete r.work[p]);
      return;
    }
    case "mv": {
      const [from, to] = files;
      if (!from || !to) throw new GitError("usage: mv <from> <to>");
      if (r.work[from] === undefined) throw new GitError(`mv: ${from}: No such file or directory`);
      if (from === to) return;
      r.work[to] = r.work[from];
      delete r.work[from];
      return;
    }
    case "mkdir":
      return void out.say("(folders appear here once they hold a file: git does not track empty ones)", "dim");
    case "cd":
      throw new GitError("cd: this practice terminal stays in the project folder. Use paths such as src/app.js.");
    case "edit":
    case "nano":
    case "vim":
    case "vi":
    case "code":
      if (!files[0]) throw new GitError(`usage: ${name} <file>`);
      return { open: files[0] };
    default: {
      const guess = Object.hasOwn(COMMANDS, name) ? `git ${name}` : closest(name, Object.keys(SHELL));
      throw new GitError(`${name}: command not found.${guess ? ` Did you mean: ${guess}` : " Type help to see what works here."}`);
    }
  }
}

/** Run one terminal line. The input repo is never changed. */
export function run(repo: Repo, input: string): Result {
  const lines: Line[] = [];
  let state = repo;
  let ok = true;
  let effect: Result["effect"];
  let tokens: Token[];
  try {
    tokens = tokenize(input);
    if (tokens.some((t) => isOp(t, "|", "<", "&")))
      throw new GitError("This practice terminal has no pipes. It does understand &&, ; and > file.");
  } catch (e) {
    if (!(e instanceof GitError)) throw e;
    return { repo, ok: false, lines: e.message.split("\n").map((text) => ({ text, tone: "err" })) };
  }
  let start = 0;
  let joiner = ";";
  while (start < tokens.length) {
    let end = start;
    while (end < tokens.length && !isOp(tokens[end], "&&", "||", ";")) end++;
    const part = tokens.slice(start, end);
    const skip = (joiner === "&&" && !ok) || (joiner === "||" && ok);
    joiner = tokens[end]?.text ?? "";
    start = end + 1;
    if (skip || !part.length) continue;

    const next = structuredClone(state);
    const out = new Out();
    try {
      const at = part.findIndex((t) => isOp(t, ">", ">>"));
      const argv = (at < 0 ? part : part.filter((_, i) => i !== at && i !== at + 1)).map((t) => t.text);
      if (!argv.length) throw new GitError("Nothing to run before the > sign.");
      const result = shell(next, argv, out);
      if (result) effect = result;
      if (at >= 0) {
        const file = cleanPath(part[at + 1]?.text ?? "");
        if (!file) throw new GitError("Name a file after the > sign.");
        const text = normalize(out.lines.map((l) => l.text).join("\n"));
        next.work[file] = part[at].text === ">>" ? (next.work[file] ?? "") + text : text;
        out.lines = [];
      }
      state = next;
      ok = out.ok;
      lines.push(...out.lines);
    } catch (e) {
      if (!(e instanceof GitError)) throw e;
      ok = false;
      lines.push(...out.lines);
      e.message.split("\n").forEach((text) => lines.push({ text, tone: "err" }));
    }
  }
  return { repo: state, lines, ok, effect };
}

/** Tab completion: the full line with its last word completed, or the candidates. */
export function complete(r: Repo, line: string): { line: string; options: string[] } {
  // Only the command being typed matters, not what came before && or ;
  const words = line.split(/&&|;/).pop()!.trimStart().split(/\s+/);
  const last = words[words.length - 1];
  const files = Object.keys(r.work).concat(Object.keys(r.index));
  const refs = [...Object.keys(r.branches), ...Object.keys(r.remoteRefs), ...Object.keys(r.tags), ...Object.keys(r.remotes)];
  const pool =
    words.length === 1 ? Object.keys(SHELL)
    : words[0] !== "git" ? files
    : words.length === 2 ? Object.keys(COMMANDS)
    : [...refs, ...files];
  const options = [...new Set(pool)].filter((o) => o.startsWith(last)).sort();
  if (!options.length) return { line, options };
  let common = options[0];
  while (!options.every((o) => o.startsWith(common))) common = common.slice(0, -1);
  return { line: line.slice(0, line.length - last.length) + common + (options.length === 1 ? " " : ""), options };
}
