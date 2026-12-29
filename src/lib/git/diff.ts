import type { Line, Tree } from "./types";

export function toLines(text: string | undefined): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

const fromLines = (lines: string[]) => (lines.length ? lines.join("\n") + "\n" : "");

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

type Edit = { op: " " | "+" | "-"; text: string; a: number; b: number };

function edits(a: string[], b: string[]): Edit[] {
  const match = matchLines(a, b);
  const out: Edit[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    if (match[i] === -1) {
      out.push({ op: "-", text: a[i], a: i, b: j });
      continue;
    }
    while (j < match[i]) out.push({ op: "+", text: b[j], a: i, b: j++ });
    out.push({ op: " ", text: a[i], a: i, b: j++ });
  }
  while (j < b.length) out.push({ op: "+", text: b[j], a: a.length, b: j++ });
  return out;
}

const CONTEXT = 3;

export function diffFile(path: string, before: string | undefined, after: string | undefined): Line[] {
  if (before === after) return [];
  const out: Line[] = [{ text: `diff --git a/${path} b/${path}`, tone: "strong" }];
  if (before === undefined) out.push({ text: "new file mode 100644", tone: "strong" });
  if (after === undefined) out.push({ text: "deleted file mode 100644", tone: "strong" });
  const list = edits(toLines(before), toLines(after));
  if (!list.some((e) => e.op !== " ")) return out;
  out.push({ text: before === undefined ? "--- /dev/null" : `--- a/${path}`, tone: "strong" });
  out.push({ text: after === undefined ? "+++ /dev/null" : `+++ b/${path}`, tone: "strong" });

  let k = 0;
  while (k < list.length) {
    if (list[k].op === " ") {
      k++;
      continue;
    }
    const start = Math.max(0, k - CONTEXT);
    let last = k;
    for (let n = k; n < list.length && n - last <= CONTEXT * 2; n++) if (list[n].op !== " ") last = n;
    const end = Math.min(list.length, last + CONTEXT + 1);
    const hunk = list.slice(start, end);
    const range = (first: number, count: number) =>
      `${count === 0 ? first : first + 1}${count === 1 ? "" : `,${count}`}`;
    const aCount = hunk.filter((e) => e.op !== "+").length;
    const bCount = hunk.filter((e) => e.op !== "-").length;
    out.push({ text: `@@ -${range(hunk[0].a, aCount)} +${range(hunk[0].b, bCount)} @@`, tone: "dim" });
    for (const e of hunk)
      out.push({ text: e.op + e.text, tone: e.op === "+" ? "add" : e.op === "-" ? "del" : undefined });
    k = end;
  }
  return out;
}

export function changedPaths(a: Tree, b: Tree): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort();
}

export function countChanges(before: string | undefined, after: string | undefined) {
  const list = edits(toLines(before), toLines(after));
  return {
    added: list.filter((e) => e.op === "+").length,
    removed: list.filter((e) => e.op === "-").length,
  };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Three-way line merge, with git-style conflict markers where both sides changed. */
export function mergeText(
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  labels: { ours: string; theirs: string },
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
    else {
      conflict = true;
      const tail: string[] = [];
      while (O.length && T.length && O[0] === T[0]) {
        out.push(O[0]);
        O = O.slice(1);
        T = T.slice(1);
      }
      while (O.length && T.length && O[O.length - 1] === T[T.length - 1]) {
        tail.unshift(O[O.length - 1]);
        O = O.slice(0, -1);
        T = T.slice(0, -1);
      }
      out.push(`<<<<<<< ${labels.ours}`, ...O, "=======", ...T, `>>>>>>> ${labels.theirs}`, ...tail);
    }
    b = next;
    o = oEnd;
    t = tEnd;
  }
  return { text: fromLines(out), conflict };
}
