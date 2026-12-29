import { currentBranch, headId } from "./repo";
import { GitError, type Line, type Repo, type Tone } from "./types";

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

/** `optional` options may carry a value after = but do not need one. */
export type Spec = { flags?: string[]; values?: string[]; optional?: string[] };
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
  const optional = new Set(spec.optional);
  const long = [...flags, ...values, ...optional].filter((n) => n.startsWith("--"));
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
      const typed = eq > 0 ? arg.slice(0, eq) : arg;
      // Git accepts the start of an option when only one fits.
      const fits = long.includes(typed) ? [typed] : [...new Set(long.filter((n) => typed.length > 3 && n.startsWith(typed)))];
      const name = fits.length === 1 ? fits[0] : typed;
      if (values.has(name)) found.push([name, eq > 0 ? arg.slice(eq + 1) : next(name)]);
      else if (optional.has(name)) found.push([name, eq > 0 ? arg.slice(eq + 1) : ""]);
      else if (flags.has(name) && eq < 0) found.push([name, ""]);
      else unknown(arg);
    } else if (arg.startsWith("-") && arg.length > 1) {
      if (flags.has(arg) || optional.has(arg)) {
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

export interface Command {
  usage: string;
  summary: string;
  /** Works before `git init`. */
  anywhere?: boolean;
  run: (r: Repo, argv: string[], out: Out) => void;
}

/** -3 means -n 3. */
export const counted = (argv: string[]) => argv.map((a) => (/^-\d+$/.test(a) ? `-n${a.slice(1)}` : a));

export const parts = (args: Args) => [...args.rest, ...(args.paths ?? [])];
