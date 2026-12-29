import type { Line, Tree } from "./types";

export function toLines(text: string | undefined): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export const fromLines = (lines: string[]) => (lines.length ? lines.join("\n") + "\n" : "");

/** For each line of a, the index of its partner in b, or -1. Longest common subsequence. */
export function matchLines(a: string[], b: string[]): number[] {
  const n = a.length;
  const m = b.length;
  const len = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const match = new Array<number>(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) match[i++] = j++;
    else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  return match;
}

export type Edit = { op: " " | "+" | "-"; text: string; a: number; b: number };

export function edits(a: string[], b: string[], key = (line: string) => line): Edit[] {
  const match = matchLines(a.map(key), b.map(key));
  const out: Edit[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    if (match[i] === -1) {
      out.push({ op: "-", text: a[i], a: i, b: j });
      continue;
    }
    while (j < match[i]) out.push({ op: "+", text: b[j], a: i, b: j++ });
    out.push({ op: " ", text: b[j], a: i, b: j++ });
  }
  while (j < b.length) out.push({ op: "+", text: b[j], a: a.length, b: j++ });
  return out;
}

const CONTEXT = 3;

/** Runs of neighbouring changed lines, as [first, last] positions in the edit list. */
export function changeBlocks(list: Edit[]): [number, number][] {
  const out: [number, number][] = [];
  list.forEach((e, i) => {
    if (e.op === " ") return;
    const last = out[out.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else out.push([i, i]);
  });
  return out;
}

/** Group change blocks into the hunks a diff would show. */
export function hunkBlocks(blocks: [number, number][]): number[][] {
  const out: number[][] = [];
  blocks.forEach(([first], i) => {
    if (i && first - blocks[i - 1][1] <= CONTEXT * 2 + 1) out[out.length - 1].push(i);
    else out.push([i]);
  });
  return out;
}

const ADDED = "{+";

/** One run of changed lines as words: [-old-]{+new+}. */
function wordRun(before: string[], after: string[]): string[] {
  const split = (lines: string[]) => [...lines.join("\n").matchAll(/(\s*)(\S+)/g)].map(([, space, word]) => ({ space, word }));
  const [a, b] = [split(before), split(after)];
  const match = matchLines(a.map((t) => t.word), b.map((t) => t.word));
  let out = "";
  let j = 0;
  const change = (gone: typeof a, fresh: typeof b) => {
    if (!gone.length && !fresh.length) return;
    const join = (list: typeof a) => list.map((t, i) => (i ? t.space : "") + t.word).join("");
    out += (fresh[0] ?? gone[0]).space;
    if (gone.length) out += join(gone).split("\n").map((l) => `[-${l}-]`).join("\n");
    if (fresh.length) out += join(fresh).split("\n").map((l) => `${ADDED}${l}+}`).join("\n");
  };
  let gone: typeof a = [];
  a.forEach((t, i) => {
    if (match[i] < 0) return void gone.push(t);
    change(gone, b.slice(j, match[i]));
    gone = [];
    out += b[match[i]].space + t.word;
    j = match[i] + 1;
  });
  change(gone, b.slice(j));
  return out.split("\n");
}

function wordHunk(hunk: Edit[]): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < hunk.length; ) {
    if (hunk[i].op === " ") {
      out.push({ text: hunk[i++].text });
      continue;
    }
    let end = i;
    while (end < hunk.length && hunk[end].op !== " ") end++;
    const run = hunk.slice(i, end);
    const lines = wordRun(run.filter((e) => e.op === "-").map((e) => e.text), run.filter((e) => e.op === "+").map((e) => e.text));
    out.push(...lines.map((text): Line => ({ text, tone: text.includes(ADDED) ? "add" : text.includes("[-") ? "del" : undefined })));
    i = end;
  }
  return out;
}

export function showHunk(list: Edit[], first: number, last: number, context = CONTEXT, words = false): Line[] {
  const hunk = list.slice(Math.max(0, first - context), last + context + 1);
  const range = (at: number, count: number) => `${count === 0 ? at : at + 1}${count === 1 ? "" : `,${count}`}`;
  const count = (skip: string) => hunk.filter((e) => e.op !== skip).length;
  return [
    { text: `@@ -${range(hunk[0].a, count("+"))} +${range(hunk[0].b, count("-"))} @@`, tone: "dim" },
    ...(words ? wordHunk(hunk) : hunk).map((e): Line => "tone" in e || !("op" in e) ? e : ({ text: e.op + e.text, tone: e.op === "+" ? "add" : e.op === "-" ? "del" : undefined })),
  ];
}

export interface DiffStyle {
  context?: number;
  /** Ignore changes in spaces. */
  spaces?: "all" | "change";
  words?: boolean;
  /** The old name of a renamed file, and how alike the two are. */
  from?: string;
  score?: number;
  /** git diff -R also swaps the a/ and b/ in front of the names. */
  swapped?: boolean;
}

export const spaceKey = (spaces: DiffStyle["spaces"]) => (line: string) => (spaces === "all" ? line.replace(/\s+/g, "") : spaces ? line.replace(/\s+/g, " ").trimEnd() : line);

export function diffFile(path: string, before: string | undefined, after: string | undefined, style: DiffStyle = {}): Line[] {
  if (before === after && !style.from) return [];
  const { context = CONTEXT, from = path } = style;
  const [a, b] = style.swapped ? ["b", "a"] : ["a", "b"];
  const out: Line[] = [{ text: `diff --git ${a}/${from} ${b}/${path}`, tone: "strong" }];
  if (before === undefined) out.push({ text: "new file mode 100644", tone: "strong" });
  if (after === undefined) out.push({ text: "deleted file mode 100644", tone: "strong" });
  if (style.from) for (const text of [`similarity index ${style.score}%`, `rename from ${from}`, `rename to ${path}`]) out.push({ text, tone: "strong" });
  const list = edits(toLines(before), toLines(after), spaceKey(style.spaces));
  if (!list.some((e) => e.op !== " ")) return out;
  out.push({ text: before === undefined ? "--- /dev/null" : `--- ${a}/${from}`, tone: "strong" });
  out.push({ text: after === undefined ? "+++ /dev/null" : `+++ ${b}/${path}`, tone: "strong" });

  let k = 0;
  while (k < list.length) {
    if (list[k].op === " ") {
      k++;
      continue;
    }
    let last = k;
    for (let n = k; n < list.length && n - last <= context * 2 + 1; n++) if (list[n].op !== " ") last = n;
    out.push(...showHunk(list, k, last, context, style.words));
    k = Math.min(list.length, last + context + 1);
  }
  return out;
}

export interface FileChange {
  path: string;
  kind: "A" | "D" | "M" | "R";
  from?: string;
  score?: number;
}

/** How alike two files are, from 0 to 100, counted in bytes of shared lines as git does. */
function similarity(a: string, b: string): number {
  if (a === b) return 100;
  const size = (t: string) => new TextEncoder().encode(t).length;
  const left = new Map<string, number>();
  for (const l of toLines(a)) left.set(l, (left.get(l) ?? 0) + 1);
  let kept = 0;
  for (const l of toLines(b)) {
    const n = left.get(l) ?? 0;
    if (!n) continue;
    left.set(l, n - 1);
    kept += size(l) + 1;
  }
  return Math.floor((kept * 100) / Math.max(size(a), size(b)));
}

/** The files that differ, with each new file paired to a deleted one that is mostly the same. */
export function fileChanges(a: Tree, b: Tree, paths = changedPaths(a, b), renames = true): FileChange[] {
  const out = paths.map((path): FileChange => ({ path, kind: a[path] === undefined ? "A" : b[path] === undefined ? "D" : "M" }));
  if (!renames) return out;
  const pairs = out.filter((c) => c.kind === "A" && b[c.path]).flatMap((n) => out.filter((c) => c.kind === "D" && a[c.path]).map((o) => ({ n, o, score: similarity(a[o.path], b[n.path]) })));
  const name = (p: string) => p.split("/").pop();
  pairs.sort((x, y) => y.score - x.score || Number(name(y.o.path) === name(y.n.path)) - Number(name(x.o.path) === name(x.n.path)));
  const gone = new Set<string>();
  for (const { n, o, score } of pairs) {
    if (score < 50 || n.kind === "R" || gone.has(o.path)) continue;
    Object.assign(n, { kind: "R", from: o.path, score });
    gone.add(o.path);
  }
  return out.filter((c) => !gone.has(c.path) || c.kind === "R");
}

/** "src/{a.js => b.js}", the short way to write a rename. */
export function renameLabel(from: string, to: string): string {
  const [a, b] = [from.split("/"), to.split("/")];
  let head = 0;
  while (head < Math.min(a.length, b.length) - 1 && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  if (!head && !tail) return `${from} => ${to}`;
  const middle = (p: string[]) => p.slice(head, p.length - tail).join("/");
  return `${a.slice(0, head).map((x) => x + "/").join("")}{${middle(a)} => ${middle(b)}}${tail ? "/" + a.slice(-tail).join("/") : ""}`;
}

export function changedPaths(a: Tree, b: Tree): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort();
}

export function countChanges(before: string | undefined, after: string | undefined, spaces?: DiffStyle["spaces"]) {
  const list = edits(toLines(before), toLines(after), spaceKey(spaces));
  return {
    added: list.filter((e) => e.op === "+").length,
    removed: list.filter((e) => e.op === "-").length,
  };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface MergeLabels {
  ours: string;
  theirs: string;
  /** Settle conflicting lines in favor of one side (merge -X). */
  favor?: "ours" | "theirs";
  /** Show the original lines too: the label for them, and whether shared edges are moved out (zdiff3). */
  base?: string;
  style?: string;
}

/** Three-way line merge, with git-style conflict markers where both sides changed. */
export function mergeText(
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  labels: MergeLabels,
): { text: string; conflict: boolean } {
  const base = toLines(baseText);
  const ours = toLines(oursText);
  const theirs = toLines(theirsText);
  const mo = matchLines(base, ours);
  const mt = matchLines(base, theirs);
  const out: string[] = [];
  let conflict = false;
  let b = 0;
  let o = 0;
  let t = 0;
  while (b < base.length || o < ours.length || t < theirs.length) {
    if (b < base.length && mo[b] === o && mt[b] === t) {
      out.push(base[b]);
      b++;
      o++;
      t++;
      continue;
    }
    let next = b;
    while (next < base.length && (mo[next] === -1 || mt[next] === -1)) next++;
    const oEnd = next < base.length ? mo[next] : ours.length;
    const tEnd = next < base.length ? mt[next] : theirs.length;
    const B = base.slice(b, next);
    let O = ours.slice(o, oEnd);
    let T = theirs.slice(t, tEnd);
    if (same(O, B)) out.push(...T);
    else if (same(T, B) || same(O, T)) out.push(...O);
    else if (labels.favor) out.push(...(labels.favor === "ours" ? O : T));
    else {
      conflict = true;
      const tail: string[] = [];
      const trim = labels.style !== "diff3";
      while (trim && O.length && T.length && O[0] === T[0]) {
        out.push(O[0]);
        O = O.slice(1);
        T = T.slice(1);
      }
      while (trim && O.length && T.length && O[O.length - 1] === T[T.length - 1]) {
        tail.unshift(O[O.length - 1]);
        O = O.slice(0, -1);
        T = T.slice(0, -1);
      }
      out.push(`<<<<<<< ${labels.ours}`, ...O, ...(labels.style?.endsWith("diff3") ? [`||||||| ${labels.base ?? "base"}`, ...B] : []), "=======", ...T, `>>>>>>> ${labels.theirs}`, ...tail);
    }
    b = next;
    o = oEnd;
    t = tEnd;
  }
  return { text: fromLines(out), conflict };
}
