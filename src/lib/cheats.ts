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
  { id: "folder", label: "Folder", example: "hotfix" },
  { id: "text", label: "Text to search for", example: "TODO" },
  { id: "name", label: "Your name", example: "Ada Lovelace" },
  { id: "email", label: "Your email", example: "ada@example.com" },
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
      { cmd: "git add -p {file}", text: "Choose which changes in a file to stage", also: "patch hunk part" },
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
      { cmd: "git merge --squash {branch}", text: "Take a branch as one change, then commit it yourself", also: "single" },
      { cmd: "git merge -X theirs {branch}", text: "Merge, and let the other branch win every conflict" },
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
      { cmd: "git commit --amend --no-edit", text: "Add staged changes to the last commit", also: "forgot file", careful: "Rewrites the last commit" },
      { cmd: "git revert -m 1 {commit}", text: "Undo a merge that is already pushed" },
      { cmd: "git clean -nd", text: "List untracked files that a clean would delete", also: "preview" },
      { cmd: "git clean -fd", text: "Delete untracked files and folders", careful: "They cannot be recovered" },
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
      { cmd: "git stash -u", text: "Shelve everything, new files too", also: "untracked" },
      { cmd: "git stash branch {branch}", text: "Turn shelved work into a branch" },
      { cmd: "git stash list", text: "See what is shelved" },
      { cmd: "git stash pop", text: "Take the latest shelved work back", also: "apply" },
      { cmd: "git tag {tag}", text: "Tag the current commit", also: "release version" },
      { cmd: "git tag {tag} {commit}", text: "Tag an older commit", also: "release version" },
      { cmd: "git tag -a {tag} -m {message}", text: "Tag with a message and a date", also: "annotated release" },
      { cmd: "git tag -d {tag}", text: "Delete a tag here", also: "remove" },
      { cmd: "git push {remote} {tag}", text: "Upload a tag", also: "publish release" },
    ],
  },
  {
    title: "Worktrees",
    items: [
      { cmd: "git worktree add ../{folder} {branch}", text: "Open a branch in a second folder", also: "parallel hotfix" },
      { cmd: "git worktree add -b {branch} ../{folder} {base}", text: "Create a branch in a second folder" },
      { cmd: "git worktree add --detach ../{folder} {commit}", text: "Look at a commit in a second folder" },
      { cmd: "git worktree list", text: "List all folders of this repository" },
      { cmd: "git worktree move ../{folder} ../{folder}-2", text: "Move a worktree to another folder" },
      { cmd: "git worktree remove ../{folder}", text: "Remove a second folder", also: "delete" },
      { cmd: "git worktree prune", text: "Forget worktrees whose folder is gone", also: "clean" },
    ],
  },
  {
    title: "Tidy up history",
    items: [
      { cmd: "git rebase -i HEAD~{count}", text: "Edit, squash, reorder or drop recent commits", also: "interactive reword fixup", careful: "Rewrites your commits" },
      { cmd: "git rebase -i --root", text: "Edit the history from the first commit on", careful: "Rewrites every commit" },
      { cmd: "git commit --fixup {commit}", text: "Make a commit that corrects an earlier one", also: "autosquash" },
      { cmd: "git rebase -i --autosquash HEAD~{count}", text: "Fold fixup commits into place", also: "squash", careful: "Rewrites your commits" },
      { cmd: "git rebase --skip", text: "Leave out the commit that conflicts" },
      { cmd: "git rebase --onto {base} {commit} {branch}", text: "Move the commits after a point onto another branch", also: "transplant", careful: "Rewrites your commits" },
      { cmd: "git range-diff {base} ORIG_HEAD HEAD", text: "Compare a branch before and after a rebase" },
    ],
  },
  {
    title: "Submodules and big repositories",
    items: [
      { cmd: "git submodule add {url} {folder}", text: "Put another repository in a folder", also: "library" },
      { cmd: "git submodule update --init --recursive", text: "Download the submodules", also: "empty folder" },
      { cmd: "git submodule update --remote", text: "Move submodules to their newest commit", also: "upgrade" },
      { cmd: "git submodule status", text: "See which commit each submodule is on" },
      { cmd: "git clone --recurse-submodules {url}", text: "Clone together with submodules" },
      { cmd: "git sparse-checkout set {folder}", text: "Keep only one folder on disk", also: "monorepo" },
      { cmd: "git sparse-checkout disable", text: "Bring all folders back" },
      { cmd: "git clone --depth 1 {url}", text: "Clone without the older history", also: "shallow fast"},
      { cmd: "git fetch --unshallow", text: "Get the older history of a shallow clone" },
      { cmd: "git clone --filter=blob:none {url}", text: "Clone all commits, and fetch file contents when needed", also: "partial fast blobless huge" },
      { cmd: "git archive --format=zip -o release.zip {tag}", text: "Make a zip of a release, without the history", also: "export download tar" },
      { cmd: "git bundle create project.bundle --all", text: "Put the whole repository in one file", also: "offline backup usb" },
      { cmd: "git filter-repo --invert-paths --path {file}", text: "Remove a file from the whole history", also: "secret password large size bfg", careful: "It rewrites every commit. Run it in a fresh clone. It is a separate tool that you install." },
    ],
  },
  {
    title: "Patches",
    items: [
      { cmd: "git format-patch {base}", text: "Write your commits as patch files", also: "email send" },
      { cmd: "git am *.patch", text: "Turn patch files into commits", also: "mail apply" },
      { cmd: "git diff > changes.patch", text: "Save uncommitted changes as a patch" },
      { cmd: "git apply --check changes.patch", text: "Test whether a patch fits" },
      { cmd: "git apply changes.patch", text: "Apply a patch to the files" },
    ],
  },
  {
    title: "Search and investigate",
    items: [
      { cmd: "git grep -n {text}", text: "Search the tracked files", also: "find" },
      { cmd: "git log --oneline -S {text}", text: "Find commits that added or removed some text", also: "pickaxe" },
      { cmd: "git log --oneline --grep={text}", text: "Search the commit messages" },
      { cmd: "git log --oneline --author={name}", text: "See commits by one person" },
      { cmd: "git branch --contains {commit}", text: "See which branches have a commit" },
      { cmd: "git bisect start", text: "Begin the search for a bad commit", also: "bug regression" },
      { cmd: "git bisect good {commit}", text: "Name a commit that still worked" },
      { cmd: "git bisect bad", text: "Say that this commit is broken" },
      { cmd: "git bisect run sh test.sh", text: "Let a script test each commit" },
      { cmd: "git bisect reset", text: "End the search" },
      { cmd: "git shortlog -s -n", text: "Count commits per person" },
      { cmd: "git describe --tags", text: "Name this commit after the nearest tag", also: "version" },
      { cmd: "git merge-base {base} {branch}", text: "Find where two branches split", also: "ancestor" },
      { cmd: "git cherry -v {base} {branch}", text: "See which commits have not been copied over" },
    ],
  },
  {
    title: "Settings and automation",
    items: [
      { cmd: "git config --global user.name {name}", text: "Set your name", also: "identity author" },
      { cmd: "git config --global user.email {email}", text: "Set your email", also: "identity author" },
      { cmd: "git config --list", text: "Show all settings" },
      { cmd: "git config --global alias.lg \"log --oneline --graph --all\"", text: "Create the shortcut git lg", also: "alias" },
      { cmd: "git config --global pull.rebase true", text: "Always rebase when you pull" },
      { cmd: "git config --global rerere.enabled true", text: "Remember how you solved conflicts" },
      { cmd: "chmod +x .git/hooks/pre-commit", text: "Switch on a hook", also: "automate check" },
      { cmd: "git commit --no-verify -m {message}", text: "Commit without running hooks", also: "skip", careful: "Skips the checks your team relies on" },
      { cmd: "git notes add -m {message} {commit}", text: "Attach a remark to a commit" },
    ],
  },
  {
    title: "Under the hood",
    items: [
      { cmd: "git cat-file -p {commit}", text: "Print an object as git stores it", also: "plumbing" },
      { cmd: "git ls-tree -r {commit}", text: "List the files in a commit" },
      { cmd: "git ls-files -s", text: "List the staging area with hashes" },
      { cmd: "git hash-object {file}", text: "Compute the hash of a file's content" },
      { cmd: "git rev-parse {branch}", text: "Turn a name into a full hash" },
      { cmd: "git show-ref", text: "List all branches and tags with hashes" },
      { cmd: "git fsck --lost-found", text: "List commits that nothing points at", also: "recover" },
      { cmd: "git gc", text: "Tidy up the storage", also: "clean" },
    ],
  },
];

export const fieldsOf = (cmd: string) => [...cmd.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1] as FieldId);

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
  if (id === "message" || id === "text" || id === "name") return quote(typed, true);
  // Names cannot hold spaces or start with a dash.
  if (id === "file") return quote(typed.startsWith("-") ? `./${typed}` : typed, false);
  return quote(typed.replace(/^-+/, "").replaceAll(" ", "-"), false);
}

export type Part = { text: string; field?: FieldId; filled?: boolean };

export function fill(cmd: string, values: Values): Part[] {
  return cmd.split(/(\{[a-z]+\})/).filter(Boolean).map((text) => {
    const id = /^\{([a-z]+)\}$/.exec(text)?.[1] as FieldId | undefined;
    if (!id) return { text };
    const value = valueFor(id, values);
    return { text: value ?? `<${id}>`, field: id, filled: value !== undefined };
  });
}

/** True when every typed word is somewhere in the text. */
export const matches = (query: string, text: string) =>
  query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.toLowerCase().includes(w));

export function search(query: string, only: FieldId[]) {
  return CHEATS.map(({ title, items }) => ({
    title,
    items: items.filter((c) =>
      matches(query, `${title} ${c.cmd} ${c.text} ${c.also ?? ""}`) && (!only.length || fieldsOf(c.cmd).some((f) => only.includes(f))),
    ),
  })).filter((g) => g.items.length);
}
