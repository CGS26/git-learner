import { toLines } from "./diff";
import { COMMANDS, Out } from "./commands";
import { MORE } from "./commands-more";
import { openArchive, RARE } from "./commands-rare";
import { allFiles, deleteFile, isFolder, locate, readFile, writeFile } from "./files";
import { toPattern } from "./history";
import { enterWorktree, normalize } from "./repo";
import { GitError, type Repo } from "./types";

export const HELP: [string, string, string][] = [
  ["Moving around", "ls", "ls [-a] [<folder>]   list files"],
  ["Moving around", "cd", "cd <folder>          enter a folder (cd .. goes up, cd - goes back)"],
  ["Moving around", "pwd", "pwd                  print the current folder"],
  ["Files", "cat", "cat <file>           print a file"],
  ["Files", "edit", "edit <file>          open the editor (nano, vim and code work too)"],
  ["Files", "echo", 'echo "text" > file   write a file (>> adds a line)'],
  ["Files", "touch", "touch <file>         create an empty file"],
  ["Files", "mkdir", "mkdir [-p] <folder>  create a folder"],
  ["Files", "cp", "cp <from> <to>       copy a file"],
  ["Files", "mv", "mv <from> <to>       rename or move a file"],
  ["Files", "rm", "rm [-r] <file>       delete a file or folder"],
  ["Files", "chmod", "chmod +x <file>      let a hook run"],
  ["Files", "sh", "sh <file>            run a small script"],
  ["After a pipe, as in git log | grep fix", "grep", "grep [-invcq] <text>  keep matching lines"],
  ["After a pipe, as in git log | grep fix", "head", "head -n 5, tail -n 5  keep the first or last lines"],
  ["After a pipe, as in git log | grep fix", "wc", "wc -l                 count lines"],
  ["After a pipe, as in git log | grep fix", "sort", "sort, uniq, cut, sed, awk, tr, tee, nl, xargs"],
  ["Loops and scripts", "for", "for b in one two; do git branch $b; done"],
  ["Loops and scripts", "while", "git branch | while read b; do echo $b; done"],
  ["Loops and scripts", "if", "if git diff --quiet; then echo clean; fi"],
  ["Loops and scripts", "seq", "seq 1 5, {1..5}, $((2 + 3)), name() { ...; }, case, ( )"],
  ["In the background", "jobs", "git fetch &           run it and keep typing (jobs, wait, fg, kill %1)"],
  ["Other", "find", "find . -name '*.js'  look for files by name"],
  ["Other", "clear", "clear                empty the screen"],
  ["Other", "git", "git help             list the git commands"],
];

const HIDDEN = ["tail", "uniq", "cut", "sed", "tr", "tee", "xargs", "less", "printf", "rmdir", "nano", "vim", "code", "help", "true", "false", "test", "awk", "nl", "tar", "unzip", "wait", "fg", "kill", "sleep", "until", "basename", "dirname"];
export const PROGRAMS = [...HELP.map(([, name]) => name), ...HIDDEN];

/** Do something with a path, which may lead into another worktree. */
export function at<T>(r: Repo, typed: string, job: (repo: Repo, path: string) => T): T {
  const { dir, path } = locate(r, typed);
  if (dir === r.dir) return job(r, path);
  if (!r.others[dir] || r.others[dir].missing) throw new GitError(`${typed}: No such file or directory`);
  const [from, cwd] = [r.dir, r.cwd];
  enterWorktree(r, dir);
  const result = job(r, path);
  enterWorktree(r, from);
  r.cwd = cwd;
  return result;
}

const read = (r: Repo, typed: string, who: string) =>
  at(r, typed, (repo, path) => {
    const text = readFile(repo, path);
    if (text === undefined) throw new GitError(`${who}: ${typed}: ${isFolder(repo, path) ? "Is a directory" : "No such file or directory"}`);
    return text;
  });

export const save = (r: Repo, typed: string, text: string) =>
  at(r, typed, (repo, path) => {
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (!path || !isFolder(repo, dir)) throw new GitError(`${typed}: No such file or directory${dir ? `\n(create the folder first: mkdir -p ${typed.replace(/\/[^/]*$/, "")})` : ""}`);
    writeFile(repo, path, text);
  });

const below = (r: Repo, path: string) => Object.keys(allFiles(r)).filter((p) => !path || p === path || p.startsWith(path + "/"));

function list(r: Repo, typed: string | undefined, flags: string, out: Out) {
  const show = (names: Iterable<string>) => {
    const shown = [...new Set(names)].filter((n) => /a/i.test(flags) || !n.startsWith(".")).sort();
    if (shown.length) out.say(shown.join(out.piped || /[l1]/.test(flags) ? "\n" : "  "));
  };
  if (locate(r, typed ?? ".").dir === "") return show([r.dir, ...Object.keys(r.others).filter((d) => !r.others[d].missing)].map((d) => d + "/"));
  at(r, typed ?? ".", (repo, path) => {
    if (readFile(repo, path) !== undefined) return out.say(typed!);
    if (!isFolder(repo, path)) throw new GitError(`ls: ${typed}: No such file or directory`);
    const dir = path ? path + "/" : "";
    const names = [...Object.keys(allFiles(repo)), ...repo.dirs.map((d) => d + "/"), ...(repo.initialized && !path ? [".git/"] : [])]
      .filter((p) => p.startsWith(dir) && p !== dir)
      .map((p) => p.slice(dir.length).replace(/\/.*$/, "/"));
    show(path.startsWith(".git") ? gitNames(repo, dir) : names);
  });
}

function gitNames(r: Repo, dir: string) {
  if (dir === ".git/") return ["HEAD", "config", "hooks/", "index", "logs/", "objects/", "refs/"];
  if (dir === ".git/hooks/") return Object.keys(r.hooks);
  return ["heads/", "tags/", "remotes/"].filter(() => dir === ".git/refs/")
    .concat(...[["heads", r.branches], ["tags", r.tags], ["remotes", r.remoteRefs]].map(([n, refs]) => (dir === `.git/refs/${n}/` ? Object.keys(refs) : [])));
}

/** Options such as -n 5, -n5 and -5, for the small text tools. */
function options(args: string[], valued: string) {
  const flags: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!/^-./.test(a) || a === "--") {
      if (a !== "--") rest.push(a);
      continue;
    }
    if (/^-\d+$/.test(a)) flags.n = a.slice(1);
    else if (valued.includes(a[1])) flags[a[1]] = a.slice(2) || (args[++i] ?? "");
    else for (const c of a.replace(/^-+/, "")) flags[c] = "yes";
  }
  return { flags, rest };
}

type Program = (r: Repo, args: string[], out: Out) => void;

/** Lines to work on: the named files, or whatever came through the pipe. */
function source(r: Repo, files: string[], out: Out, who: string): string[] {
  if (files.length) return files.flatMap((f) => toLines(read(r, f, who)));
  // Taken out, so a loop around this command does not read the same lines again.
  if (out.stdin) return out.stdin.splice(0);
  throw new GitError(`${who}: name a file, or send it something with a pipe: git log --oneline | ${who} ...`);
}

const edit = (name: string): Program => (r, args, out) => {
  const file = args.find((a) => !a.startsWith("-"));
  if (!file) throw new GitError(`usage: ${name} <file>`);
  const { dir, path } = locate(r, file);
  if (dir !== r.dir) throw new GitError(`${name}: go there first: cd ~/${dir}`);
  if (!path || isFolder(r, path)) throw new GitError(`${name}: ${file} is a folder`);
  if (path.startsWith(".git/") && !path.startsWith(".git/hooks/")) throw new GitError(`${name}: use cat to read ${file}. Git writes this one itself.`);
  out.open = path;
};

function sed(r: Repo, args: string[], out: Out) {
  const inPlace = args[0] === "-i";
  const rest = args.filter((a, i) => !(i === 0 && inPlace) && !(inPlace && i === 1 && a === "") && a !== "-e");
  const quiet = rest[0] === "-n";
  const [script, ...files] = quiet ? rest.slice(1) : rest;
  const swap = /^s([/|#])(.*?)\1(.*?)\1(g?)$/.exec(script ?? "");
  const lines = /^(\d+)(?:,(\d+))?([dp])$/.exec(script ?? "");
  const match = /^\/(.*)\/([dp])$/.exec(script ?? "");
  if (!swap && !lines && !match) throw new GitError("sed: this terminal knows sed 's/old/new/', sed '3d' and sed '/text/d'");
  const change = (text: string[]) => {
    if (swap) {
      const re = new RegExp(toPattern(swap[2], {}).source, swap[4]);
      return text.map((l) => l.replace(re, swap[3].replace(/&/g, "$$&").replace(/\\(\d)/g, "$$$1")));
    }
    const hit = (l: string, i: number) => (lines ? i + 1 >= Number(lines[1]) && i + 1 <= Number(lines[2] ?? lines[1]) : toPattern(match![1], {}).test(l));
    return (lines ?? match)!.at(-1) === "d" ? text.filter((l, i) => !hit(l, i)) : text.filter(hit);
  };
  if (inPlace) return files.forEach((f) => save(r, f, normalize(change(toLines(read(r, f, "sed"))).join("\n"))));
  change(source(r, files, out, "sed")).forEach((l) => out.say(l));
}

/** awk '/text/ {print $1, $NF}', which covers most one-liners. */
function awk(r: Repo, args: string[], out: Out) {
  const { flags, rest } = options(args, "F");
  const [script = "", ...files] = rest;
  const parts = /^\s*(?:\/(.*)\/|(?:\$(\w+)|NR)\s*([=!<>]=|[<>~])\s*("[^"]*"|\/.*\/|\d+))?\s*(?:\{\s*print\s*([^{}]*?);?\s*\})?\s*$/.exec(script);
  if (!parts || !script.trim()) throw new GitError("awk: this terminal knows awk '{print $1, $2}' and awk '/text/ {print $1}'");
  const [, pattern, field, sign, value = "", print = ""] = parts;
  source(r, files, out, "awk").forEach((line, i) => {
    const fields = flags.F ? line.split(flags.F) : line.trim().split(/\s+/);
    const get = (name: string) => (name === "0" ? line : (fields[(name === "NF" ? fields.length : Number(name)) - 1] ?? ""));
    if (pattern !== undefined && !toPattern(pattern, {}).test(line)) return;
    if (sign) {
      const left = field ? get(field) : String(i + 1);
      const right = value.slice(...(/^\d/.test(value) ? [0] : [1, -1]));
      const order = /^\d/.test(value) ? Number(left) - Number(right) : left < right ? -1 : Number(left > right);
      const hit = { "==": !order, "!=": !!order, "<": order < 0, ">": order > 0, "<=": order <= 0, ">=": order >= 0, "~": sign === "~" && toPattern(right, {}).test(left) }[sign];
      if (!hit) return;
    }
    const groups = print ? print.match(/(?:"[^"]*"|[^,"])+/g)! : ["$0"];
    out.say(groups.map((g) => (g.match(/"[^"]*"|\$\w+|NR|NF/g) ?? []).map((x) => (x[0] === '"' ? x.slice(1, -1).replaceAll("\\t", "\t") : x === "NR" ? String(i + 1) : x === "NF" ? String(fields.length) : get(x.slice(1)))).join("")).join(" "));
  });
}

const fail = (message: string): never => {
  throw new GitError(message);
};

function unpack(r: Repo, tree: Record<string, string>, dir: string) {
  at(r, dir, (repo, path) => {
    for (const [p, text] of Object.entries(tree)) writeFile(repo, path ? `${path}/${p}` : p, text);
  });
}

function find(r: Repo, args: string[], out: Out) {
  const from = args[0] && !args[0].startsWith("-") ? args.shift()!.replace(/(.)\/$/, "$1") : ".";
  let name = "*";
  let type = "";
  while (args.length) {
    const flag = args.shift();
    if (flag === "-name") name = args.shift() ?? "*";
    else if (flag === "-type") type = args.shift() ?? "";
    else throw new GitError(`find: this terminal knows -name and -type, not ${flag}`);
  }
  const fits = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  at(r, from, (repo, path) => {
    if (!isFolder(repo, path) && readFile(repo, path) === undefined) throw new GitError(`find: ${from}: No such file or directory`);
    const files = below(repo, path);
    const folders = new Set([path, ...repo.dirs.filter((d) => !path || d.startsWith(path + "/")), ...files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/")).filter((d) => !path || d.startsWith(path + "/")))]);
    const found = [...(type === "d" ? [] : files), ...(type === "f" || files.includes(path) ? [] : folders)];
    for (const f of found.sort()) {
      const shown = f === path ? from : `${from}/${path ? f.slice(path.length + 1) : f}`;
      if (fits.test(shown.split("/").pop()!)) out.say(shown);
    }
  });
}

function test(r: Repo, args: string[]): boolean {
  const a = args.filter((x) => x !== "]" && x !== "]]");
  if (a[0] === "!") return !test(r, a.slice(1));
  const exists = (want: "file" | "dir" | "any") => at(r, a[1] ?? "", (repo, p) => (want !== "dir" && readFile(repo, p) !== undefined) || (want !== "file" && isFolder(repo, p)));
  if (a[0] === "-f") return exists("file");
  if (a[0] === "-d") return exists("dir");
  if (a[0] === "-e") return exists("any");
  if (a[0] === "-z") return !a[1];
  if (a[0] === "-n") return !!a[1];
  if (a.length < 2) return !!a[0];
  const [x, op, y] = a;
  if (op === "=" || op === "==") return x === y;
  if (op === "!=") return x !== y;
  const compare: Record<string, boolean> = { "-eq": +x === +y, "-ne": +x !== +y, "-gt": +x > +y, "-lt": +x < +y, "-ge": +x >= +y, "-le": +x <= +y };
  if (op in compare) return compare[op];
  throw new GitError(`test: unknown operator '${op}'`);
}

const move = (copy: boolean): Program => (r, args) => {
  const name = copy ? "cp" : "mv";
  const paths = args.filter((a) => !a.startsWith("-"));
  const deep = args.some((a) => /^-\w*[ra]/i.test(a));
  const to = paths.pop();
  if (!to || !paths.length) throw new GitError(`usage: ${name} <from> <to>`);
  const into = at(r, to, (repo, p) => isFolder(repo, p));
  if (paths.length > 1 && !into) throw new GitError(`${name}: ${to}: No such directory`);
  for (const from of paths) {
    const base = from.replace(/\/+$/, "").split("/").pop()!;
    const target = into ? `${to.replace(/\/+$/, "") || "/"}/${base}` : to;
    const files = at(r, from, (repo, p) => {
      if (!p || p === ".git" || p.startsWith(".git/")) throw new GitError(`${name}: leaving ${from} alone`);
      const hits = below(repo, p).map((f) => [f.slice(p.length), readFile(repo, f)!] as const);
      if (!hits.length && !isFolder(repo, p)) throw new GitError(`${name}: ${from}: No such file or directory`);
      if (copy && !deep && isFolder(repo, p)) throw new GitError(`${name}: ${from} is a folder (add -r)`);
      return hits;
    });
    const [a, b] = [locate(r, from), locate(r, target)];
    if (a.dir === b.dir && a.path === b.path) continue;
    if (a.dir === b.dir && b.path.startsWith(a.path + "/")) throw new GitError(`${name}: cannot put ${from} inside itself`);
    if (!copy)
      at(r, from, (repo, p) => {
        repo.dirs = repo.dirs.filter((d) => d !== p && !d.startsWith(p + "/"));
        below(repo, p).forEach((f) => deleteFile(repo, f));
      });
    if (files.length === 1 && files[0][0] === "") save(r, target, files[0][1]);
    else at(r, target, (repo, p) => {
      repo.dirs.push(p);
      files.forEach(([rest, text]) => writeFile(repo, p + rest, text));
    });
  }
};

export const RUN: Record<string, Program> = {
  help(_r, _args, out) {
    let group = "";
    for (const [title, , line] of HELP) {
      if (title !== group) out.say(`${group ? "\n" : ""}${title}`, "strong");
      group = title;
      out.say(`  ${line}`);
    }
    out.say("\nJoin commands with &&, ; or |. The up arrow brings back earlier commands and Tab completes names.", "dim");
  },
  pwd: (r, _args, out) => out.say(r.atHome ? "/home/you" : `/home/you/${r.dir}${r.cwd ? `/${r.cwd}` : ""}`),
  ls(r, args, out) {
    const flags = args.filter((a) => a.startsWith("-")).join("");
    const paths = args.filter((a) => !a.startsWith("-"));
    if (paths.length < 2) return list(r, paths[0], flags, out);
    paths.forEach((p) => list(r, p, flags, out));
  },
  cd(r, args) {
    const back = r.vars.OLDPWD;
    const typed = args[0] === "-" ? (back ?? "") : (args[0] ?? "~");
    if (args[0] === "-" && !back) throw new GitError("cd: you have not been anywhere else yet");
    const { dir, path } = locate(r, typed);
    const here = r.atHome ? "~" : `~/${r.dir}${r.cwd ? `/${r.cwd}` : ""}`;
    if (dir === "") {
      r.atHome = true;
      r.cwd = "";
    } else {
      if (dir !== r.dir && (!r.others[dir] || r.others[dir].missing)) throw new GitError(`cd: no such file or directory: ${typed}`);
      enterWorktree(r, dir);
      if (readFile(r, path) !== undefined) throw new GitError(`cd: not a directory: ${typed}`);
      if (!isFolder(r, path)) throw new GitError(`cd: no such file or directory: ${typed}`);
      r.atHome = false;
      r.cwd = path;
    }
    r.vars.OLDPWD = here;
  },
  cat(r, args, out) {
    source(r, args.filter((a) => a !== "-" && !/^-[a-zA-Z]/.test(a)), out, "cat").forEach((l, i) => out.say(args.includes("-n") ? `${String(i + 1).padStart(6)}  ${l}` : l));
  },
  echo(_r, args, out) {
    const raw = args[0] === "-e";
    const text = args.slice(raw || args[0] === "-n" ? 1 : 0).join(" ");
    out.say(raw ? text.replaceAll("\\n", "\n").replaceAll("\\t", "\t") : text);
  },
  printf(_r, args, out) {
    let i = 1;
    const text = (args[0] ?? "").replace(/%[sd]/g, () => args[i++] ?? "").replaceAll("%%", "%").replaceAll("\\n", "\n").replaceAll("\\t", "\t");
    if (text) out.say(text.replace(/\n$/, ""));
  },
  touch(r, args) {
    if (!args.length) throw new GitError("usage: touch <file>");
    for (const f of args) if (at(r, f, (repo, p) => readFile(repo, p) === undefined && !isFolder(repo, p))) save(r, f, "");
  },
  mkdir(r, args) {
    const paths = args.filter((a) => !a.startsWith("-"));
    if (!paths.length) throw new GitError("usage: mkdir <folder>");
    for (const typed of paths)
      at(r, typed, (repo, p) => {
        const parents = args.some((a) => a.startsWith("-") && a.includes("p"));
        if (isFolder(repo, p) || readFile(repo, p) !== undefined) {
          if (parents && isFolder(repo, p)) return;
          throw new GitError(`mkdir: ${typed}: File exists`);
        }
        const up = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
        if (!parents && !isFolder(repo, up)) throw new GitError(`mkdir: ${up}: No such file or directory (mkdir -p creates every level)`);
        repo.dirs.push(p);
      });
  },
  rmdir(r, args) {
    for (const typed of args)
      at(r, typed, (repo, p) => {
        if (!isFolder(repo, p)) throw new GitError(`rmdir: ${typed}: No such file or directory`);
        if (below(repo, p).length || !p) throw new GitError(`rmdir: ${typed}: Directory not empty`);
        repo.dirs = repo.dirs.filter((d) => d !== p);
      });
  },
  rm(r, args) {
    const flags = args.filter((a) => a.startsWith("-")).join("");
    const paths = args.filter((a) => !a.startsWith("-"));
    if (!paths.length) throw new GitError("usage: rm <file>");
    for (const typed of paths) {
      const { dir, path } = locate(r, typed);
      const recursive = /r/i.test(flags);
      if (path === ".git" || (path.startsWith(".git/") && !path.startsWith(".git/hooks/"))) throw new GitError("rm: leaving .git alone. Use the Restart button for a fresh start.");
      if (!path) {
        if (dir === "" || dir === r.dir || dir === r.mainDir) throw new GitError(`rm: leaving ${typed} alone. Use the Restart button for a fresh start.`);
        if (!r.others[dir] || r.others[dir].missing) throw new GitError(`rm: ${typed}: No such file or directory`);
        if (!recursive) throw new GitError(`rm: ${typed}: is a directory`);
        r.others[dir].missing = true;
        continue;
      }
      at(r, typed, (repo, p) => {
        const file = readFile(repo, p) !== undefined;
        if (!file && !isFolder(repo, p)) {
          if (/f/.test(flags)) return;
          throw new GitError(`rm: ${typed}: No such file or directory`);
        }
        if (!file && !recursive) throw new GitError(`rm: ${typed}: is a directory`);
        for (const m of Object.keys(repo.modules))
          if (m === p || m.startsWith(p + "/")) {
            delete repo.modules[m];
            delete repo.work[m];
          }
        (file ? [p] : below(repo, p)).forEach((f) => deleteFile(repo, f));
        repo.dirs = repo.dirs.filter((d) => d !== p && !d.startsWith(p + "/"));
      });
    }
  },
  mv: move(false),
  cp: move(true),
  chmod(r, args) {
    const [mode, ...files] = args;
    if (!mode || !files.length) throw new GitError("usage: chmod +x <file>");
    for (const f of files)
      at(r, f, (repo, p) => {
        const hook = p.startsWith(".git/hooks/") ? repo.hooks[p.slice(11)] : undefined;
        if (hook) hook.exec = /\+x|[1357]\d\d/.test(mode);
        else if (readFile(repo, p) === undefined) throw new GitError(`chmod: ${f}: No such file or directory`);
      });
  },
  grep(r, args, out) {
    const { flags, rest } = options(args, "e");
    const [pattern, ...files] = flags.e !== undefined ? [flags.e, ...rest] : rest;
    if (pattern === undefined) throw new GitError("usage: grep [-invcq] <text> [<file>]");
    const re = toPattern(flags.w ? `\\b${pattern}\\b` : pattern, { ignoreCase: !!flags.i, fixed: !!flags.F });
    const all = flags.r || flags.R ? (files.length ? files : ["."]).flatMap((f) => at(r, f, (repo, p) => below(repo, p).map((x) => (f === "." ? x : x.replace(p, f.replace(/\/$/, "")))))) : files;
    const from = all.length ? all.map((f) => ({ name: all.length > 1 || flags.r ? `${f}:` : "", lines: toLines(read(r, f, "grep")) })) : [{ name: "", lines: source(r, [], out, "grep") }];
    out.ok = false;
    for (const { name, lines } of from) {
      const hits = lines.flatMap((l, i) => (re.test(l) !== !!flags.v ? [{ l, i }] : []));
      if (hits.length) out.ok = true;
      if (flags.q) continue;
      if (flags.c) out.say(`${name}${hits.length}`);
      else if (flags.l) {
        if (hits.length) out.say(name.slice(0, -1));
      } else hits.forEach(({ l, i }) => out.say(`${name}${flags.n ? `${i + 1}:` : ""}${l}`));
    }
  },
  head(r, args, out) {
    const { flags, rest } = options(args, "n");
    source(r, rest, out, "head").slice(0, Number(flags.n ?? 10)).forEach((l) => out.say(l));
  },
  tail(r, args, out) {
    const { flags, rest } = options(args, "n");
    const lines = source(r, rest, out, "tail");
    const n = flags.n ?? "10";
    lines.slice(n.startsWith("+") ? Number(n) - 1 : Math.max(0, lines.length - Number(n))).forEach((l) => out.say(l));
  },
  wc(r, args, out) {
    const { flags, rest } = options(args, "");
    const lines = source(r, rest, out, "wc");
    const words = lines.join(" ").split(/\s+/).filter(Boolean).length;
    const chars = lines.reduce((n, l) => n + l.length + 1, 0);
    const all = !flags.l && !flags.w && !flags.c;
    out.say([(all || flags.l) && lines.length, (all || flags.w) && words, (all || flags.c) && chars].filter((x) => typeof x === "number").join(" "));
  },
  sort(r, args, out) {
    const { flags, rest } = options(args, "");
    const lines = [...source(r, rest, out, "sort")].sort((a, b) => (flags.n ? parseFloat(a) - parseFloat(b) || 0 : 0) || (a < b ? -1 : a > b ? 1 : 0));
    if (flags.r) lines.reverse();
    (flags.u ? [...new Set(lines)] : lines).forEach((l) => out.say(l));
  },
  uniq(r, args, out) {
    const { flags, rest } = options(args, "");
    const runs: { l: string; n: number }[] = [];
    for (const l of source(r, rest, out, "uniq")) {
      if (runs[runs.length - 1]?.l === l) runs[runs.length - 1].n++;
      else runs.push({ l, n: 1 });
    }
    runs.filter((x) => !flags.d || x.n > 1).forEach(({ l, n }) => out.say(flags.c ? `${String(n).padStart(4)} ${l}` : l));
  },
  cut(r, args, out) {
    const { flags, rest } = options(args, "dfc");
    const [from, to] = (flags.f ?? flags.c ?? "1").split("-").map(Number);
    const end = (flags.f ?? flags.c ?? "").includes("-") ? to || undefined : from;
    for (const l of source(r, rest, out, "cut")) out.say(flags.c ? l.slice(from - 1, end) : l.split(flags.d ?? "\t").slice(from - 1, end).join(flags.d ?? "\t"));
  },
  tr(r, args, out) {
    const [a, b] = args[0] === "-d" ? [args[1], ""] : args;
    const wide = (s = "") => s.replace(/(\w)-(\w)/g, (_, x: string, y: string) => Array.from({ length: y.charCodeAt(0) - x.charCodeAt(0) + 1 }, (_v, i) => String.fromCharCode(x.charCodeAt(0) + i)).join(""));
    const [from, to] = [wide(a), wide(b)];
    source(r, [], out, "tr").forEach((l) => out.say([...l].map((c) => (from.includes(c) ? (to[Math.min(from.indexOf(c), to.length - 1)] ?? "") : c)).join("")));
  },
  sed,
  awk,
  find,
  tar(r, args, out) {
    const [mode = "", ...rest] = args;
    const at = rest.indexOf("-C");
    const dir = at >= 0 ? rest.splice(at, 2)[1] : ".";
    const file = /f/.test(mode) ? rest.shift() : undefined;
    const tree = openArchive(file && file !== "-" ? read(r, file, "tar") : out.stdin?.splice(0).join("\n")) ?? fail("tar: this does not look like a tar archive made by git archive");
    if (/t/.test(mode)) return Object.keys(tree).forEach((p) => out.say(p));
    if (!/x/.test(mode)) throw new GitError("tar: this terminal knows tar -tf <file> and tar -xf <file> [-C <folder>]");
    unpack(r, tree, dir);
  },
  unzip(r, args, out) {
    const at = args.indexOf("-d");
    const dir = at >= 0 ? args.splice(at, 2)[1] : ".";
    const file = args.find((a) => !a.startsWith("-")) ?? "";
    const tree = openArchive(read(r, file, "unzip")) ?? fail("unzip: this does not look like a zip file made by git archive");
    if (args.includes("-l")) return Object.keys(tree).forEach((p) => out.say(p));
    unpack(r, tree, dir);
    Object.keys(tree).forEach((p) => out.say(`  inflating: ${dir === "." ? "" : `${dir}/`}${p}`));
  },
  seq(_r, args, out) {
    const n = args.map(Number);
    if (!n.length || n.length > 3 || n.some((x) => !Number.isInteger(x))) throw new GitError("usage: seq [<first> [<step>]] <last>");
    const [first, step, last] = n.length === 1 ? [1, 1, n[0]] : n.length === 2 ? [n[0], 1, n[1]] : n;
    if (!step || Math.abs((last - first) / step) > 1000) throw new GitError("seq: that is too many numbers for this terminal");
    for (let x = first; step > 0 ? x <= last : x >= last; x += step) out.say(String(x));
  },
  nl: (r, args, out) => source(r, args, out, "nl").forEach((l, i) => out.say(`${String(i + 1).padStart(6)}\t${l}`)),
  basename: (_r, [path = "", end = ""], out) => {
    const name = path.replace(/\/+$/, "").split("/").pop()!;
    out.say(end && name !== end && name.endsWith(end) ? name.slice(0, -end.length) : name);
  },
  dirname: (_r, [path = ""], out) => out.say(path.includes("/") ? path.replace(/\/[^/]*\/*$/, "") || "/" : "."),
  tee(r, args, out) {
    const lines = source(r, [], out, "tee");
    for (const f of args.filter((x) => x !== "-a")) save(r, f, (args[0] === "-a" ? (at(r, f, readFile) ?? "") : "") + normalize(lines.join("\n")));
    lines.forEach((l) => out.say(l));
  },
  less: (r, args, out) => source(r, args.filter((a) => !a.startsWith("-")), out, "less").forEach((l) => out.say(l)),
  test: (r, args, out) => void (out.ok = test(r, args)),
  true: () => {},
  false: (_r, _args, out) => void (out.ok = false),
  whoami: (_r, _args, out) => out.say("you"),
  edit: edit("edit"),
  nano: edit("nano"),
  vim: edit("vim"),
  vi: edit("vi"),
  code: edit("code"),
};
RUN.more = RUN.less;
RUN["["] = RUN["[["] = RUN.test;

export const GIT = { ...COMMANDS, ...MORE, ...RARE };
