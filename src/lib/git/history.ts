/** Everything that prints history: log, show, diff, and lists of branches and tags. */
import { counted, fail, needHead, Out, parse, type Args, type Command, type Spec } from "./base";
import { changedPaths, countChanges, diffFile, edits, fileChanges, matchLines, renameLabel, showHunk, spaceKey, toLines, type DiffStyle, type FileChange } from "./diff";
import {
  ancestors, between, currentBranch, headTree, isAncestor, matchPath, mergeBase, mustResolve, newestFirst, plural, refsAt, resolve, short, subject, treeOf, visibleTips,
} from "./repo";
import { treeId } from "./sha1";
import type { Commit, Repo, Tree } from "./types";

/* ---------- dates and people ---------- */

const START = Date.UTC(2026, 0, 5, 9, 0);
/** A fixed calendar keeps replays identical: one commit every 37 minutes. */
const moment = (time: number) => new Date(START + time * 37 * 60_000);

export function date(time: number, style = "default"): string {
  const d = moment(time);
  const iso = d.toISOString();
  if (style === "short") return iso.slice(0, 10);
  if (style === "iso" || style === "iso8601") return `${iso.slice(0, 10)} ${iso.slice(11, 19)} +0000`;
  if (style === "iso-strict" || style === "iso8601-strict") return `${iso.slice(0, 19)}Z`;
  if (style === "unix") return String(d.getTime() / 1000);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const month = "JanFebMarAprMayJunJulAugSepOctNovDec".slice(d.getUTCMonth() * 3, d.getUTCMonth() * 3 + 3);
  if (style === "rfc") return `${day}, ${d.getUTCDate()} ${month} ${d.getUTCFullYear()} ${iso.slice(11, 19)} +0000`;
  return `${day} ${month} ${d.getUTCDate()} ${iso.slice(11, 19)} ${d.getUTCFullYear()} +0000`;
}

function ago(r: Repo, time: number): string {
  const minutes = (r.clock - time) * 37;
  if (minutes < 90) return `${plural(minutes, "minute")} ago`;
  if (minutes < 36 * 60) return `${plural(Math.round(minutes / 60), "hour")} ago`;
  return `${plural(Math.round(minutes / 1440), "day")} ago`;
}

const showDate = (r: Repo, time: number, style: string | undefined) => (style === "relative" ? ago(r, time) : date(time, style));

/** "2 days ago", "yesterday" and "2026-01-05", on the simulated calendar. */
function when(r: Repo, text: string): number {
  const now = moment(r.clock).getTime();
  const words = text.trim().toLowerCase().replace(/[._]/g, " ");
  const DAY = 86_400_000;
  if (words === "now") return now;
  if (words === "yesterday") return now - DAY;
  if (words === "today" || words === "midnight") return Math.floor(now / DAY) * DAY;
  const span = /^(\d+|an?) (second|minute|hour|day|week|month|year)s?(?: ago)?$/.exec(words);
  if (span) return now - (Number(span[1]) || 1) * { second: 1000, minute: 60_000, hour: 3_600_000, day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY }[span[2]]!;
  const exact = Date.parse(/^\d{4}-\d\d-\d\d$/.test(text.trim()) ? `${text.trim()}T00:00:00Z` : text);
  return Number.isNaN(exact) ? fail(`fatal: '${text}' is not a date this terminal knows. Try "2 days ago" or 2026-01-05`) : exact;
}

export const mailOf = (c: { author: string; email?: string }) => c.email ?? `${c.author.toLowerCase().replace(/\W+/g, ".")}@example.com`;
export const personOf = (c: { author: string; email?: string }) => `${c.author} <${mailOf(c)}>`;

export function toPattern(text: string, flags: { ignoreCase?: boolean; fixed?: boolean }): RegExp {
  const source = flags.fixed ? text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : text.replace(/\\([|+?(){}])/g, "$1");
  try {
    return new RegExp(source, flags.ignoreCase ? "i" : "");
  } catch {
    return fail(`fatal: '${text}' is not a valid search pattern`);
  }
}

/* ---------- showing differences ---------- */

/** Options that every command that prints a diff understands. */
export const DIFF: Required<Spec> = {
  flags: [
    "--shortstat", "--numstat", "--name-only", "--name-status", "--summary", "-w", "--ignore-all-space", "-b", "--ignore-space-change", "--color-words", "-R",
    "--no-renames", "--minimal", "--patience", "--histogram", "-p", "-u", "--patch", "--full-index", "--text", "-a",
  ],
  values: ["-U", "--unified", "--diff-filter", "--diff-algorithm"],
  optional: ["--stat", "--word-diff", "-M", "--find-renames"],
};
const withDiff = (spec: Spec): Spec => ({
  flags: [...DIFF.flags, ...(spec.flags ?? [])], values: [...DIFF.values, ...(spec.values ?? [])], optional: [...DIFF.optional, ...(spec.optional ?? [])],
});
const SHAPES = ["--stat", "--shortstat", "--numstat", "--name-only", "--name-status", "--summary"];
const wantsDiff = (args: Args) => args.has(...SHAPES, "-p", "-u", "--patch", "-U", "--unified", "--word-diff", "--color-words");

const styleOf = (args?: Args): DiffStyle => ({
  context: args?.get("-U", "--unified") !== undefined ? Number(args.get("-U", "--unified")) : undefined,
  spaces: args?.has("-w", "--ignore-all-space") ? "all" : args?.has("-b", "--ignore-space-change") ? "change" : undefined,
  words: args?.has("--word-diff", "--color-words"),
});

export function diffTrees(out: Out, a: Tree, b: Tree, args?: Args, only?: string[]) {
  if (args?.has("-R")) [a, b] = [b, a];
  const style = styleOf(args);
  let paths = changedPaths(a, b);
  if (only?.length) paths = paths.filter((p) => only.some((s) => matchPath(s, p)));
  if (style.spaces) {
    const same = (p: string) => a[p] !== undefined && b[p] !== undefined && toLines(a[p]).map(spaceKey(style.spaces)).join("\n") === toLines(b[p]).map(spaceKey(style.spaces)).join("\n");
    paths = paths.filter((p) => !same(p));
  }
  let list = fileChanges(a, b, paths, !args?.has("--no-renames"));
  const filter = args?.get("--diff-filter");
  if (filter) {
    const [want, skip] = [filter.replace(/[a-z]/g, ""), filter.replace(/[A-Z]/g, "").toUpperCase()];
    list = list.filter((c) => (!want || want.includes(c.kind)) && !skip.includes(c.kind));
  }
  if (!list.length) return;
  const patch = !args || args.has("-p", "-u", "--patch", "-U", "--unified", "--word-diff", "--color-words") || !args.has(...SHAPES);
  if (args?.has("--name-only")) return list.forEach((c) => out.say(c.path));
  if (args?.has("--name-status")) return list.forEach((c) => out.say(c.from ? `R${String(c.score).padStart(3, "0")}\t${c.from}\t${c.path}` : `${c.kind}\t${c.path}`));
  if (args?.has("--numstat"))
    list.forEach((c) => {
      const n = countChanges(a[c.from ?? c.path], b[c.path], style.spaces);
      out.say(`${n.added}\t${n.removed}\t${c.from ? renameLabel(c.from, c.path) : c.path}`);
    });
  if (args?.has("--stat")) stat(out, a, b, list, style);
  if (args?.has("--shortstat")) {
    const quiet = new Out();
    stat(quiet, a, b, list, style);
    out.add(quiet.lines.slice(-1));
  }
  if (args?.has("--summary")) modes(out, list);
  if (!patch) return;
  if (args?.has(...SHAPES)) out.say("");
  for (const c of list) out.add(diffFile(c.path, a[c.from ?? c.path], b[c.path], { ...style, from: c.from, score: c.score, swapped: args?.has("-R") }));
}

/** "create mode", "delete mode" and "rename" lines. */
export function modes(out: Out, list: FileChange[]) {
  for (const c of list)
    if (c.from) out.say(` rename ${renameLabel(c.from, c.path)} (${c.score}%)`);
    else if (c.kind !== "M") out.say(` ${c.kind === "A" ? "create" : "delete"} mode 100644 ${c.path}`);
}

export function stat(out: Out, a: Tree, b: Tree, list = fileChanges(a, b), style: DiffStyle = {}) {
  if (!list.length) return;
  const rows = list.map((c) => ({ name: c.from ? renameLabel(c.from, c.path) : c.path, ...countChanges(a[c.from ?? c.path], b[c.path], style.spaces) }));
  const most = Math.max(...rows.map((n) => n.added + n.removed));
  const digits = String(most).length;
  let names = Math.max(...rows.map((n) => n.name.length));
  let bar = most;
  // Long bars shrink to fit 80 columns, with git's own arithmetic.
  if (names + digits + 6 + bar > 80) {
    bar = Math.min(bar, Math.max(6, 30 - digits - 6));
    if (names > 80 - digits - 6 - bar) names = 80 - digits - 6 - bar;
    else bar = Math.min(most, 80 - digits - 6 - names);
  }
  const scale = (n: number) => (!n || most <= bar ? n : 1 + Math.floor((n * (bar - 1)) / most));
  for (const { name, added, removed } of rows) {
    let [plus, minus] = [added, removed];
    if (most > bar) {
      const total = Math.max(scale(added + removed), added && removed ? 2 : 0);
      if (added < removed) minus = total - (plus = scale(added));
      else plus = total - (minus = scale(removed));
    }
    const label = name.length > names ? `...${name.slice(-(names - 3)).replace(/^[^/]*(?=\/)/, "")}` : name;
    out.say(` ${label.padEnd(names)} | ${String(added + removed).padStart(digits)} ${"+".repeat(plus)}${"-".repeat(minus)}`);
  }
  out.say(summary(rows.length, rows.reduce((n, x) => n + x.added, 0), rows.reduce((n, x) => n + x.removed, 0)));
}

export function summary(files: number, added: number, removed: number) {
  let text = ` ${plural(files, "file")} changed`;
  if (added || !removed) text += `, ${plural(added, "insertion")}(+)`;
  if (removed || !added) text += `, ${plural(removed, "deletion")}(-)`;
  return text;
}

/** A commit's change without line numbers, to spot the same change under another hash. */
export function patchKey(r: Repo, c: Commit) {
  const before = treeOf(r, c.parents[0]);
  return changedPaths(before, c.tree)
    .flatMap((p) => diffFile(p, before[p], c.tree[p]).filter((l) => !l.text.startsWith("@@")).map((l) => l.text))
    .join("\n");
}

/* ---------- describing commits ---------- */

export const decorate = (refs: string[] | undefined) => (refs?.length ? ` (${refs.join(", ")})` : "");

export function describe(r: Repo, out: Out, c: Commit, refs?: string[], dates?: string, mark = "") {
  out.say(`commit ${mark}${c.id}${decorate(refs)}`, "strong");
  if (c.parents.length > 1) out.say(`Merge: ${c.parents.map(short).join(" ")}`);
  out.say(`Author: ${personOf(c)}\nDate:   ${showDate(r, c.time, dates)}\n`);
  c.message.split("\n").forEach((l) => out.say(l ? `    ${l}` : ""));
  if (r.notes[c.id] !== undefined) out.say(`\nNotes:\n${r.notes[c.id].split("\n").map((l) => `    ${l}`).join("\n")}`);
}

const NAMED: Record<string, string> = {
  oneline: "%H%d %s",
  short: "commit %H%d%nAuthor: %an <%ae>%n%n    %s%n",
  medium: "",
  full: "commit %H%d%nAuthor: %an <%ae>%nCommit: %cn <%ce>%n%n    %s%n",
  fuller: "commit %H%d%nAuthor:     %an <%ae>%nAuthorDate: %ad%nCommit:     %cn <%ce>%nCommitDate: %cd%n%n    %s%n",
  reference: "%h (%s, %as)",
};

/** Fill in %h, %s and the other placeholders of --format. */
function fillFormat(r: Repo, c: Commit, format: string, refs: string[], dates: string | undefined, mark: string): string {
  const person: Record<string, () => string> = {
    n: () => c.author, e: () => mailOf(c), l: () => mailOf(c).split("@")[0], d: () => showDate(r, c.time, dates), r: () => ago(r, c.time), t: () => date(c.time, "unix"),
    i: () => date(c.time, "iso"), I: () => date(c.time, "iso-strict"), s: () => date(c.time, "short"), D: () => date(c.time, "rfc"),
  };
  const field: Record<string, () => string> = {
    H: () => c.id, h: () => short(c.id), T: () => treeId(c.tree), t: () => treeId(c.tree).slice(0, 7), P: () => c.parents.join(" "), p: () => c.parents.map(short).join(" "),
    s: () => subject(c), b: () => c.message.split("\n").slice(2).map((l) => l + "\n").join(""), B: () => `${c.message}\n`, f: () => subject(c).replace(/[^\w.]+/g, "-").replace(/^-|-$/g, ""),
    N: () => r.notes[c.id] ?? "", d: () => decorate(refs), D: () => refs.join(", "), n: () => "\n", m: () => mark || ">", "%": () => "%",
  };
  let pad: { width: number; right: boolean } | null = null;
  return format.replace(/%(?:C(?:\([^)]*\)|red|green|blue|reset)|([<>])>?\((\d+)[^)]*\)|x([0-9a-f]{2})|([ac])([neldrtiIsD])|([HhTtPpsbBfNdDnm%]))/g, (_all, side, width, hex, who, detail, simple) => {
    if (side) {
      pad = { width: Number(width), right: side === ">" };
      return "";
    }
    const text = hex ? String.fromCharCode(parseInt(hex, 16)) : who ? person[detail]() : simple ? field[simple]() : "";
    if (!pad || (!who && !simple)) return text;
    const { width: w, right } = pad;
    pad = null;
    return right ? text.padStart(w) : text.padEnd(w);
  });
}

/** The format somebody asked for, or null for the usual layout. */
function formatOf(args: Args): string | null {
  const named = args.get("--format", "--pretty");
  if (named === undefined) return args.has("--oneline") ? "%h%d %s" : null;
  if (Object.hasOwn(NAMED, named)) return NAMED[named] || null;
  if (!/^t?format:/.test(named) && !named.includes("%")) fail(`fatal: invalid --pretty format: ${named}`);
  return named.replace(/^t?format:/, "");
}

/* ---------- choosing commits ---------- */

export function range(r: Repo, revs: string[]): Commit[] {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const rev of revs) {
    const m = /^(.*?)(\.{2,3})(.*)$/.exec(rev);
    if (m) {
      const [a, b] = [mustResolve(r, m[1] || "HEAD"), mustResolve(r, m[3] || "HEAD")];
      if (m[2] === "..") {
        exclude.push(a);
        include.push(b);
      } else {
        include.push(a, b);
        const base = mergeBase(r, a, b);
        if (base) exclude.push(base);
      }
    } else if (rev.startsWith("^")) exclude.push(mustResolve(r, rev.slice(1)));
    else include.push(mustResolve(r, rev));
  }
  const skip = ancestors(r, ...exclude);
  return newestFirst(r, [...ancestors(r, ...include)].filter((id) => !skip.has(id)));
}

/** The order `git log --graph` uses: finish one line of work before starting the next. */
function topological(list: Commit[]): Commit[] {
  const byId = new Map(list.map((c) => [c.id, c]));
  const children = new Map<string, number>();
  for (const c of list) for (const p of c.parents) children.set(p, (children.get(p) ?? 0) + 1);
  const stack = list.filter((c) => !children.get(c.id)).reverse();
  const out: Commit[] = [];
  while (stack.length) {
    const c = stack.pop()!;
    out.push(c);
    for (const p of c.parents) {
      children.set(p, children.get(p)! - 1);
      if (!children.get(p) && byId.has(p)) stack.push(byId.get(p)!);
    }
  }
  return out;
}

const isRevish = (r: Repo, arg: string) => /\.\.(?!\/|$)|^[^/]+\.\.$/.test(arg) || arg.startsWith("^") || !!resolve(r, arg);

export function splitRevs(r: Repo, args: Args): { revs: string[]; paths: string[] } {
  if (args.paths) return { revs: args.rest, paths: args.paths };
  const at = args.rest.findIndex((a) => !isRevish(r, a));
  if (at === -1) return { revs: args.rest, paths: [] };
  const paths = args.rest.slice(at);
  const known = [...Object.keys(r.work), ...Object.keys(r.index), ...Object.keys(headTree(r))];
  for (const p of paths) if (!known.some((k) => matchPath(p, k))) mustResolve(r, p);
  return { revs: args.rest.slice(0, at), paths };
}

/** Which commits to walk and which to leave out. Shared by log, rev-list and shortlog. */
export const WALK: Required<Spec> = {
  flags: [
    "--all", "--branches", "--tags", "--remotes", "--reverse", "--merges", "--no-merges", "--first-parent", "--follow", "-i", "--regexp-ignore-case", "-E", "-F", "-P", "--fixed-strings", "--extended-regexp",
    "--invert-grep", "--all-match", "--left-right", "--left-only", "--right-only", "--cherry-pick", "--simplify-by-decoration", "--topo-order", "--date-order", "--author-date-order",
  ],
  values: ["-n", "--max-count", "--skip", "--author", "--committer", "--grep", "--since", "--after", "--until", "--before", "-S", "-G", "--max-parents", "--min-parents"],
  optional: [],
};

export function walk(r: Repo, args: Args): { list: Commit[]; paths: string[]; mark: (c: Commit) => string } {
  const { revs, paths } = splitRevs(r, args);
  const tips = [
    ...(args.has("--branches") ? Object.values(r.branches) : []), ...(args.has("--tags") ? Object.values(r.tags) : []), ...(args.has("--remotes") ? Object.values(r.remoteRefs) : []),
  ];
  const some = args.has("--branches", "--tags", "--remotes");
  let list = args.has("--all") ? newestFirst(r, ancestors(r, ...visibleTips(r))) : range(r, revs.length || some ? [...revs, ...tips] : ["HEAD"]);
  if (args.has("--first-parent")) {
    const line = new Set<string>();
    for (let c: Commit | undefined = list[0]; c; c = r.commits[c.parents[0]]) line.add(c.id);
    list = list.filter((c) => line.has(c.id));
  }
  const sides = /^(.*?)\.\.\.(.*)$/.exec(revs[0] ?? "");
  const left = sides ? ancestors(r, mustResolve(r, sides[1] || "HEAD")) : new Set<string>();
  const mark = (c: Commit) => (!args.has("--left-right") ? "" : left.has(c.id) ? "<" : ">");
  if (args.has("--cherry-pick") && sides) {
    const keys = (side: boolean) => new Set(list.filter((c) => left.has(c.id) === side).map((c) => patchKey(r, c)));
    const both = [keys(true), keys(false)];
    list = list.filter((c) => c.parents.length > 1 || !both.every((k) => k.has(patchKey(r, c))));
  }
  if (args.has("--left-only", "--right-only")) list = list.filter((c) => left.has(c.id) === args.has("--left-only"));
  const flags = { ignoreCase: args.has("-i", "--regexp-ignore-case"), fixed: args.has("-F", "--fixed-strings") };
  const patterns = (name: string) => args.all(name).map((t) => toPattern(t, flags));
  const [authors, greps] = [[...patterns("--author"), ...patterns("--committer")], patterns("--grep")];
  const [since, until] = [args.get("--since", "--after"), args.get("--until", "--before")].map((t) => (t === undefined ? undefined : when(r, t)));
  const [text, pattern] = [args.get("-S"), args.get("-G")];
  const count = (t: string | undefined) => (t ?? "").split(text!).length;
  const touches = (c: Commit) => {
    const before = treeOf(r, c.parents[0]);
    return changedPaths(before, c.tree).filter((p) => !paths.length || paths.some((s) => matchPath(s, p))).some((p) =>
      text !== undefined ? count(before[p]) !== count(c.tree[p])
      : diffFile(p, before[p], c.tree[p]).some((l) => (l.tone === "add" || l.tone === "del") && toPattern(pattern!, flags).test(l.text.slice(1))));
  };
  const parents = (c: Commit) => c.parents.length >= Number(args.get("--min-parents") ?? 0) && c.parents.length <= Number(args.get("--max-parents") ?? 99);
  // --follow keeps going under the old name when a file was renamed.
  let names = paths;
  const inPaths = (c: Commit) => {
    const before = treeOf(r, c.parents[0]);
    const hit = c.parents.length < 2 && fileChanges(before, c.tree).find((x) => names.some((s) => matchPath(s, x.path)));
    if (args.has("--follow") && hit && hit.from) names = [hit.from];
    return changedPaths(before, c.tree).some((p) => paths.some((s) => matchPath(s, p))) && (c.parents.length < 2 || c.parents.every((p) => changedPaths(treeOf(r, p), c.tree).some((x) => paths.some((s) => matchPath(s, x))))) || !!hit;
  };
  const labels = refsAt(r);
  list = list.filter((c) =>
    (!paths.length || inPaths(c)) &&
    (!authors.length || authors.some((p) => p.test(personOf(c)))) &&
    (!greps.length || (args.has("--all-match") ? greps.every((p) => p.test(c.message)) : greps.some((p) => p.test(c.message))) !== args.has("--invert-grep")) &&
    (!args.has("--merges") || c.parents.length > 1) && (!args.has("--no-merges") || c.parents.length < 2) && parents(c) &&
    (since === undefined || moment(c.time).getTime() >= since) && (until === undefined || moment(c.time).getTime() <= until) &&
    (!args.has("--simplify-by-decoration") || !!labels[c.id] || !c.parents.length) &&
    ((text === undefined && pattern === undefined) || (c.parents.length < 2 && touches(c))));
  if (args.has("--topo-order")) list = topological(list);
  list = list.slice(Number(args.get("--skip") ?? 0));
  const max = args.get("-n", "--max-count");
  if (max !== undefined) list = list.slice(0, Number(max));
  return { list, paths, mark };
}

/* ---------- log, show and diff ---------- */

/** The bars and stars of --graph, one commit at a time. */
class Graph {
  columns: string[] = [];
  shown: Set<string>;
  constructor(list: Commit[]) {
    this.shown = new Set(list.map((c) => c.id));
  }
  private bars = (n: number) => "| ".repeat(n);
  add(c: Commit, body: Out, out: Out, said = Infinity) {
    const { columns } = this;
    let at = columns.indexOf(c.id);
    if (at < 0) at = columns.push(c.id) - 1;
    const first = columns.map((_, i) => (i === at ? "*" : "|")).join(" ") + " ";
    const width = columns.length;
    const edges: string[] = [];
    const parents = c.parents.filter((p) => this.shown.has(p));
    if (!parents.length) columns.splice(at, 1);
    else {
      columns[at] = parents[0];
      parents.slice(1).forEach((p, i) => {
        if (columns.includes(p)) return;
        columns.splice(at + 1 + i, 0, p);
        if (!i) edges.push(`${this.bars(at)}|\\${columns.slice(at + 2).map(() => " \\").join("")}`);
      });
      for (let j = columns.length - 1; j > 0; j--)
        if (columns.indexOf(columns[j]) < j) {
          columns.splice(j, 1);
          edges.push(`${this.bars(j - 1)}|/${columns.slice(j).map(() => " /").join("")}`);
        }
    }
    // Lines below the commit share the row with the edges, as in git.
    const pad = () => (edges.shift() ?? columns.map(() => "|").join(" ")).padEnd(Math.max(width, columns.length) * 2);
    body.lines.forEach((l, i) => {
      // The list of changed files starts below the edges.
      if (i === said) edges.splice(0).forEach((e) => out.say(e));
      out.lines.push({ ...l, text: (i ? pad() : first) + l.text });
    });
    edges.forEach((e) => out.say(e));
  }
}

/** git log -L 3,8:file, the story of a few lines. */
function lineLog(r: Repo, out: Out, args: Args, list: Commit[]) {
  const [, from, to, file] = /^(\d+),(\+?\d+):(.+)$/.exec(args.get("-L")!) ?? fail("fatal: write the lines like this: git log -L 3,8:<file>");
  let [first, last] = [Number(from) - 1, (to.startsWith("+") ? Number(from) + Number(to) - 1 : Number(to)) - 1];
  let shown = 0;
  for (const c of list) {
    if (c.tree[file] === undefined) {
      if (!shown) fail(`fatal: There is no path ${file} in the commit`);
      return;
    }
    const before = treeOf(r, c.parents[0])[file];
    const [old, now] = [toLines(before), toLines(c.tree[file])];
    if (first >= now.length) fail(`fatal: file ${file} has only ${plural(now.length, "line")}`);
    const rows = edits(old, now);
    const inside = rows.filter((e) => (e.op === "-" ? e.b >= first && e.b <= last + 1 : e.b >= first && e.b <= last));
    if (inside.some((e) => e.op !== " ")) {
      if (shown++ && !args.has("--oneline")) out.say("");
      const names = args.has("--no-decorate") || out.piped ? undefined : refsAt(r)[c.id];
      if (args.has("--oneline")) out.say(`${short(c.id)}${decorate(names)} ${subject(c)}`);
      else describe(r, out, c, refsAt(r)[c.id]);
      if (!args.has("-s", "--no-patch")) {
        out.say("");
        out.add(diffFile(file, before, c.tree[file]).filter((l) => /^(diff|new file|---|\+\+\+) /.test(l.text)).slice(0, before === undefined ? 4 : 3));
        out.add(showHunk(inside, 0, inside.length - 1, 0));
      }
    }
    const kept = inside.filter((e) => e.op !== "+");
    if (!kept.length) return;
    [first, last] = [kept[0].a, kept[kept.length - 1].a];
  }
}

const LOG: Spec = {
  flags: ["--oneline", "--graph", "--no-decorate", "--abbrev-commit", "--no-abbrev-commit", "-s", "--no-patch", "-g", "--walk-reflogs", "--show-signature", "--relative-date"],
  values: ["--format", "--pretty", "--date", "-L"],
  optional: ["--decorate"],
};

export const log: Command = {
  usage: "git log [--oneline] [--graph] [--all] [-n <count>] [<range>] [-- <file>]",
  summary: "Show the commit history",
  run(r, argv, out) {
    const base = withDiff(LOG);
    const args = parse("log", counted(argv), { flags: [...base.flags!, ...WALK.flags], values: [...base.values!, ...WALK.values], optional: base.optional });
    if (!args.has("--all")) needHead(r);
    if (args.has("-g", "--walk-reflogs"))
      return r.reflog.slice(0, Number(args.get("-n", "--max-count") ?? r.reflog.length)).forEach((e, i) => out.say(`${short(e.id)} HEAD@{${i}}: ${e.message}`));
    const { paths, mark, ...walked } = walk(r, args);
    let { list } = walked;
    if (args.has("--graph")) list = topological(list);
    if (args.has("-L")) return lineLog(r, out, args, list);
    if (args.has("--reverse")) list.reverse();
    const refs = args.has("--no-decorate") || (out.piped && !args.has("--decorate")) ? {} : refsAt(r);
    const labels = refsAt(r);
    const format = formatOf(args);
    const dates = args.has("--relative-date") ? "relative" : args.get("--date");
    const graph = args.has("--graph") ? new Graph(list) : null;
    const loose = args.get("--format", "--pretty");
    list.forEach((c, n) => {
      const body = new Out();
      if (format === null) {
        describe(r, body, c, refs[c.id], dates, mark(c) && `${mark(c)} `);
        if (args.has("--abbrev-commit")) body.lines[0].text = body.lines[0].text.replace(c.id, short(c.id));
      } else {
        const text = fillFormat(r, c, format, (loose && loose.includes("%") ? labels : refs)[c.id] ?? [], dates, mark(c));
        body.say(args.has("--oneline") || (args.has("--left-right") && !format.includes("%m")) ? `${mark(c) && `${mark(c)} `}${text}` : text);
      }
      const said = body.lines.length;
      if (wantsDiff(args) && !args.has("-s", "--no-patch") && c.parents.length < 2) {
        const changes = new Out();
        diffTrees(changes, treeOf(r, c.parents[0]), c.tree, args, paths);
        // Only the one-line layout goes without a blank line in front.
        if (changes.lines.length && !(args.has("--oneline") || args.get("--format", "--pretty") === "oneline")) body.say("");
        body.add(changes.lines);
      }
      const gap = format === null && n < list.length - 1;
      if (graph) {
        if (gap) body.say("");
        graph.add(c, body, out, said);
        out.lines.forEach((l) => (l.text = l.text.trimEnd()));
      } else {
        out.add(body.lines);
        if (gap) out.say("");
      }
    });
  },
};

export const show: Command = {
  usage: "git show [<commit>]  |  git show <commit>:<file>",
  summary: "Show one commit and the change it made",
  run(r, argv, out) {
    const args = parse("show", argv, withDiff({ flags: ["--oneline", "-s", "--no-patch", "--abbrev-commit", "--no-decorate"], values: ["--format", "--pretty", "--date"], optional: ["--decorate"] }));
    needHead(r);
    const [revs, paths] = args.paths ? [args.rest, args.paths] : [args.rest, []];
    for (const rev of revs.length ? revs : ["HEAD"]) {
      const colon = rev.startsWith(":/") ? -1 : rev.indexOf(":");
      if (colon >= 0) {
        const file = rev.slice(colon + 1).replace(/^\.\//, r.cwd ? r.cwd + "/" : "");
        const stage = colon === 0 && /^([123]):(.+)$/.exec(file);
        const side = stage && r.conflicts[stage[2]]?.[(["base", "ours", "theirs"] as const)[Number(stage[1]) - 1]];
        const tree = colon ? treeOf(r, mustResolve(r, rev.slice(0, colon))) : r.index;
        const text = stage ? side || fail(`fatal: path '${stage[2]}' is in the index, but not at stage ${stage[1]}`) : tree[file];
        if (text === undefined) {
          const inside = Object.keys(tree).filter((p) => p.startsWith(file.replace(/\/$/, "") + "/") || !file);
          if (!inside.length) fail(`fatal: path '${file}' does not exist in '${rev.slice(0, colon)}'`);
          const at = file ? file.replace(/\/$/, "").length + 1 : 0;
          out.say(`tree ${rev}\n`);
          [...new Set(inside.map((p) => p.slice(at).replace(/\/.*/, "/")))].sort().forEach((p) => out.say(p));
          continue;
        }
        toLines(text).forEach((l) => out.say(l));
        continue;
      }
      const c = r.commits[mustResolve(r, rev)];
      if (r.tagNotes[rev] !== undefined && r.tags[rev]) out.say(`tag ${rev}\nTagger: ${personOf(c)}\nDate:   ${date(c.time)}\n\n${r.tagNotes[rev]}\n`);
      const [format, refs] = [formatOf(args), args.has("--no-decorate") ? [] : (refsAt(r)[c.id] ?? [])];
      if (format === null) describe(r, out, c, refs, args.get("--date"));
      else {
        const text = fillFormat(r, c, format, refs, args.get("--date"), "");
        if (text) out.say(text);
      }
      if (args.has("-s", "--no-patch") || c.parents.length > 1) continue;
      const changes = new Out();
      diffTrees(changes, treeOf(r, c.parents[0]), c.tree, args, paths);
      if (changes.lines.length && !args.has("--oneline") && out.lines.length) out.say("");
      out.add(changes.lines);
    }
  },
};

export const diff: Command = {
  usage: "git diff [--staged] [<commit> [<commit>]] [-- <file>]",
  summary: "Show changes line by line",
  run(r, argv, out) {
    const args = parse("diff", argv, withDiff({ flags: ["--staged", "--cached", "--quiet", "--exit-code", "--merge-base", "--no-index", "--ours", "--theirs", "--base"] }));
    if (args.has("--no-index")) {
      const [x, y] = args.rest.map((p) => r.work[p] ?? fail(`error: Could not access '${p}'`));
      const quiet = diffFile(args.rest[1], x, y, { ...styleOf(args) });
      if (quiet[0]) quiet[0].text = `diff --git a/${args.rest[0]} b/${args.rest[1]}`;
      out.add(quiet.map((l) => (l.text.startsWith("--- a/") ? { ...l, text: `--- a/${args.rest[0]}` } : l)));
      out.ok = !quiet.length;
      return;
    }
    // Two files out of two commits: git diff main:a.txt topic:a.txt
    if (args.rest.length === 2 && args.rest.every((x) => /^[^:]*:./.test(x) && !x.startsWith(":/"))) {
      const text = args.rest.map((x) => {
        const [rev, path] = [x.slice(0, x.indexOf(":")), x.slice(x.indexOf(":") + 1)];
        return { path, text: (rev ? treeOf(r, mustResolve(r, rev)) : r.index)[path] ?? fail(`fatal: path '${path}' does not exist in '${rev}'`) };
      });
      return out.add(diffFile(text[1].path, text[0].text, text[1].text, styleOf(args)));
    }
    const { revs, paths } = splitRevs(r, args);
    const work: Tree = {};
    for (const p of Object.keys(r.index)) if (r.work[p] !== undefined) work[p] = r.work[p];
    let [a, b]: [Tree, Tree] = [r.index, work];
    const staged = args.has("--staged", "--cached");
    const dots = /^(.*?)(\.{2,3})(.*)$/.exec(revs[0] ?? "");
    const result = new Out();
    const base = (x: string, y: string) => (args.has("--merge-base") ? mergeBase(r, x, y) ?? fail("fatal: no merge base found") : x);
    if (dots) {
      const [x, y] = [mustResolve(r, dots[1] || "HEAD"), mustResolve(r, dots[3] || "HEAD")];
      [a, b] = [treeOf(r, dots[2] === "..." ? mergeBase(r, x, y) : x), treeOf(r, y)];
    } else if (staged) [a, b] = [revs[0] ? treeOf(r, base(mustResolve(r, revs[0]), needHead(r))) : headTree(r), r.index];
    else if (revs.length === 2) [a, b] = [treeOf(r, base(mustResolve(r, revs[0]), mustResolve(r, revs[1]))), treeOf(r, mustResolve(r, revs[1]))];
    else if (revs.length === 1) a = treeOf(r, base(mustResolve(r, revs[0]), needHead(r)));
    else
      for (const p of Object.keys(r.conflicts)) {
        if (paths.length && !paths.some((s) => matchPath(s, p))) continue;
        const side = args.has("--ours") ? "ours" : args.has("--theirs") ? "theirs" : args.has("--base") ? "base" : null;
        if (side) {
          result.say(`* Unmerged path ${p}`);
          result.add(diffFile(p, r.conflicts[p][side], r.work[p], styleOf(args)));
        } else if (args.has("--name-only")) result.say(p);
        else if (args.has("--name-status")) result.say(`U\t${p}`);
        else {
          result.say(`diff --cc ${p}`, "strong");
          toLines(r.work[p]).forEach((l) => result.say(`  ${l}`, /^(<{7}|={7}|>{7}|\|{7})/.test(l) ? "strong" : undefined));
        }
      }
    diffTrees(result, a, b, args, paths);
    if (!args.has("--quiet")) out.add(result.lines);
    if (args.has("--quiet", "--exit-code")) out.ok = !result.lines.length;
  },
};

/* ---------- lists of branches and tags ---------- */

export interface Ref {
  /** refs/heads/main */
  full: string;
  name: string;
  id: string;
  kind: "branch" | "remote" | "tag";
}

export function listRefs(r: Repo): Ref[] {
  const make = (kind: Ref["kind"], prefix: string, refs: Record<string, string>) =>
    Object.keys(refs).sort().map((name): Ref => ({ full: `refs/${prefix}/${name}`, name, id: refs[name], kind }));
  return [...make("branch", "heads", r.branches), ...make("remote", "remotes", r.remoteRefs), ...make("tag", "tags", r.tags)];
}

export function tracking(r: Repo, branch: string): { ahead: number; behind: number } | "gone" | null {
  const up = r.upstream[branch];
  if (!up) return null;
  const theirs = r.remoteRefs[up];
  if (!theirs) return "gone";
  return { ahead: between(r, theirs, r.branches[branch]).length, behind: between(r, r.branches[branch], theirs).length };
}

export function trackLabel(r: Repo, branch: string): string {
  const t = tracking(r, branch);
  if (!t || t === "gone") return t ?? "";
  return [t.ahead && `ahead ${t.ahead}`, t.behind && `behind ${t.behind}`].filter(Boolean).join(", ");
}

/** Numbers inside a name count as numbers, so v1.10 comes after v1.9. */
const versions = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export function sortRefs(r: Repo, refs: Ref[], keys: string[]): Ref[] {
  const list = [...refs];
  for (const typed of keys) {
    const [back, key] = [typed.startsWith("-"), typed.replace(/^-/, "")];
    const by =
      /^(committer|author|creator|tagger)date$/.test(key) ? (a: Ref, b: Ref) => r.commits[a.id].time - r.commits[b.id].time
      : /^(version|v):refname$/.test(key) ? (a: Ref, b: Ref) => versions(a.name, b.name)
      : key === "refname" ? (a: Ref, b: Ref) => (a.full < b.full ? -1 : 1)
      : key === "subject" || key === "authorname" || key === "objectname" ? (a: Ref, b: Ref) => (fillRef(r, a, `%(${key})`) < fillRef(r, b, `%(${key})`) ? -1 : 1)
      : fail(`fatal: unknown field name: ${key}`);
    list.sort((a, b) => (back ? -by(a, b) : by(a, b)));
  }
  return list;
}

/** Fill in %(refname:short) and its relatives. */
export function fillRef(r: Repo, ref: Ref, format: string): string {
  const c = r.commits[ref.id];
  const up = ref.kind === "branch" ? r.upstream[ref.name] : undefined;
  const note = ref.kind === "tag" ? r.tagNotes[ref.name] : undefined;
  return format.replace(/%(?:\((\*?)([a-z:=0-9-]+)\)|([0-9a-f]{2})|(%))/gi, (_all, _star, atom: string | undefined, hex: string | undefined) => {
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (!atom) return "%";
    const [name, detail] = atom.split(/:(.*)/);
    if (/^(committer|author|creator|tagger)date$/.test(name)) return showDate(r, c.time, detail);
    switch (name) {
      case "refname": return detail === "short" ? ref.name : detail?.startsWith("lstrip=") || detail?.startsWith("strip=") ? ref.full.split("/").slice(Number(detail.split("=")[1])).join("/") : ref.full;
      case "objectname": return detail ? ref.id.slice(0, Number(detail.split("=")[1]) || 7) : ref.id;
      case "objecttype": return note === undefined ? "commit" : "tag";
      case "upstream": return !up ? "" : detail === "short" ? up : detail?.startsWith("track") ? (trackLabel(r, ref.name) && `[${trackLabel(r, ref.name)}]`) : `refs/remotes/${up}`;
      case "HEAD": return ref.kind === "branch" && ref.name === currentBranch(r) ? "*" : " ";
      case "subject": return (note ?? c.message).split("\n")[0];
      case "contents": return detail === "subject" ? (note ?? c.message).split("\n")[0] : (note ?? c.message);
      case "authorname": case "committername": case "taggername": return c.author;
      case "authoremail": case "committeremail": return `<${mailOf(c)}>`;
      case "color": return "";
      default: return fail(`fatal: unknown field name: ${atom}`);
    }
  });
}

/** --contains, --merged, --points-at and name patterns, for branch, tag and for-each-ref. */
export const REFS: Required<Spec> = { flags: [], values: ["--sort", "--format", "--points-at"], optional: ["--contains", "--no-contains", "--merged", "--no-merged"] };

export function pickRefs(r: Repo, refs: Ref[], args: Args): Ref[] {
  const at = (name: string) => (args.has(name) ? mustResolve(r, args.get(name) || "HEAD") : null);
  const [holds, lacks, merged, open, points] = ["--contains", "--no-contains", "--merged", "--no-merged", "--points-at"].map(at);
  const list = refs.filter((x) =>
    (!holds || isAncestor(r, holds, x.id)) && (!lacks || !isAncestor(r, lacks, x.id)) && (!merged || isAncestor(r, x.id, merged)) && (!open || !isAncestor(r, x.id, open)) && (!points || x.id === points));
  return sortRefs(r, list, args.all("--sort"));
}

/** `--merged main` may be written with a space, which the parser cannot know. */
export function joinValues(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const next = argv[i + 1];
    if (REFS.optional.includes(argv[i]) && next && !next.startsWith("-")) out.push(`${argv[i]}=${argv[++i]}`);
    else out.push(argv[i]);
  }
  return out;
}

export const nameFits = (patterns: string[], name: string) =>
  !patterns.length || patterns.some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(name));

/** Who wrote each line of a file, as of one commit. */
export function owners(r: Repo, from: Commit, file: string): Commit[] {
  let c: Commit | undefined = from;
  let text = toLines(c.tree[file]);
  const owner = new Array<Commit | null>(text.length).fill(null);
  let where = text.map((_, i) => i);
  while (c && owner.includes(null)) {
    const parent: Commit | undefined = c.parents.map((p) => r.commits[p]).find((p) => p.tree[file] === c!.tree[file]) ?? r.commits[c.parents[0]];
    const older = toLines(parent?.tree[file]);
    const match = matchLines(text, older);
    where = where.map((at, i) => {
      if (owner[i] || at < 0) return -1;
      if (match[at] < 0) owner[i] = c!;
      return match[at];
    });
    text = older;
    c = parent;
  }
  return owner as Commit[];
}

export const headCommit = (r: Repo) => r.commits[needHead(r)];

