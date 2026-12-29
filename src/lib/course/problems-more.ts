import { ancestors, getStatus } from "@/lib/git/repo";
import { isLink, linkId } from "@/lib/git/sha1";
import type { Repo } from "@/lib/git/types";
import type { Problem } from "./types";
import { checkoutOf, cmds, edit, fileAt, has, on, parentsOf, save, settled, subjects } from "./world";

const ICONS = "https://git.example/acme/icons.git";
const SITE = "https://git.example/acme/site.git";
const never = (r: Repo, branch: string, path: string) => !!r.branches[branch] && [...ancestors(r, r.branches[branch])].every((id) => r.commits[id].tree[path] === undefined);
const rows = (change: Record<number, string>) => Array.from({ length: 18 }, (_, i) => change[i + 1] ?? `rule-${i + 1} {}`).join("\n");

export const moreProblems: Problem[] = [
  {
    kind: "problem",
    id: "hook-says-no",
    title: "The hook says no",
    level: "Warm-up",
    summary: "Git refuses to commit and you do not know why.",
    story: "You want to commit your change to `cart.js`, but a script stops you. Read what it says and commit properly. Leave the hook in place: the team wants it.",
    seed: (w) =>
      w.sh("git init").commit("Add cart", { "cart.js": "add(item);" })
        .sh("echo 'if git diff --cached | grep -q FIXME; then echo \"pre-commit: remove FIXME before you commit\"; exit 1; fi' > .git/hooks/pre-commit", "chmod +x .git/hooks/pre-commit")
        .write({ "cart.js": "add(item);\nremove(item); // FIXME" }),
    goals: [
      { text: "The new line in `cart.js` is committed", check: (r) => !!fileAt(r, "main", "cart.js")?.includes("remove(item);") },
      { text: "No FIXME got into the history", check: (r) => !fileAt(r, "main", "cart.js")?.includes("FIXME") },
      { text: "The hook is still active", check: (r) => !!r.hooks["pre-commit"]?.exec && r.hooks["pre-commit"].text.includes("FIXME") },
    ],
    hints: ["Try `git commit -am \"Remove items\"` and read the message.", "Take the FIXME comment out of `cart.js`, then commit again."],
    solution: [save("cart.js", "add(item);\nremove(item);"), ...cmds('git commit -am "Remove items from the cart"')],
    why: "A `pre-commit` hook that fails cancels the commit. `--no-verify` would have skipped the check, and let the FIXME in.",
  },
  {
    kind: "problem",
    id: "ghost-worktree",
    title: "The ghost worktree",
    level: "Warm-up",
    summary: "Git thinks a branch is in use, but its folder is gone.",
    story: "Someone deleted the `../review` folder by hand. Now git refuses to delete the `review` branch, because it is \"used by a worktree\". Get rid of the branch.",
    seed: (w) => w.sh("git init").commit("Launch", { "index.html": "Hi" }).sh("git worktree add -b review ../review", "rm -rf ../review"),
    goals: [
      { text: "The `review` branch is gone", check: (r) => !r.branches.review },
      { text: "No worktree is left behind", check: (r) => !Object.keys(r.others).length },
      { text: "`main` is untouched", check: (r) => subjects(r, "main").length === 1 },
    ],
    hints: ["`git worktree list` marks the folder as prunable.", "There is a subcommand called `prune`."],
    solution: cmds("git worktree prune", "git branch -d review"),
    why: "Git keeps a note for every worktree. `git worktree remove` deletes folder and note together, and `prune` clears notes whose folder has vanished.",
  },
  {
    kind: "problem",
    id: "empty-submodule",
    title: "The empty folder",
    level: "Warm-up",
    summary: "You cloned the project, but the icons are missing.",
    story: "You just cloned the site. The `icons` folder is empty and the build fails. It is a submodule. Fill it with the version that the project expects.",
    seed: (w) => {
      w.teammate(ICONS, "Ines", "Add arrow", { "arrow.svg": "<svg/>" }).sh("git init").commit("Launch site", { "index.html": "<img src=icons/arrow.svg>" })
        .server(SITE).sh(`git remote add origin ${SITE}`, `git submodule add ${ICONS} icons`, 'git commit -m "Use shared icons"', "git push -u origin main")
        .teammate(ICONS, "Ines", "Redraw arrow, breaks old sites", { "arrow.svg": "<svg v2/>" });
      w.repo.modules = {};
      return w;
    },
    goals: [
      { text: "`icons/arrow.svg` exists", check: (r) => !!r.modules.icons?.work["arrow.svg"] },
      { text: "It is the version the site asks for, not the newest one", check: (r) => r.modules.icons?.work["arrow.svg"] === "<svg/>\n" && settled(r) },
    ],
    hints: ["`git submodule status` puts a `-` in front of submodules that are not downloaded.", "You want `git submodule update`, with an option that sets it up first."],
    solution: cmds("git submodule update --init"),
    why: "A clone only brings the pinned hash. `update --init` downloads the submodule and checks out exactly that commit. `--remote` would have taken the newest one.",
  },
  {
    kind: "problem",
    id: "mailed-patch",
    title: "A patch in the mail",
    level: "Warm-up",
    summary: "A contributor sent a file instead of a pull request.",
    story: "Mina mailed you `0001-Fix-spelling.patch`. Add it to `main` as a commit, with Mina as the author. Do not commit the patch file itself.",
    seed: (w) => {
      w.sh("git init").commit("Add readme", { "readme.md": "Wellcome" }).sh("git switch -c mina").write({ "readme.md": "Welcome" })
        .sh('git commit -am "Fix spelling" --author "Mina <mina@example.com>"', "git format-patch main", "git switch main", "git branch -D mina");
      w.repo.reflog = w.repo.reflog.slice(-1);
      return w;
    },
    goals: [
      { text: "`main` says Welcome", check: (r) => fileAt(r, "main", "readme.md") === "Welcome\n" },
      { text: "The commit is called \"Fix spelling\" and Mina is its author", check: (r) => { const c = r.commits[r.branches.main]; return c.author === "Mina" && c.message === "Fix spelling"; } },
      { text: "The patch file is not in the repository", check: (r) => never(r, "main", "0001-Fix-spelling.patch") },
    ],
    hints: ["`git apply` would change the file, but make no commit.", "`git am` stands for \"apply mailbox\"."],
    solution: cmds("git am 0001-Fix-spelling.patch"),
    why: "`git am` keeps the author, date and message from the patch. With `git apply` you would have become the author.",
  },
  {
    kind: "problem",
    id: "two-in-one",
    title: "Two changes, one file",
    level: "Tricky",
    summary: "A fix and an experiment are tangled together.",
    story: "In `style.css` you fixed the button (the 2nd rule) and also began an experiment (the 16th rule). Commit the fix alone. Keep the experiment in your working folder, uncommitted.",
    seed: (w) => w.sh("git init").commit("Add styles", { "style.css": rows({}) }).write({ "style.css": rows({ 2: "button { color: white }", 16: "body { rotate: 180deg }" }) }),
    goals: [
      { text: "The button fix is committed", check: (r) => !!fileAt(r, "main", "style.css")?.includes("button") },
      { text: "The experiment is in no commit", check: (r) => [...ancestors(r, r.branches.main)].every((id) => !r.commits[id].tree["style.css"]?.includes("rotate")) },
      { text: "The experiment is still in your file", check: (r) => !!r.work["style.css"]?.includes("rotate") && r.work["style.css"].includes("button") },
    ],
    hints: ["`git add` can ask you about every change separately.", "Run `git add -p` and answer `y`, then `n`. Commit without `-a`."],
    solution: cmds("git add -p", "y", "n", 'git commit -m "Fix button color"'),
    why: "The staging area does not have to match your file. `git add -p` builds the version you want to commit, piece by piece.",
  },
  {
    kind: "problem",
    id: "hotfix",
    title: "Hotfix without stopping",
    level: "Tricky",
    summary: "Fix production while your desk stays messy.",
    story: "You are on `redesign` with changes everywhere. Production is down: `server.js` on `main` says `port = 80800` and should say `port = 8080`. Fix it on `main` without committing, stashing or losing your unfinished work, then tidy up after yourself.",
    seed: (w) =>
      w.sh("git init").commit("Launch", { "server.js": "port = 80800", "page.html": "old" }).sh("git switch -c redesign").commit("Begin redesign", { "page.html": "new" })
        .write({ "page.html": "new, half done", "ideas.txt": "more yellow" }),
    goals: [
      { text: "`main` has the right port", check: (r) => fileAt(r, "main", "server.js")?.trim() === "port = 8080" },
      { text: "The project folder is still on `redesign` with your unfinished work", check: (r) => { const p = checkoutOf(r, "project"); return p?.head.kind === "branch" && p.head.name === "redesign" && p.work["page.html"] === "new, half done\n" && !!p.work["ideas.txt"]; } },
      { text: "The unfinished work is in no commit and no stash", check: (r) => subjects(r, "redesign").length === 2 && !r.stash.length },
      { text: "No extra worktree is left", check: (r) => !Object.keys(r.others).length },
    ],
    hints: ["You need `main` checked out in a second folder.", "`git worktree add ../hotfix main`, then `cd ../hotfix`.", "Commit the fix there, `cd ../project`, and remove the worktree."],
    solution: cmds("git worktree add ../hotfix main", "cd ../hotfix", 'echo "port = 8080" > server.js', 'git commit -am "Fix port"', "cd ../project", "git worktree remove ../hotfix"),
    why: "A worktree has its own files, staging area and HEAD, so nothing you do there can disturb the first folder.",
  },
  {
    kind: "problem",
    id: "undo-merge",
    title: "Take back a pushed merge",
    level: "Tricky",
    summary: "The merged feature broke the site, and everyone has it.",
    story: "The branch `promo` was merged into `main` and pushed. It breaks the site. Undo the merge for everyone without rewriting the history that others already have.",
    seed: (w) =>
      w.server(SITE).sh("git init", `git remote add origin ${SITE}`).commit("Launch", { "index.html": "Hi" }).sh("git switch -c promo").commit("Add banner", { "banner.js": "blink();" }).commit("Faster blinking", { "banner.js": "blink(10);" })
        .sh("git switch main").commit("Add imprint", { "imprint.html": "Acme" }).sh("git merge promo", "git push -u origin main"),
    goals: [
      { text: "The banner is gone from `main`, and the imprint is still there", check: (r) => fileAt(r, "main", "banner.js") === undefined && !!fileAt(r, "main", "imprint.html") },
      { text: "Every commit that was pushed is still in the history", check: (r, c) => has(r, "main", c.start.branches.main) },
      { text: "The server has your fix", check: (r, c) => r.hosted[SITE].branches.main === r.branches.main && r.branches.main !== c.start.branches.main },
    ],
    hints: ["`git revert` adds a commit that does the opposite. For a merge it needs to know which side to keep.", "`-m 1` keeps the first parent, the branch you merged into."],
    solution: cmds("git revert -m 1 HEAD", "git push"),
    why: "A merge has two parents, so \"undo\" is ambiguous until you name the mainline with `-m 1`. If you want the feature back later, revert the revert.",
  },
  {
    kind: "problem",
    id: "drop-the-middle",
    title: "The commit in the middle",
    level: "Tricky",
    summary: "One old commit has to go, the later ones must stay.",
    story: "Your unpushed branch has a commit \"Try blockchain\" in the middle. Remove it from the history, keep the commits around it, and leave no trace of `chain.js`.",
    seed: (w) => w.sh("git init").commit("Launch", { "index.html": "Hi" }).commit("Add search", { "search.js": "find();" }).commit("Try blockchain", { "chain.js": "mine();" }).commit("Add login", { "login.js": "auth();" }).commit("Add logout", { "logout.js": "bye();" }),
    goals: [
      { text: "`main` reads: Launch, Add search, Add login, Add logout", check: (r) => subjects(r, "main").reverse().join() === "Launch,Add search,Add login,Add logout" },
      { text: "`chain.js` appears nowhere in the history", check: (r) => never(r, "main", "chain.js") },
      { text: "Nothing is left in progress", check: (r) => settled(r) && on(r, "main") },
    ],
    hints: ["`git revert` would leave both commits in the history.", "Open the last three commits with `git rebase -i HEAD~3`.", "Change `pick` to `drop` on that line, or delete the line."],
    solution: [...cmds("git rebase -i HEAD~3"), edit("Change `pick` to `drop` on the \"Try blockchain\" line, then save and close.", ["pick (\\S+ # Try)", "drop $1"])],
    why: "The commits after the dropped one were replayed onto a new parent, so their hashes changed. That is fine before a push.",
  },
  {
    kind: "problem",
    id: "stale-library",
    title: "The outdated library",
    level: "Tricky",
    summary: "The bug is fixed upstream, but not in your project.",
    story: "The `icons` submodule is pinned to an old commit. Ines has fixed the arrow since. Bring the newest icons into your project and commit the update, so that your team gets it too.",
    seed: (w) =>
      w.teammate(ICONS, "Ines", "Add arrow", { "arrow.svg": "<svg wrong/>" }).sh("git init").commit("Launch site", { "index.html": "Hi" }).sh(`git submodule add ${ICONS} icons`, 'git commit -m "Use shared icons"').teammate(ICONS, "Ines", "Fix arrow", { "arrow.svg": "<svg right/>" }),
    goals: [
      { text: "`icons/arrow.svg` is the fixed one", check: (r) => r.modules.icons?.work["arrow.svg"] === "<svg right/>\n" },
      { text: "Your project's latest commit points to the new icons", check: (r) => { const l = fileAt(r, "main", "icons"); return isLink(l) && linkId(l) === r.hosted[ICONS].branches.main; } },
      { text: "Nothing is left uncommitted", check: (r) => settled(r) },
    ],
    hints: ["`git submodule update --remote` takes the newest commit.", "Then look at `git status` in the project. The new pin is a change like any other."],
    solution: cmds("git submodule update --remote", 'git commit -am "Update icons"'),
    why: "The project stores one hash for each submodule. Updating the folder changes it on your machine, and committing it changes it for everyone.",
  },
  {
    kind: "problem",
    id: "split-commit",
    title: "One commit too big",
    level: "Nasty",
    summary: "Cut an old commit in two.",
    story: "The commit \"Add everything\" added both `api.js` and `docs.md`. The reviewer wants two commits. Split it into \"Add api\" (only `api.js`) and \"Add docs\" (only `docs.md`), and keep \"Add tests\" on top.",
    seed: (w) => w.sh("git init").commit("Launch", { "index.html": "Hi" }).commit("Add everything", { "api.js": "serve();", "docs.md": "# Docs" }).commit("Add tests", { "test.js": "check();" }),
    goals: [
      { text: "`main` reads: Launch, Add api, Add docs, Add tests", check: (r) => subjects(r, "main").reverse().join() === "Launch,Add api,Add docs,Add tests" },
      { text: "\"Add api\" contains only `api.js`, without the docs", check: (r) => fileAt(r, "main~2", "api.js") !== undefined && fileAt(r, "main~2", "docs.md") === undefined },
      { text: "All files are still there", check: (r) => ["index.html", "api.js", "docs.md", "test.js"].every((f) => fileAt(r, "main", f) !== undefined) && settled(r) },
    ],
    hints: ["`git rebase -i HEAD~2`, and mark \"Add everything\" with `edit`. Git pauses right after that commit.", "`git reset HEAD~1` takes the paused commit apart and keeps the files.", "Make the two commits, then `git rebase --continue`."],
    solution: [
      ...cmds("git rebase -i HEAD~2"),
      edit("Change `pick` to `edit` on the \"Add everything\" line, then save and close.", ["pick (\\S+ # Add everything)", "edit $1"]),
      ...cmds("git reset HEAD~1", "git add api.js", 'git commit -m "Add api"', "git add docs.md", 'git commit -m "Add docs"', "git rebase --continue"),
    ],
    why: "While a rebase is paused you can commit as often as you like. Git replays the remaining commits on top of whatever you leave behind.",
  },
  {
    kind: "problem",
    id: "secret-in-history",
    title: "The password in history",
    level: "Nasty",
    summary: "Deleting the file was not enough.",
    story: "You committed `keys.txt` by accident, then deleted it in a later commit. Anyone who gets the repository can still read it in the history. Nothing is pushed yet. Remove `keys.txt` from every commit on `main` and keep the other work.",
    seed: (w) =>
      w.sh("git init").commit("Launch", { "index.html": "Hi" }).commit("Add payments", { "pay.js": "pay();", "keys.txt": "sk_live_123" }).commit("Add receipts", { "receipt.js": "print();" }).sh("git rm keys.txt", 'git commit -m "Delete keys"').commit("Add refunds", { "refund.js": "back();" }),
    goals: [
      { text: "No commit on `main` contains `keys.txt`", check: (r) => never(r, "main", "keys.txt") },
      { text: "Payments, receipts and refunds are still there", check: (r) => ["pay.js", "receipt.js", "refund.js", "index.html"].every((f) => fileAt(r, "main", f) !== undefined) },
      { text: "They are still separate commits", check: (r) => ["Add payments", "Add receipts", "Add refunds"].every((m) => subjects(r, "main").includes(m)) },
      { text: "Nothing is left in progress", check: (r) => settled(r) && on(r, "main") },
    ],
    hints: ["Rewrite from the commit that added the file: `git rebase -i HEAD~4`.", "Mark \"Add payments\" with `edit`, and `drop` \"Delete keys\", which will have nothing to do any more.", "At the pause: `git rm keys.txt`, `git commit --amend --no-edit`, `git rebase --continue`."],
    solution: [
      ...cmds("git rebase -i HEAD~4"),
      edit("Use `edit` for \"Add payments\" and `drop` for \"Delete keys\", then save and close.", ["pick (\\S+ # Add payments)", "edit $1"], ["pick (\\S+ # Delete)", "drop $1"]),
      ...cmds("git rm keys.txt", "git commit --amend --no-edit", "git rebase --continue"),
    ],
    why: "Every version ever committed can be read until it is rewritten. If it had been pushed, changing the password would come first. For whole histories there is a separate tool, `git filter-repo`.",
  },
  {
    kind: "problem",
    id: "wrong-base",
    title: "Built on the wrong branch",
    level: "Nasty",
    summary: "Your small fix drags someone's unfinished feature along.",
    story: "You started `typo-fix` from `big-feature` instead of `main`. Now it carries two commits that are not yours. Move only your own commit onto `main`, still on the branch `typo-fix`. Leave `big-feature` alone.",
    seed: (w) =>
      w.sh("git init").commit("Launch", { "index.html": "Helo" }).sh("git switch -c big-feature").commit("Half a feature", { "feature.js": "wip();" }).commit("More of it", { "feature.js": "wip(2);" })
        .sh("git switch -c typo-fix").commit("Fix greeting", { "index.html": "Hello" }).sh("git switch main").commit("Add imprint", { "imprint.html": "Acme" }).sh("git switch typo-fix"),
    goals: [
      { text: "`typo-fix` is exactly one commit ahead of `main`", check: (r) => parentsOf(r, "typo-fix")[0] === r.branches.main && fileAt(r, "typo-fix", "index.html") === "Hello\n" },
      { text: "`typo-fix` no longer contains the feature", check: (r) => fileAt(r, "typo-fix", "feature.js") === undefined && never(r, "typo-fix", "feature.js") },
      { text: "`big-feature` and `main` have not moved", check: (r, c) => r.branches["big-feature"] === c.start.branches["big-feature"] && r.branches.main === c.start.branches.main },
      { text: "Nothing is left in progress", check: (r) => !r.op && getStatus(r).clean },
    ],
    hints: ["`git rebase main` would bring the feature commits along.", "`git rebase --onto <new base> <old base>` replays only what comes after the old base."],
    solution: cmds("git rebase --onto main big-feature"),
    why: "Read it as: take the commits after `big-feature` and put them onto `main`. Cherry-picking onto a fresh branch works as well.",
  },
];
