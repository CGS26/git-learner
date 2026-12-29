/** Folders, pipes, editors, worktrees and the rarer commands, compared with real git. */
import { APP, clash, e, LIB, matches, msg, nine, nums, row, save, start, w, type Step } from "./real";

const scripts: Record<string, Step[]> = {
  folders: [
    "git init", "mkdir -p src/lib", "ls", "git status", "cd src/lib", "pwd", w("src/lib/x.js", "x"), "git status", "git add x.js", "git status", "cd ..", 'git commit -m "x"', "ls",
    w("src/lib/x.js", "x", "y"), w("top.txt", "t"), "git status", "git status -s", "git diff lib/x.js", "git add .", "git status", "git add ../top.txt", "git status -s", "cd", "git status", "ls", "cd project",
    "git restore --staged src", "cd nowhere", "cd src/lib", "git restore x.js", "git log --oneline -- x.js", "git show HEAD:src/lib/x.js", "cd ../..", "git -C src status", "rm -r src", "git status", "mv top.txt up.txt", "ls",
  ],
  pipes: [
    ...row, "git log --oneline | wc -l | tr -d ' '", "git log --format=%s | grep add | head -n 2", "git log --format=%s | tail -n 1", "cat a.txt | grep -n e", "cat a.txt | grep -c zzz", "cat a.txt | sort | head -3", "cat a.txt | sed 's/o/0/g'",
    "git log --format=%an | sort | uniq -c | sed 's/^ *//'", "git nope 2>/dev/null || echo failed", 'echo "$(git rev-parse HEAD~1)" | wc -l | tr -d " "', "git show $(git rev-parse HEAD~1):d.txt", 'NAME=topic; git switch -c "$NAME"', "ls | xargs git rm",
    "git status -s", "git reset --hard", "cat < b.txt", "cp a.txt z.txt && cat z.txt >> b.txt", "git diff --name-only | cat", "test -f z.txt && echo yes", "[ -d z.txt ] || echo no", "if grep -q bee b.txt; then echo found; else echo none; fi",
  ],
  "commit editor": [
    ...start, w("b.txt", "x"), "git add .", e("git commit", msg("From the editor\n\nWith a body.")), "git log", w("b.txt", "y"), e("git commit -a", msg("")), "git status -s", e("git commit -a", msg("# only a comment\n")), "git status -s",
    e("git commit --amend", [["From", "Straight from"]]), "git log --format=%B -1", e("git commit -am one && git tag done && git status"), e("git tag -a v1", msg("Version one")), "git show v1", e("git commit --allow-empty && git tag no", msg("")), "git tag",
  ],
  "rebase squash": [...row, e("git rebase -i HEAD~3", [["pick (\\S+ # add d)", "squash $1"], ["pick (\\S+ # add e)", "squash $1"]], [["add d", "and d"]]), "git log --format=%B -1", "git log --oneline"],
  "rebase fixup": [...row, e("git rebase -i HEAD~2", [["pick (\\S+ # add e)", "f $1"]]), "git log --oneline", "git show --stat HEAD"],
  "rebase reword": [...row, e("git rebase -i HEAD~3", [["pick (\\S+ # add c)", "reword $1"]], [["add c", "Add C"]]), "git log --oneline", e("git rebase -i --root", [["pick (\\S+ # first)", "r $1"]], [["first", "First"]]), "git log --oneline"],
  "rebase order": [...row, e("git rebase -i HEAD~3", [["(pick \\S+ # add c)\\n(pick \\S+ # add d)", "$2\n$1"]]), "git log --format=%s", e("git rebase -i HEAD~3", [["pick (\\S+ # add d)", "drop $1"]]), "git log --format=%s", "ls"],
  "rebase edit": [
    ...row, e("git rebase -i HEAD~2", [["pick (\\S+ # add d)", "edit $1"]]), "git status", w("d.txt", "better"), "git add .", "git commit --amend --no-edit", "git status", "git rebase --continue", "git log --oneline", "git status",
    e("git rebase -i HEAD~2", [["pick (\\S+ # add d)", "edit $1"]]), "git reset HEAD~1", "git add d.txt", 'git commit -m "d again"', "git rebase --continue", "git log --oneline",
    e("git rebase -i HEAD~2", [["pick (\\S+ # d again)", "edit $1"]]), "git rebase --abort", "git log --oneline",
  ],
  "rebase conflict": [...start, ...save("b2", "b.txt", "2"), ...save("b3", "b.txt", "3"), e("git rebase -i HEAD~2", [["(pick .*)\\n(pick .*)", "$2\n$1"]]), "git status -s", w("b.txt", "3"), "git add .", e("git rebase --continue"), w("b.txt", "2"), "git add .", e("git rebase --continue"), "git log --oneline"],
  "rebase nothing": [...row, e("git rebase -i HEAD~2", msg("")), "git log --oneline", e("git rebase -i HEAD~2"), "git log --oneline"],
  autosquash: [...row, w("c.txt", "fixed"), "git add .", "git commit --fixup HEAD~2", "git log --format=%s", e("git rebase -i --autosquash HEAD~4"), "git log --oneline", "git show --stat HEAD~2"],
  "patch staging": [
    ...["git init", w("n.txt", ...nums(30)), "git add .", 'git commit -m "n"'], w("n.txt", ...nums(30, { 2: "TWO", 15: "FIFTEEN", 28: "END" })), { cmd: "git add -p", answers: ["y", "n", "y"] }, "git diff --staged", "git diff",
    "git reset", { cmd: "git add -p n.txt", answers: ["n", "a"] }, "git diff --staged", 'git commit -m "part"', "git status", { cmd: "git add -p", answers: ["q"] }, "git status",
    w("n.txt", ...nums(30, { 2: "TWO", 4: "FOUR", 15: "FIFTEEN", 28: "END" })), "git diff", { cmd: "git add -p", answers: ["s", "n", "y"] }, "git diff --staged",
  ],
  worktree: [
    ...row, "git worktree list", "git worktree add ../hotfix", "git worktree list", "git switch hotfix", "git branch -d hotfix", "cd ../hotfix", "git status", "ls", w("a.txt", "urgent"), 'git commit -am "urgent fix"', "git switch main", "git log --oneline --graph --all",
    "cd ../project", "git log --oneline hotfix", "git merge hotfix", w("w.txt", "w"), "git worktree remove ../hotfix", "git branch -d hotfix", "git worktree list", "git worktree add -b topic ../topic HEAD~1", "git worktree add ../topic main", "git worktree add ../again topic",
    "echo dirty > ../topic/b.txt", "git worktree remove ../topic", "git worktree remove --force ../topic", "git worktree add --detach ../look HEAD~2", "cd ../look", "git log --oneline", "cd ../project", "rm -rf ../look", "git worktree list", "git worktree prune", "git worktree list", "git branch",
  ],
  submodule: [
    { teammate: "lib one", files: { "lib.js": "1\n" }, url: LIB }, ...start, `git submodule add ${LIB} vendor/lib`, "git status", "cat .gitmodules", 'git commit -m "add lib"', "ls vendor/lib", "git submodule status",
    { teammate: "lib two", files: { "lib.js": "2\n" }, url: LIB }, "cd vendor/lib", "git pull", "git log --oneline", "cd ../..", "git status", "git diff", 'git commit -am "bump lib"', "git status", "git submodule update", "git status", "git rm vendor/lib", "git status",
  ],
  sparse: [...["git init", w("web/a.js", "a"), w("api/b.js", "b"), w("docs/c.md", "c"), w("top.txt", "t"), "git add .", 'git commit -m "all"'], "git sparse-checkout set web", "ls", "git status -s", w("web/a.js", "aa"), 'git commit -am "web"', "git sparse-checkout add api", "ls", "git sparse-checkout list", "git sparse-checkout disable", "ls", "git status -s"],
  notes: [...row, 'git notes add -m "reviewed"', "git log -1", 'git notes add -m "x"', "git notes show", "git notes remove", "git notes show"],
  describe: [...row, "git describe", "git tag -a v1.0 -m one HEAD~2", "git describe --tags HEAD~2", "git tag light", "git describe", "git describe --tags", "git shortlog -s -n HEAD", "git shortlog HEAD"],
  search: [...row, ...save("say bee", "f.txt", "bee keeper", "honey"), "git grep bee", "git grep -n bee", "git grep -l bee", "git grep -c bee", "git grep nothing", "git grep bee HEAD~2", "git log --oneline -S honey", "git log --oneline -G 'hon.y'", "git log --format='%s by %an' --author=You", "git log --oneline --grep=add"],
  cherry: [...clash, "git switch -c other feature", ...save("o", "o.txt", "o"), "git switch main", "git cherry-pick other", "git cherry -v main other", "git merge-base main other", "git merge-base --is-ancestor main other", "git rev-list --count main..other", "git rev-list main | wc -l | tr -d ' '"],
  patches: [
    ...row, "git format-patch HEAD~2", "ls", "git switch -c apply HEAD~3 2>/dev/null", "git apply --check 0001-add-d.patch", "git apply 0001-add-d.patch", "cat d.txt", "git status -s", "rm d.txt", "git am 0001-add-d.patch 0002-add-e.patch", "git log --oneline", "git apply -R 0002-add-e.patch", "git status -s",
    "git restore e.txt", w("a.txt", ...nine, "ten"), "git diff > my.patch", "git restore a.txt", "git apply my.patch", "git diff --stat", w("a.txt", "none"), "git apply my.patch",
  ],
  plumbing: [
    "git init", 'echo "hello" > a.txt', "mkdir src", "echo code > src/x.js", "git hash-object a.txt", "echo hello | git hash-object --stdin", "git add .", "git ls-files -s", "git write-tree", "git cat-file -t $(git write-tree)", "git cat-file -p $(git write-tree)",
    'ID=$(git commit-tree $(git write-tree) -m "by hand")', "git update-ref refs/heads/main $ID", "git status", "git log --format=%s", "git ls-tree HEAD", "git ls-tree -r HEAD", "git ls-tree -r --name-only HEAD", "git cat-file -p HEAD:a.txt", "git cat-file -t HEAD:src", "git cat-file -s HEAD:a.txt",
    "git rev-parse HEAD:a.txt", "cat .git/HEAD", "git symbolic-ref HEAD", "git branch topic", "git symbolic-ref HEAD refs/heads/topic", "git status",
  ],
  hooks: [
    ...start, "echo 'if git diff --cached | grep -q TODO; then echo \"Remove the TODO\"; exit 1; fi' > .git/hooks/pre-commit", "chmod +x .git/hooks/pre-commit", w("b.txt", "TODO later"), "git add .", 'git commit -m "todo"', "git status -s", 'git commit -a -m "todo"', w("b.txt", "done"), "git add .", 'git commit -m "clean"', w("b.txt", "TODO"), 'git commit --no-verify -am "skip"', "rm .git/hooks/pre-commit",
    "echo 'grep -q \"^fix\" \"$1\" || { exit 1; }' > /dev/null", "echo 'if ! grep -q \"^fix\" \"$1\"; then exit 1; fi' > .git/hooks/commit-msg", "chmod +x .git/hooks/commit-msg", 'git commit --allow-empty -m "bad"', 'git commit --allow-empty -m "fix: good"', "git log --oneline",
  ],
  "strategy options": [...clash, "git merge -X theirs --no-edit feature", "cat b.txt", "git reset --hard HEAD~1", "git merge -X ours --no-edit feature", "cat b.txt", "git log --oneline --first-parent"],
  "revert merge": [...start, "git switch -c feature", ...save("feat", "f.txt", "f"), "git switch main", ...save("more", "m.txt", "m"), "git merge --no-edit feature", "git revert --no-edit HEAD", "git revert --no-edit -m 1 HEAD", "ls", "git log --oneline"],
  "no commit picks": [...row, "git switch -c x HEAD~3 2>/dev/null", "git cherry-pick -n main~1 main", "git status -s", 'git commit -m "both"', "git cherry-pick -x main~2", "git log --oneline", "git revert -n HEAD", "git status -s"],
  rerere: ["git init", "git config rerere.enabled true", w("b.txt", "bee"), "git add .", "git commit -m first", "git switch -c feature", ...save("f", "b.txt", "feature"), "git switch main", ...save("m", "b.txt", "main"), "git merge feature", w("b.txt", "both"), "git add .", "git commit --no-edit", "git reset --hard HEAD~1", "git merge feature", "cat b.txt", "git status -s"],
  orphan: [...row, "git switch --orphan pages", "git status", "ls", ...save("page", "index.html", "hi"), "git log --oneline", "git switch main", "git log --oneline --graph --all"],
  "stash more": [...start, w("b.txt", "staged"), "git add b.txt", w("a.txt", "loose"), "git stash --keep-index", "git status -s", "git reset --hard", "git stash branch rescue", "git status -s", "git stash list"],
  "branch more": [...row, "git branch old HEAD~2", "git branch --contains HEAD~1", "git branch --contains HEAD~2", "git branch -c old copy", "git branch", "git reflog expire --expire=now --all", "git fsck --lost-found", "git config alias.last 'log -1 --format=%s'", "git last", "git config alias.hi '!echo hello'", "git hi", "git -c user.name=Me commit --allow-empty -m me", "git diff --quiet", "git diff --exit-code HEAD~1"],
  "bisect run": [...start, ...[1, 2, 3, 4, 5, 6].flatMap((n) => save(`c${n}`, "n.txt", n >= 4 ? "bug" : "fine", String(n))), "git bisect start HEAD HEAD~5", "git bisect run sh -c '! grep -q bug n.txt'", "git bisect reset"],
  remotes: [{ teammate: "server", files: { "a.txt": "a\n" } }, `git clone ${APP} .`, "git remote rename origin upstream", "git status", "git branch -a", "git remote -v", "git fetch upstream"],
};

matches(scripts);
