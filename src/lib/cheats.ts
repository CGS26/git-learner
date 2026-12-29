/** Things a learner can type in. Commands refer to them as {branch}, {commit} and so on. */
export const FIELDS = [
  { id: "branch", label: "Branch", example: "fix-login" },
  { id: "commit", label: "Commit hash", example: "a1b2c3d" },
  { id: "file", label: "File or folder", example: "src/app.js" },
  { id: "message", label: "Message", example: "Fix login button" },
  { id: "tag", label: "Tag", example: "v1.0" },
  { id: "url", label: "Repository URL", example: "https://github.com/you/app.git" },
  { id: "base", label: "Main branch", example: "main", fallback: "main" },
  { id: "remote", label: "Remote", example: "origin", fallback: "origin" },
  { id: "count", label: "Number of commits", example: "1", fallback: "1" },
] as const;

export type FieldId = (typeof FIELDS)[number]["id"];
export type Values = Partial<Record<string, string>>;

export interface Cheat {
  cmd: string;
  text: string;
  /** Can lose work or rewrite shared history. */
  careful?: string;
  /** Extra words people search for. */
  also?: string;
  /** Works in real git but not in this site's terminal. */
  realOnly?: boolean;
}

export const CHEATS: { title: string; items: Cheat[] }[] = [
  {
    title: "Start",
    items: [
      { cmd: "git init", text: "Turn this folder into a repository", also: "new create" },
      { cmd: "git clone {url}", text: "Download a repository", also: "copy get" },
      { cmd: "git remote add {remote} {url}", text: "Connect this repository to a server", also: "github attach link" },
      { cmd: "git remote set-url {remote} {url}", text: "Change the server address", also: "wrong url" },
    ],
  },
  {
    title: "Save changes",
    items: [
      { cmd: "git status", text: "See what is changed and staged" },
      { cmd: "git add {file}", text: "Stage one file" },
      { cmd: "git add .", text: "Stage everything here", also: "all" },
      { cmd: "git commit -m {message}", text: "Commit what is staged", also: "save snapshot" },
      { cmd: "git commit -am {message}", text: "Stage tracked files and commit", also: "save all" },
      { cmd: "git rm --cached {file}", text: "Stop tracking a file, but keep it on disk", also: "gitignore untrack" },
    ],
  },
  {
    title: "Branches",
    items: [
      { cmd: "git switch -c {branch}", text: "Create a branch and move to it", also: "new checkout" },
      { cmd: "git switch {branch}", text: "Move to a branch", also: "change checkout" },
      { cmd: "git switch -", text: "Go back to the previous branch" },
      { cmd: "git switch -c {branch} {commit}", text: "Start a branch at an old commit", also: "recover restore" },
      { cmd: "git branch -a", text: "List all branches", also: "show remote" },
      { cmd: "git branch -m {branch}", text: "Rename the current branch" },
      { cmd: "git branch -d {branch}", text: "Delete a merged branch", also: "remove" },
      { cmd: "git branch -D {branch}", text: "Delete a branch even if it is not merged", also: "force remove", careful: "Unmerged commits lose their branch" },
    ],
  },
  {
    title: "Combine work",
    items: [
      { cmd: "git merge {branch}", text: "Merge a branch into the current one", also: "join" },
      { cmd: "git merge --abort", text: "Cancel a merge", also: "conflict stop" },
      { cmd: "git rebase {base}", text: "Replay your commits on top of the main branch", careful: "Rewrites your commits" },
      { cmd: "git rebase --continue", text: "Carry on after fixing a conflict" },
      { cmd: "git rebase --abort", text: "Cancel a rebase", also: "conflict stop" },
      { cmd: "git rebase -i HEAD~{count}", text: "Edit, squash or reorder recent commits", also: "interactive", careful: "Rewrites your commits", realOnly: true },
      { cmd: "git cherry-pick {commit}", text: "Copy one commit to the current branch" },
    ],
  },
  {
    title: "Share",
    items: [
      { cmd: "git push -u {remote} {branch}", text: "Push a branch for the first time", also: "upload publish upstream" },
      { cmd: "git push", text: "Upload your commits" },
      { cmd: "git fetch {remote}", text: "Download news without changing your files", also: "update" },
      { cmd: "git pull --rebase", text: "Get new commits and put yours on top", also: "download update rejected" },
      { cmd: "git push --force-with-lease", text: "Replace the server's branch after a rebase", careful: "Rewrites shared history" },
      { cmd: "git push {remote} --delete {branch}", text: "Delete a branch on the server", also: "remove", careful: "Everyone loses that branch" },
    ],
  },
  {
    title: "Look around",
    items: [
      { cmd: "git log --oneline --graph --all", text: "See the whole history as a graph", also: "commits" },
      { cmd: "git log --oneline -- {file}", text: "See commits that touched a file", also: "history" },
      { cmd: "git log {base}..{branch}", text: "See commits a branch adds", also: "compare" },
      { cmd: "git show {commit}", text: "See what a commit changed", also: "hash" },
      { cmd: "git show {commit}:{file}", text: "Read a file as it was in a commit", also: "old version" },
      { cmd: "git diff", text: "See changes you have not staged" },
      { cmd: "git diff --staged", text: "See what you are about to commit" },
      { cmd: "git diff {base} {branch}", text: "Compare two branches" },
      { cmd: "git blame {file}", text: "See who last changed each line" },
    ],
  },
  {
    title: "Undo",
    items: [
      { cmd: "git restore --staged {file}", text: "Unstage a file", also: "remove add" },
      { cmd: "git restore {file}", text: "Throw away edits to a file", also: "discard", careful: "Uncommitted edits are gone for good" },
      { cmd: "git restore --source={commit} {file}", text: "Bring back an old version of a file", careful: "Replaces your current version" },
      { cmd: "git commit --amend -m {message}", text: "Change the last commit message", also: "typo edit", careful: "Rewrites the last commit" },
      { cmd: "git reset --soft HEAD~{count}", text: "Undo commits, keep the changes staged", also: "squash", careful: "Rewrites the branch" },
      { cmd: "git reset --hard HEAD~{count}", text: "Undo commits and delete the changes", careful: "Uncommitted edits are gone for good" },
      { cmd: "git revert {commit}", text: "Undo a commit that is already pushed", also: "shared rollback" },
      { cmd: "git reflog", text: "Find lost commits", also: "recover deleted history" },
      { cmd: "git reset --hard {commit}", text: "Move the branch to a commit", also: "recover go back", careful: "Uncommitted edits are gone for good" },
    ],
  },
  {
    title: "Set aside and label",
    items: [
      { cmd: "git stash push -m {message}", text: "Shelve unfinished work", also: "save later" },
      { cmd: "git stash list", text: "See what is shelved" },
      { cmd: "git stash pop", text: "Take the latest shelved work back", also: "apply" },
      { cmd: "git tag {tag}", text: "Tag the current commit", also: "release version" },
      { cmd: "git tag {tag} {commit}", text: "Tag an older commit", also: "release version" },
      { cmd: "git push {remote} {tag}", text: "Upload a tag", also: "publish release" },
    ],
  },
];

export const fieldsOf = (cmd: string) => [...cmd.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as FieldId);

/** Make a value safe to paste into a shell. */
function quote(value: string, always: boolean): string {
  if (!always && /^[\w./:@~^{}+=,-]+$/.test(value)) return value;
  // Inside double quotes a shell still expands these, so fall back to single quotes.
  return /["$`\\!]/.test(value) ? `'${value.replaceAll("'", `'\\''`)}'` : `"${value}"`;
}

/** The value as it goes into a command, or undefined when there is nothing to fill in. */
export function valueFor(id: FieldId, values: Values): string | undefined {
  const field = FIELDS.find((f) => f.id === id)!;
  const typed = (values[id] ?? "").trim().replace(/\s+/g, " ");
  if (!typed) return "fallback" in field ? field.fallback : undefined;
  if (id === "count") return /^[1-9]\d*$/.test(typed) ? typed : "1";
  if (id === "message") return quote(typed, true);
  // Names cannot hold spaces or start with a dash.
  if (id === "file") return quote(typed.startsWith("-") ? `./${typed}` : typed, false);
  return quote(typed.replace(/^-+/, "").replaceAll(" ", "-"), false);
}

export type Part = { text: string; field?: FieldId; filled?: boolean };

export function fill(cmd: string, values: Values): Part[] {
  return cmd.split(/(\{\w+\})/).filter(Boolean).map((text) => {
    const id = /^\{(\w+)\}$/.exec(text)?.[1] as FieldId | undefined;
    if (!id) return { text };
    const value = valueFor(id, values);
    return { text: value ?? `<${id}>`, field: id, filled: value !== undefined };
  });
}

export function search(query: string, only: FieldId[]) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return CHEATS.map(({ title, items }) => ({
    title,
    items: items.filter((c) => {
      const hay = `${title} ${c.cmd} ${c.text} ${c.also ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w)) && (!only.length || fieldsOf(c.cmd).some((f) => only.includes(f)));
    }),
  })).filter((g) => g.items.length);
}
