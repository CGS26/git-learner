import { GitError } from "./types";

/** Reads a small, common part of the shell language. The result is plain JSON, so it can be saved in a repo. */
export interface Piece {
  kind: "text" | "var" | "sub";
  text: string;
  quoted: boolean;
}
export type Word = Piece[];
export interface Simple {
  words: Word[];
  sets: { name: string; value: Word }[];
  redirects: { op: ">" | ">>" | "<" | "2>"; file: Word }[];
}
export type Joiner = ";" | "&&" | "||";
export type Statement =
  | { type: "pipe"; joiner: Joiner; not: boolean; commands: Simple[] }
  | { type: "if"; joiner: Joiner; test: Statement[]; then: Statement[]; other: Statement[] };

type Token = { op: string } | { word: Word };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  const add = (kind: Piece["kind"], text: string, quoted: boolean) => {
    word ??= [];
    const last = word[word.length - 1];
    if (kind === "text" && last?.kind === "text" && last.quoted === quoted) last.text += text;
    else word.push({ kind, text, quoted });
  };
  const flush = () => {
    if (word) tokens.push({ word });
    word = null;
  };
  /** Reads $name, ${name} or $(command) at i. Returns the last position used, or -1. */
  const dollar = (i: number, quoted: boolean): number => {
    if (input[i + 1] === "(") {
      let depth = 0;
      let quote = "";
      for (let j = i + 1; j < input.length; j++) {
        const ch = input[j];
        if (quote) quote = ch === quote ? "" : quote;
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === "(") depth++;
        else if (ch === ")" && --depth === 0) {
          add("sub", input.slice(i + 2, j), quoted);
          return j;
        }
      }
      throw new GitError("That line has an opening $( but no closing one.");
    }
    const name = /^\$(?:\{(\w+)\}|([A-Za-z_]\w*|[\d?@]))/.exec(input.slice(i));
    if (!name) return -1;
    add("var", name[1] ?? name[2], quoted);
    return i + name[0].length - 1;
  };
  for (let i = 0; i < input.length; i++) {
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
          const end = input[i] === "$" ? dollar(i, true) : -1;
          if (end < 0) add("text", input[i], true);
          else i = end;
        }
      }
    } else if (ch === "\\" && i + 1 < input.length) {
      if (input[++i] !== "\n") add("text", input[i], true);
    } else if (ch === "\n") {
      flush();
      tokens.push({ op: ";" });
    } else if (/\s/.test(ch)) flush();
    else if (ch === "#" && !word) {
      while (i + 1 < input.length && input[i + 1] !== "\n") i++;
    } else if (/[;&|><]/.test(ch)) {
      const errors = ch === ">" && (word as Word | null)?.length === 1 && word![0].text === "2" && !word![0].quoted;
      if (errors) word = null;
      flush();
      if (errors && input.slice(i, i + 3) === ">&1") {
        i += 2;
        continue;
      }
      const pair = input.slice(i, i + 2);
      if (pair === "<<") throw new GitError("This terminal reads one line at a time, so << does not work. Use: edit <file>");
      const op = ["&&", "||", ">>"].includes(pair) ? pair : ch;
      i += op.length - 1;
      if (op === "&") throw new GitError("This practice terminal does not run commands in the background with &.");
      tokens.push({ op: errors ? "2>" : op });
    } else {
      const end = ch === "$" ? dollar(i, false) : -1;
      if (end < 0) add("text", ch, false);
      else i = end;
    }
  }
  flush();
  return tokens;
}

export const plain = (w: Word | undefined) => (w?.length === 1 && w[0].kind === "text" && !w[0].quoted ? w[0].text : "");

export function parse(input: string): Statement[] {
  const tokens = tokenize(input);
  let at = 0;
  const op = () => {
    const t = tokens[at];
    return t && "op" in t ? t.op : undefined;
  };
  const key = () => {
    const t = tokens[at];
    return t && "word" in t ? plain(t.word) : "";
  };
  const expect = (word: string) => {
    if (key() !== word) throw new GitError(`syntax error: expected '${word}'`);
    at++;
  };

  function simple(): Simple {
    const cmd: Simple = { words: [], sets: [], redirects: [] };
    for (; at < tokens.length; at++) {
      const t = tokens[at];
      if ("op" in t) {
        if (![">", ">>", "<", "2>"].includes(t.op)) break;
        const next = tokens[++at];
        if (!next || !("word" in next)) throw new GitError(`Name a file after the ${t.op} sign.`);
        cmd.redirects.push({ op: t.op as ">", file: next.word });
        continue;
      }
      const [first, ...more] = t.word;
      const set = !cmd.words.length && first.kind === "text" && !first.quoted && /^([A-Za-z_]\w*)=([^]*)$/.exec(first.text);
      if (set) cmd.sets.push({ name: set[1], value: [{ ...first, text: set[2] }, ...more] });
      else cmd.words.push(t.word);
    }
    if (!cmd.words.length && !cmd.sets.length) throw new GitError(op() ? `syntax error near '${op()}'` : "syntax error: a command is missing");
    return cmd;
  }

  function list(...ends: string[]): Statement[] {
    const out: Statement[] = [];
    let joiner: Joiner = ";";
    while (at < tokens.length) {
      if (op() === ";") {
        joiner = ";";
        at++;
        continue;
      }
      if (ends.includes(key())) break;
      if (key() === "for" || key() === "while") throw new GitError("This practice terminal has no loops.");
      if (key() === "if") {
        at++;
        out.push(condition(joiner));
      } else {
        const not = key() === "!";
        if (not) at++;
        const commands = [simple()];
        while (op() === "|") {
          at++;
          commands.push(simple());
        }
        out.push({ type: "pipe", joiner, not, commands });
      }
      const next = op();
      if (next === "&&" || next === "||") {
        joiner = next;
        at++;
        if (at >= tokens.length) throw new GitError(`syntax error: nothing follows ${next}`);
      } else if (at < tokens.length && next !== ";") throw new GitError("syntax error: put a ; between commands");
    }
    return out;
  }

  function condition(joiner: Joiner): Statement {
    const test = list("then");
    expect("then");
    const then = list("else", "elif", "fi");
    let other: Statement[] = [];
    if (key() === "elif") {
      at++;
      other = [condition(";")];
      return { type: "if", joiner, test, then, other };
    }
    if (key() === "else") {
      at++;
      other = list("fi");
    }
    expect("fi");
    return { type: "if", joiner, test, then, other };
  }

  return list();
}
