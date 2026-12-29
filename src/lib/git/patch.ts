import { fromLines, toLines } from "./diff";
import { GitError, type Tree } from "./types";

interface FilePatch {
  from: string | null;
  to: string | null;
  hunks: { start: number; lines: string[] }[];
}

/** Read a unified diff, such as `git diff` or `git format-patch` writes. */
export function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    const file = files[files.length - 1];
    if (head) files.push({ from: head[1], to: head[2], hunks: [] });
    else if (file && line.startsWith("new file mode")) file.from = null;
    else if (file && line.startsWith("deleted file mode")) file.to = null;
    const at = file && /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (!at) continue;
    let [old, now] = [Number(at[2] ?? 1), Number(at[3] ?? 1)];
    const hunk = { start: Number(at[1]), lines: [] as string[] };
    while ((old > 0 || now > 0) && ++i < lines.length) {
      const row = lines[i] === "" ? " " : lines[i];
      if (row[0] !== "+") old--;
      if (row[0] !== "-") now--;
      hunk.lines.push(row);
    }
    file.hunks.push(hunk);
  }
  return files;
}

/** Apply a patch to a set of files, or explain which part does not fit. */
export function applyPatch(tree: Tree, patch: string, reverse = false): Tree {
  const files = parsePatch(patch);
  if (!files.length) throw new GitError("error: No valid patches in input (allow with \"--allow-empty\")");
  const out = { ...tree };
  for (const f of files) {
    const [from, to] = reverse ? [f.to, f.from] : [f.from, f.to];
    const name = (to ?? from)!;
    if (from === null && out[name] !== undefined) throw new GitError(`error: ${name}: already exists in working directory`);
    if (from !== null && out[from] === undefined) throw new GitError(`error: ${from}: No such file or directory`);
    const lines = toLines(from === null ? "" : out[from]);
    let shift = 0;
    for (const h of f.hunks) {
      const [gone, added] = reverse ? ["+", "-"] : ["-", "+"];
      const before = h.lines.filter((l) => l[0] !== added).map((l) => l.slice(1));
      const after = h.lines.filter((l) => l[0] !== gone).map((l) => l.slice(1));
      const fits = (at: number) => at >= 0 && at + before.length <= lines.length && before.every((l, i) => lines[at + i] === l);
      const want = Math.max(0, h.start - 1) + shift;
      let at = -1;
      for (let d = 0; d <= lines.length && at < 0; d++) at = fits(want - d) ? want - d : fits(want + d) ? want + d : -1;
      if (at < 0) throw new GitError(`error: patch failed: ${name}:${h.start}\nerror: ${name}: patch does not apply`);
      lines.splice(at, before.length, ...after);
      shift += after.length - before.length;
    }
    if (from !== null) delete out[from];
    if (to !== null) out[to] = fromLines(lines);
  }
  return out;
}
