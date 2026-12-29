import { GitError } from "./types";

/** Reads the common part of the shell language. The result is plain JSON, so it can be saved in a repo. */
export interface Piece {
  kind: "text" | "var" | "sub" | "math";
  text: string;
  quoted: boolean;
  /** ${name:-text}, ${name#text} and the like. */
  change?: { op: string; by: string };
}
export type Word = Piece[];
interface Redirect {
  op: ">" | ">>" | "<" | "<<<" | "2>" | "2>&1";
  file: Word;
}
export interface Simple {
  words: Word[];
  sets: { name: string; value: Word }[];
  redirects: Redirect[];
}
/** One part of a pipe: a command, or a whole loop or group. */
export type Stage = Simple | { body: Compound; redirects: Redirect[] };
export type Joiner = ";" | "&&" | "||";
export type Compound =
  | { type: "if"; joiner: Joiner; test: Statement[]; then: Statement[]; other: Statement[] }
  /** `first` is what is left of a round that git's editor interrupted. */
  | { type: "for"; joiner: Joiner; name: string; items: Word[]; body: Statement[]; first?: Statement[] }
  | { type: "while"; joiner: Joiner; until: boolean; test: Statement[]; step: Statement[]; body: Statement[]; first?: Statement[] }
  | { type: "case"; joiner: Joiner; word: Word; arms: { patterns: Word[]; body: Statement[] }[] }
  /** { } and ( ), and also a running function, which has args. */
  | { type: "group"; joiner: Joiner; body: Statement[]; sub: boolean; args?: string[]; input?: string[] }
  | { type: "function"; joiner: Joiner; name: string; body: Statement[] }
  | { type: "job"; joiner: Joiner; text: string; body: Statement[] };
export type Statement = { type: "pipe"; joiner: Joiner; not: boolean; stages: Stage[] } | Compound;

type Token = ({ op: string } | { word: Word }) & { from: number; to: number };

const REDIRECTS = [">", ">>", "<", "<<<", "2>"];

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  let start = 0;
  let i = 0;
  const add = (kind: Piece["kind"], text: string, quoted: boolean, change?: Piece["change"]) => {
    if (!word) {
      word = [];
      start = i;
    }
    const last = word[word.length - 1];
    if (kind === "text" && last?.kind === "text" && last.quoted === quoted) last.text += text;
    else word.push({ kind, text, quoted, ...(change && { change }) });
  };
  const flush = () => {
    if (word) tokens.push({ word, from: start, to: i });
    word = null;
  };
  const push = (op: string, length = op.length) => tokens.push({ op, from: i, to: i + length });
  /** The position of the bracket that closes the one at `open`. */
  const closing = (open: number): number => {
    let depth = 0;
    let quote = "";
    for (let j = open; j < input.length; j++) {
      const ch = input[j];
      if (quote) quote = ch === quote ? "" : quote;
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) return j;
    }
    throw new GitError("That line has an opening ( but no closing one.");
  };
  /** Reads $name, ${name}, $(command), $((sum)) or `command` at i. Returns the last position used, or -1. */
  const dollar = (quoted: boolean): number => {
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end < 0) throw new GitError("That line has an opening ` but no closing one.");
      add("sub", input.slice(i + 1, end), quoted);
      return end;
    }
    if (input[i + 1] === "(") {
      const end = closing(i + 1);
      const math = input[i + 2] === "(" && input[end - 1] === ")" && closing(i + 2) === end - 1;
      add(math ? "math" : "sub", input.slice(i + (math ? 3 : 2), math ? end - 1 : end), quoted);
      return end;
    }
    const name = /^\$(?:\{(\w+|[?@#!*])(?:(:-|##?|%%?)([^}]*))?\}|([A-Za-z_]\w*|[\d?@#!*]))/.exec(input.slice(i));
    if (!name) return -1;
    add("var", name[1] ?? name[4], quoted, name[2] ? { op: name[2], by: name[3] } : undefined);
    return i + name[0].length - 1;
  };
  for (; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) throw new GitError("That line has an opening ' but no closing one.");
      add("text", input.slice(i + 1, end), true);
      i = end;
    } else if (ch === '"') {
      add("text", "", true);
      for (i++; input[i] !== '"'; i++) {
        if (i >= input.length) throw new GitError('That line has an opening " but no closing one.');
        if (input[i] === "\\" && /["\\$`]/.test(input[i + 1] ?? "")) add("text", input[++i], true);
        else {
          const end = /[$`]/.test(input[i]) ? dollar(true) : -1;
          if (end < 0) add("text", input[i], true);
          else i = end;
        }
      }
    } else if (ch === "\\" && i + 1 < input.length) {
      if (input[i + 1] !== "\n") add("text", input[i + 1], true);
      i++;
    } else if (ch === "\n") {
      flush();
      push(";", 1);
    } else if (/\s/.test(ch)) flush();
    else if (ch === "#" && !word) {
      while (i + 1 < input.length && input[i + 1] !== "\n") i++;
    } else if (input.startsWith("((", i) && !word && input[closing(i) - 1] === ")") {
      // ((sum)) is the same as: let "sum"
      const end = closing(i);
      tokens.push({ word: [{ kind: "math", text: input.slice(i + 2, end - 1), quoted: false }], from: i, to: end + 1 });
      i = end;
    } else if (/[;&|><()]/.test(ch)) {
      const before = word as Word | null;
      const channel = /[><]/.test(ch) && before?.length === 1 && !before[0].quoted && /^[12]$/.test(before[0].text) ? before[0].text : "";
      if (channel) word = null;
      flush();
      const both = /^>&([12])/.exec(input.slice(i));
      if (both) {
        if (channel === "2" && both[1] === "1") push("2>&1", 3);
        i += 2;
        continue;
      }
      if (input.startsWith("&>", i)) {
        push("2>&1", 1);
        continue;
      }
      if (input.startsWith("<<", i) && input[i + 2] !== "<") throw new GitError("This terminal reads one line at a time, so << does not work. Use: edit <file>");
      const op = ["<<<", "&&", "||", ">>", ";;"].find((o) => input.startsWith(o, i)) ?? ch;
      push(channel === "2" ? "2>" : op, op.length);
      i += op.length - 1;
    } else {
      const end = /[$`]/.test(ch) ? dollar(false) : -1;
      if (end < 0) add("text", ch, false);
      else i = end;
    }
  }
  flush();
  return tokens;
}

export const plain = (w: Word | undefined) => (w?.length === 1 && w[0].kind === "text" && !w[0].quoted ? w[0].text : "");

const CLOSERS = ["then", "elif", "else", "fi", "do", "done", "esac", "}"];

export function parse(input: string): Statement[] {
  const tokens = tokenize(input);
  let at = 0;
  const op = (n = at) => {
    const t = tokens[n];
    return t && "op" in t ? t.op : undefined;
  };
  const wordAt = (n = at) => {
    const t = tokens[n];
    return t && "word" in t ? t.word : undefined;
  };
  const key = () => plain(wordAt());
  const breaks = () => {
    while (op() === ";") at++;
  };
  const expect = (word: string) => {
    if (key() !== word && op() !== word) throw new GitError(`syntax error: expected '${word}'${at >= tokens.length ? ". Write the whole thing on one line." : ""}`);
    at++;
  };
  /** Statements up to a closing word, which has to be there. */
  const until = (...ends: string[]) => {
    const body = list(...ends);
    if (!body.length) throw new GitError(`syntax error: nothing before '${ends[0]}'`);
    return body;
  };

  function redirect(): Redirect | undefined {
    const sign = op();
    if (sign === "2>&1") {
      at++;
      return { op: sign, file: [] };
    }
    if (!sign || !REDIRECTS.includes(sign)) return;
    const file = wordAt(++at);
    if (!file) throw new GitError(`Name a file after the ${sign} sign.`);
    at++;
    return { op: sign as ">", file };
  }

  function simple(): Simple {
    const cmd: Simple = { words: [], sets: [], redirects: [] };
    while (at < tokens.length) {
      const to = redirect();
      if (to) {
        cmd.redirects.push(to);
        continue;
      }
      const word = wordAt();
      if (!word) break;
      at++;
      const [first, ...more] = word;
      if (first.kind === "math" && !first.quoted && !cmd.words.length && !more.length && input[tokens[at - 1].from] === "(") {
        cmd.words.push([{ kind: "text", text: "let", quoted: false }], [{ kind: "text", text: first.text, quoted: true }]);
        continue;
      }
      const set = !cmd.words.length && first.kind === "text" && !first.quoted && /^([A-Za-z_]\w*)=([^]*)$/.exec(first.text);
      if (set) cmd.sets.push({ name: set[1], value: [{ ...first, text: set[2] }, ...more] });
      else cmd.words.push(word);
    }
    if (op() === "(") throw new GitError("syntax error near '('. Put quotes around text that has brackets in it.");
    if (!cmd.words.length && !cmd.sets.length) throw new GitError(op() ? `syntax error near '${op()}'` : "syntax error: a command is missing");
    return cmd;
  }

  function loopBody() {
    breaks();
    expect("do");
    const body = until("done");
    expect("done");
    return body;
  }

  function compound(): Compound | undefined {
    const joiner = ";";
    const word = key();
    if (op() === "(" || word === "{") {
      at++;
      const body = until(word ? "}" : ")");
      expect(word ? "}" : ")");
      return { type: "group", joiner, body, sub: !word };
    }
    if (word === "function" || (word && op(at + 1) === "(" && op(at + 2) === ")")) {
      if (word === "function") at++;
      const name = key();
      at++;
      if (op() === "(") at += 2;
      breaks();
      expect("{");
      const body = until("}");
      expect("}");
      return { type: "function", joiner, name, body };
    }
    if (word === "if") {
      at++;
      return condition();
    }
    if (word === "while" || word === "until") {
      at++;
      const test = until("do");
      return { type: "while", joiner, until: word === "until", test, step: [], body: loopBody() };
    }
    if (word === "for") {
      const sum = wordAt(++at);
      if (sum?.[0].kind === "math") {
        at++;
        const [start, test, step] = sum[0].text.split(";").map((text) => (text.trim() ? parse(`((${text}))`) : []));
        if (!step) throw new GitError("syntax error: write for ((i=1; i<=3; i++)); do ...; done");
        return { type: "group", joiner, sub: false, body: [...start, { type: "while", joiner, until: false, test, step, body: loopBody() }] };
      }
      const name = key();
      if (!/^[A-Za-z_]\w*$/.test(name)) throw new GitError("syntax error: write for name in a b c; do ...; done");
      at++;
      const items: Word[] = [];
      if (key() === "in") {
        at++;
        for (let w = wordAt(); w; w = wordAt()) {
          items.push(w);
          at++;
        }
      } else items.push([{ kind: "var", text: "@", quoted: true }]);
      return { type: "for", joiner, name, items, body: loopBody() };
    }
    if (word === "case") {
      const subject = wordAt(++at) ?? [];
      at++;
      expect("in");
      const arms: { patterns: Word[]; body: Statement[] }[] = [];
      for (breaks(); key() !== "esac"; breaks()) {
        if (op() === "(") at++;
        const patterns: Word[] = [];
        for (let w = wordAt(); w; w = op() === "|" ? wordAt(++at) : undefined) {
          patterns.push(w);
          at++;
        }
        expect(")");
        arms.push({ patterns, body: list("esac", ";;") });
        if (op() === ";;") at++;
      }
      at++;
      return { type: "case", joiner, word: subject, arms };
    }
  }

  function stage(): Stage {
    const body = compound();
    if (!body) return simple();
    const redirects: Redirect[] = [];
    for (let to = redirect(); to; to = redirect()) redirects.push(to);
    return { body, redirects };
  }

  function list(...ends: string[]): Statement[] {
    const out: Statement[] = [];
    let joiner: Joiner = ";";
    // Where the current a && b chain starts, because & sends all of it to the background.
    let chain = { node: 0, token: at };
    while (at < tokens.length) {
      if (op() === ";") {
        joiner = ";";
        chain = { node: out.length, token: ++at };
        continue;
      }
      if (ends.includes(key()) || ends.includes(op() ?? "")) break;
      if (CLOSERS.includes(key())) throw new GitError(`syntax error near '${key()}'`);
      const not = key() === "!";
      if (not) at++;
      const stages = [stage()];
      while (op() === "|") {
        at++;
        stages.push(stage());
      }
      const only = stages[0];
      out.push(!not && stages.length === 1 && "body" in only && !only.redirects.length ? { ...only.body, joiner } : { type: "pipe", joiner, not, stages });
      const next = op();
      if (next === "&&" || next === "||") {
        joiner = next;
        at++;
        breaks();
        if (at >= tokens.length) throw new GitError(`syntax error: nothing follows ${next}`);
      } else if (next === "&") {
        const body = out.splice(chain.node);
        out.push({ type: "job", joiner: ";", body, text: input.slice(tokens[chain.token].from, tokens[at - 1].to) });
        joiner = ";";
        chain = { node: out.length, token: ++at };
      } else if (at < tokens.length && next !== ";" && !ends.includes(next ?? "") && !ends.includes(key())) throw new GitError(`syntax error near '${next ?? key()}'`);
    }
    return out;
  }

  function condition(): Compound {
    const test = until("then");
    expect("then");
    const then = until("else", "elif", "fi");
    if (key() === "elif") {
      at++;
      return { type: "if", joiner: ";", test, then, other: [condition()] };
    }
    let other: Statement[] = [];
    if (key() === "else") {
      at++;
      other = until("fi");
    }
    expect("fi");
    return { type: "if", joiner: ";", test, then, other };
  }

  const nodes = list();
  if (at < tokens.length) throw new GitError(`syntax error near '${op() ?? key()}'`);
  return nodes;
}

/** Works out $((...)). Whole numbers only, like the shell. */
export function sum(text: string, vars: Record<string, string>): number {
  const parts = text.match(/\d+|[A-Za-z_]\w*|\+\+|--|[-+*/%]=|[<>=!]=|&&|\|\||\*\*|\S/g) ?? [];
  let at = 0;
  const bad = () => new GitError(`syntax error in the sum: ${text.trim()}`);
  const value = (name: string): number => (/^-?\d+$/.test(vars[name] ?? "") ? Number(vars[name]) : 0);
  const RANK: Record<string, number> = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6, "**": 7 };
  const work = (a: number, sign: string, b: number): number => {
    if ((sign === "/" || sign === "%") && !b) throw new GitError(`${text.trim()}: division by 0`);
    switch (sign) {
      case "||": return +(!!a || !!b);
      case "&&": return +(!!a && !!b);
      case "==": return +(a === b);
      case "!=": return +(a !== b);
      case "<": return +(a < b);
      case ">": return +(a > b);
      case "<=": return +(a <= b);
      case ">=": return +(a >= b);
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return Math.trunc(a / b);
      case "%": return a % b;
      default: return a ** b;
    }
  };
  const one = (): number => {
    const part = parts[at++];
    if (part === undefined) throw bad();
    if (part === "(") {
      const inside = level(1);
      if (parts[at++] !== ")") throw bad();
      return inside;
    }
    if (part === "-") return -one();
    if (part === "+") return one();
    if (part === "!") return +!one();
    if (part === "$") return one();
    if (part === "++" || part === "--") {
      const name = parts[at++];
      vars[name] = String(value(name) + (part === "++" ? 1 : -1));
      return value(name);
    }
    if (/^\d/.test(part)) return Number(part);
    if (!/^\w/.test(part)) throw bad();
    const old = value(part);
    const next = parts[at];
    if (next === "++" || next === "--") {
      at++;
      vars[part] = String(old + (next === "++" ? 1 : -1));
      return old;
    }
    if (/^[-+*/%]?=$/.test(next ?? "")) {
      at++;
      const right = level(1);
      vars[part] = String(next === "=" ? right : work(old, next[0], right));
      return value(part);
    }
    return old;
  };
  const level = (min: number): number => {
    let left = one();
    while (RANK[parts[at]] >= min) {
      const sign = parts[at++];
      left = work(left, sign, level(RANK[sign] + 1));
    }
    return left;
  };
  const result = level(1);
  if (at < parts.length) throw bad();
  return result;
}
