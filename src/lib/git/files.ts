import { headId, joinPath, moduleAt } from "./repo";
import { isLink } from "./sha1";
import { GitError, type Repo, type Tree } from "./types";

/** The parts of .git that are worth reading, made up on demand. */
export function gitFolder(r: Repo): Tree {
  const out: Tree = {};
  if (!r.initialized) return out;
  out[".git/HEAD"] = r.head.kind === "branch" ? `ref: refs/heads/${r.head.name}\n` : `${r.head.id}\n`;
  const sections: Record<string, string[]> = { core: ["\tbare = false"] };
  for (const [key, value] of Object.entries(r.config)) {
    const dot = key.lastIndexOf(".");
    (sections[key.slice(0, dot)] ??= []).push(`\t${key.slice(dot + 1)} = ${value}`);
  }
  for (const [n, url] of Object.entries(r.remotes)) sections[`remote "${n}"`] = [`\turl = ${url}`, `\tfetch = +refs/heads/*:refs/remotes/${n}/*`];
  for (const [b, up] of Object.entries(r.upstream)) {
    const slash = up.indexOf("/");
    sections[`branch "${b}"`] = [`\tremote = ${up.slice(0, slash)}`, `\tmerge = refs/heads/${up.slice(slash + 1)}`];
  }
  out[".git/config"] = Object.entries(sections).map(([s, l]) => `[${s}]\n${l.join("\n")}\n`).join("");
  for (const [b, id] of Object.entries(r.branches)) out[`.git/refs/heads/${b}`] = `${id}\n`;
  for (const [t, id] of Object.entries(r.tags)) out[`.git/refs/tags/${t}`] = `${id}\n`;
  for (const [b, id] of Object.entries(r.remoteRefs)) out[`.git/refs/remotes/${b}`] = `${id}\n`;
  if (r.origHead) out[".git/ORIG_HEAD"] = `${r.origHead}\n`;
  if (r.op?.type === "merge") out[".git/MERGE_HEAD"] = `${r.op.theirs}\n`;
  if (r.lastMessage) out[".git/COMMIT_EDITMSG"] = `${r.lastMessage}\n`;
  if (headId(r)) out[".git/logs/HEAD"] = [...r.reflog].reverse().map((e) => `${e.id} ${e.message}\n`).join("");
  for (const [n, h] of Object.entries(r.hooks)) out[`.git/hooks/${n}`] = h.text;
  return out;
}

/** Every file on disk, with the files of submodules in their folders. */
export function allFiles(r: Repo): Tree {
  const out: Tree = {};
  for (const [path, text] of Object.entries(r.work)) {
    if (!isLink(text)) out[path] = text;
    else if (r.modules[path]) for (const [p, t] of Object.entries(allFiles(r.modules[path]))) out[`${path}/${p}`] = t;
  }
  return out;
}

export function readFile(r: Repo, path: string): string | undefined {
  if (path.startsWith(".git/")) return gitFolder(r)[path];
  const m = moduleAt(r, path);
  if (m !== undefined && path !== m) return readFile(r.modules[m], path.slice(m.length + 1));
  return isLink(r.work[path]) ? undefined : r.work[path];
}

export function writeFile(r: Repo, path: string, text: string) {
  const hook = /^\.git\/hooks\/([\w-]+)$/.exec(path);
  if (hook) {
    r.hooks[hook[1]] = { text, exec: r.hooks[hook[1]]?.exec ?? false };
    return;
  }
  if (path === ".git" || path.startsWith(".git/")) throw new GitError(`${path}: only the files in .git/hooks can be edited here`);
  if (isFolder(r, path)) throw new GitError(`${path}: Is a directory`);
  const m = moduleAt(r, path);
  if (m !== undefined) writeFile(r.modules[m], path.slice(m.length + 1), text);
  else r.work[path] = text;
}

export function deleteFile(r: Repo, path: string) {
  if (path.startsWith(".git/hooks/")) return void delete r.hooks[path.slice(11)];
  const m = moduleAt(r, path);
  if (m !== undefined && path !== m) deleteFile(r.modules[m], path.slice(m.length + 1));
  else delete r.work[path];
}

export function isFolder(r: Repo, path: string): boolean {
  if (path === "" || r.dirs.includes(path) || r.dirs.some((d) => d.startsWith(path + "/"))) return true;
  if (path === ".git") return r.initialized;
  if (path.startsWith(".git/")) return path === ".git/hooks" || Object.keys(gitFolder(r)).some((p) => p.startsWith(path + "/"));
  if (isLink(r.work[path])) return true;
  return Object.keys(allFiles(r)).some((p) => p.startsWith(path + "/"));
}

/** Where a typed path leads: a worktree folder and a path in it. An empty dir means the home folder. */
export function locate(r: Repo, typed: string): { dir: string; path: string } {
  const here = r.atHome ? "" : r.cwd ? `${r.dir}/${r.cwd}` : r.dir;
  const home = /^(~|\/home\/you)(\/|$)/.exec(typed);
  const full = home ? joinPath("", typed.slice(home[1].length)) : typed.startsWith("/") ? undefined : joinPath(here, typed);
  if (full === undefined) throw new GitError(`${typed}: this practice computer only has your home folder, ~`);
  const [dir, ...rest] = full.split("/");
  return { dir, path: rest.join("/") };
}

/** The files a typed path can be read from: this worktree, or another one. */
export function viewOf(r: Repo, dir: string): Repo | undefined {
  if (dir === r.dir) return r;
  const other = r.others[dir];
  return other && !other.missing ? { ...r, ...other, dir, cwd: "" } : undefined;
}

/** Read a file by the path the user typed, wherever it leads. */
export function readTyped(r: Repo, typed: string): string | undefined {
  const { dir, path } = locate(r, typed);
  const view = viewOf(r, dir);
  return view && readFile(view, path);
}
