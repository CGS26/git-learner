import { getStatus, isIgnored } from "@/lib/git/repo";
import type { Problem } from "./types";
import { cmds, fileAt, has, on, parentsOf, save, settled, subjects } from "./world";

const SHOP = "https://git.example/acme/shop.git";
const NOTES = "https://git.example/you/notes.git";
const MARKERS = /^(<{7}|={7}|>{7})/m;

export const problems: Problem[] = [
  {
    kind: "problem",
    id: "typo-in-message",
    title: "Typo in the message",
    level: "Warm-up",
    summary: "The last commit message is embarrassing.",
    story: "You just committed with the message \"Fix lgoin buton\". Nobody has seen it yet. Make it say `Fix login button`.",
    seed: (w) => w.sh("git init").commit("Add login page", { "login.html": "<button>Lgin</button>" }).commit("Fix lgoin buton", { "login.html": "<button>Login</button>" }),
    goals: [
      { text: "The last commit is called \"Fix login button\"", check: (r) => subjects(r, "main")[0] === "Fix login button" },
      { text: "There are still exactly two commits", check: (r) => subjects(r, "main").length === 2 },
      { text: "The file itself has not changed", check: (r) => fileAt(r, "main", "login.html") === "<button>Login</button>\n" },
    ],
    hints: ["You want to replace the latest commit, not add another one.", "`git commit` has an option called `--amend`."],
    solution: cmds('git commit --amend -m "Fix login button"'),
    why: "`--amend` builds a new commit from the old one and moves the branch to it. That is safe here because the commit was never pushed.",
  },
  {
    kind: "problem",
    id: "forgotten-file",
    title: "The forgotten file",
    level: "Warm-up",
    summary: "The commit is missing half of the change.",
    story: "Your commit \"Add search\" includes `search.js` but not `search.css`, which is still untracked. Put both files in that same commit.",
    seed: (w) => w.sh("git init").commit("Add home page", { "index.html": "<main></main>" }).commit("Add search", { "search.js": "find();" }).write({ "search.css": "input { width: 100% }" }),
    goals: [
      { text: "\"Add search\" contains both search files", check: (r) => subjects(r, "main")[0] === "Add search" && !!fileAt(r, "main", "search.css") && !!fileAt(r, "main", "search.js") },
      { text: "There are still exactly two commits", check: (r) => subjects(r, "main").length === 2 },
    ],
    hints: ["Stage the missing file first.", "Amend the commit. `--no-edit` keeps the message."],
    solution: cmds("git add search.css", "git commit --amend --no-edit"),
    why: "An amended commit takes whatever is staged, on top of what it already had.",
  },
  {
    kind: "problem",
    id: "staged-secret",
    title: "A secret in the staging area",
    level: "Warm-up",
    summary: "You are one keystroke from committing a password.",
    story: "You ran `git add .` and it picked up `.env`, which holds the database password. Commit `app.js` without it, and make sure git ignores `.env` from now on.",
    seed: (w) => w.sh("git init").commit("Start app", { "app.js": "start();" }).write({ "app.js": "start();\nconnect(process.env.DB);", ".env": "DB=postgres://root:hunter2@db" }).sh("git add ."),
    goals: [
      { text: "The new app.js is committed", check: (r) => !!fileAt(r, "HEAD", "app.js")?.includes("connect") },
      { text: ".env is in no commit and not staged", check: (r) => !(".env" in r.index) && !Object.values(r.commits).some((c) => ".env" in c.tree) },
      { text: ".env still exists on your disk", check: (r) => !!r.work[".env"]?.includes("hunter2") },
      { text: "A committed .gitignore covers .env", check: (r) => fileAt(r, "HEAD", ".gitignore") !== undefined && isIgnored(r, ".env") },
    ],
    hints: ["Take `.env` out of staging with `git restore --staged`.", "A `.gitignore` file lists names git should skip, one per line.", "`echo \".env\" > .gitignore` creates it. Commit that file too."],
    solution: cmds("git restore --staged .env", 'echo ".env" > .gitignore', "git add .", 'git commit -m "Connect to the database"'),
    why: "Catching it before the commit is the easy case. Once a secret has been pushed, treat it as leaked and change it.",
  },
  {
    kind: "problem",
    id: "deleted-file",
    title: "Deleted by accident",
    level: "Warm-up",
    summary: "A file is gone from disk but not from git.",
    story: "You cleaned up the folder and deleted `invoice.js`. You also have an unfinished edit in `cart.js`. Bring the invoice back without losing the edit.",
    seed: (w) => w.sh("git init").commit("Add cart and invoice", { "cart.js": "add(item);", "invoice.js": "total();\nprint();" }).write({ "cart.js": "add(item);\nremove(item);" }).sh("rm invoice.js"),
    goals: [
      { text: "invoice.js is back, as it was", check: (r) => r.work["invoice.js"] === "total();\nprint();\n" },
      { text: "Your edit to cart.js is still there", check: (r) => !!r.work["cart.js"]?.includes("remove(item)") },
      { text: "Nothing new was committed", check: (r) => subjects(r, "main").length === 1 },
    ],
    hints: ["`git status` shows the deletion and tells you how to discard it.", "`git restore` takes a file name. Name only the one you want."],
    solution: cmds("git restore invoice.js"),
    why: "`git reset --hard` would have brought the file back as well, and wiped your edit with it. Prefer the command that touches the least.",
  },
  {
    kind: "problem",
    id: "merge-panic",
    title: "Get me out of this merge",
    level: "Warm-up",
    summary: "You started a merge and regret it.",
    story: "You merged `redesign` into `main` and hit conflicts you have no time for today. Go back to how things were before the merge.",
    seed: (w) =>
      w.sh("git init").commit("Add header", { "header.html": "<h1>Shop</h1>" })
        .sh("git switch -c redesign").commit("New header", { "header.html": "<h1 class=big>Shop</h1>" })
        .sh("git switch main").commit("Rename shop", { "header.html": "<h1>Acme Shop</h1>" }).sh("git merge redesign"),
    goals: [
      { text: "No merge is in progress", check: (r) => !r.op && !Object.keys(r.conflicts).length },
      { text: "main is where it was before", check: (r, c) => r.branches.main === c.start.branches.main },
      { text: "header.html is clean, with no markers", check: (r) => r.work["header.html"] === "<h1>Acme Shop</h1>\n" },
      { text: "The redesign branch still exists", check: (r, c) => r.branches.redesign === c.start.branches.redesign },
    ],
    hints: ["`git status` lists your options while a merge is open.", "The merge command itself has a way out."],
    solution: cmds("git merge --abort"),
    why: "Until you commit it, a merge can always be abandoned. Rebase, cherry-pick and revert have the same `--abort`.",
  },
  {
    kind: "problem",
    id: "wrong-address",
    title: "Repository not found",
    level: "Warm-up",
    summary: "The push fails because of one wrong letter.",
    story: `You added the remote by hand and mistyped it. The right address is \`${NOTES}\`. Fix it and publish \`main\`, so that later a plain \`git push\` works.`,
    seed: (w) => w.server(NOTES).sh("git init").commit("First note", { "note.md": "# Monday" }).sh("git remote add origin https://git.example/you/ntoes.git", "git push -u origin main"),
    goals: [
      { text: "origin points to the right address", check: (r) => r.remotes.origin === NOTES },
      { text: "The server has your commit", check: (r) => !!r.branches.main && r.hosted[NOTES].branches.main === r.branches.main },
      { text: "main tracks origin/main", check: (r) => r.upstream.main === "origin/main" },
    ],
    hints: ["`git remote -v` shows the current address.", "`git remote set-url` changes it.", "The first push needs `-u origin main`."],
    solution: cmds(`git remote set-url origin ${NOTES}`, "git push -u origin main"),
    why: "A remote is only a name and an address in your config. Changing it touches none of your commits.",
  },
  {
    kind: "problem",
    id: "wrong-branch",
    title: "Committed to the wrong branch",
    level: "Tricky",
    summary: "Two commits landed on main by mistake.",
    story: "You meant to work on a branch called `search`, but both commits went onto `main`. Nothing is pushed. Move them to a new branch `search` and put `main` back in line with `origin/main`.",
    seed: (w) =>
      w.teammate(SHOP, "Mira", "Add shop", { "shop.js": "open();" }).sh(`git clone ${SHOP}`)
        .commit("Add search box", { "search.js": "box();" }).commit("Add search results", { "search.js": "box();\nresults();" }),
    goals: [
      { text: "search has both commits", check: (r, c) => !!r.branches.search && subjects(r, "search").slice(0, 2).join() === "Add search results,Add search box" && has(r, "search", c.start.remoteRefs["origin/main"]) },
      { text: "main matches origin/main", check: (r) => !!r.branches.main && r.branches.main === r.remoteRefs["origin/main"] },
      { text: "Nothing was pushed to main", check: (r, c) => r.hosted[SHOP].branches.main === c.start.hosted[SHOP].branches.main },
    ],
    hints: ["A branch is only a label. You can put a second label on the current commit.", "`git branch search` creates the label without moving you.", "Then move `main` back with `git reset --hard origin/main`."],
    solution: cmds("git branch search", "git reset --hard origin/main"),
    why: "The commits never moved. You gave them a new label, then moved the old label away.",
  },
  {
    kind: "problem",
    id: "both-links",
    title: "Keep both changes",
    level: "Tricky",
    summary: "Two people edited the same line of the menu.",
    story: "`main` added an About link and `contact` added a Contact link, in the same place. Merge `contact` into `main` so that `nav.html` lists Home, About and Contact, in that order.",
    seed: (w) =>
      w.sh("git init").commit("Add navigation", { "nav.html": "<nav>\n  <a>Home</a>\n</nav>" })
        .sh("git switch -c contact").commit("Add contact link", { "nav.html": "<nav>\n  <a>Home</a>\n  <a>Contact</a>\n</nav>" })
        .sh("git switch main").commit("Add about link", { "nav.html": "<nav>\n  <a>Home</a>\n  <a>About</a>\n</nav>" }),
    goals: [
      { text: "contact is merged into main", check: (r) => !!r.branches.main && parentsOf(r, "main").length === 2 && subjects(r, "main").includes("Add contact link") },
      { text: "nav.html has Home, About, Contact", check: (r) => (fileAt(r, "main", "nav.html")?.match(/<a>(\w+)<\/a>/g) ?? []).join("") === "<a>Home</a><a>About</a><a>Contact</a>" },
      { text: "No conflict markers were committed", check: (r) => !MARKERS.test(fileAt(r, "main", "nav.html") ?? "") },
      { text: "The merge is finished", check: (r) => settled(r) },
    ],
    hints: ["Start with `git merge contact`.", "Open `nav.html` from the files panel. Keep both links and delete the three marker lines.", "Then `git add nav.html` and `git commit`."],
    solution: [...cmds("git merge contact"), save("nav.html", "<nav>\n  <a>Home</a>\n  <a>About</a>\n  <a>Contact</a>\n</nav>"), ...cmds("git add nav.html", "git commit")],
    why: "Resolving a conflict does not mean choosing a side. The right answer is whatever the file should say.",
  },
  {
    kind: "problem",
    id: "tracked-junk",
    title: "Ignored, yet still tracked",
    level: "Tricky",
    summary: ".gitignore seems to do nothing.",
    story: "`debug.log` was committed long ago. You added it to `.gitignore`, but git keeps reporting changes to it. Make git stop tracking it, and leave the file on your disk.",
    seed: (w) =>
      w.sh("git init").commit("Add server", { "server.js": "listen(80);", "debug.log": "boot ok" })
        .commit("Ignore logs", { ".gitignore": "*.log" }).write({ "debug.log": "boot ok\nrequest /" }),
    goals: [
      { text: "The latest commit no longer has debug.log", check: (r) => fileAt(r, "HEAD", "debug.log") === undefined && !("debug.log" in r.index) },
      { text: "debug.log is still on disk", check: (r) => r.work["debug.log"] !== undefined },
      { text: "server.js and .gitignore are still tracked", check: (r) => !!fileAt(r, "HEAD", "server.js") && !!fileAt(r, "HEAD", ".gitignore") },
      { text: "git status is clean", check: (r) => settled(r) && !getStatus(r).untracked.length },
    ],
    hints: ["`.gitignore` only affects files that are not tracked yet.", "`git rm` stops tracking a file, but it also deletes it, unless you add an option.", "The option is `--cached`. Commit afterwards."],
    solution: cmds("git rm --cached debug.log", 'git commit -m "Stop tracking debug.log"'),
    why: "Ignoring and untracking are separate steps. The old versions stay in history, which matters if the file held a secret.",
  },
  {
    kind: "problem",
    id: "detached-work",
    title: "Commits on no branch",
    level: "Tricky",
    summary: "You committed in detached HEAD state.",
    story: "You checked out the tag `v1.0` to look around, then fixed a bug and committed it there. That commit is on no branch. Save it on a branch named `fix-tax`, then return to `main`.",
    seed: (w) =>
      w.sh("git init").commit("Add shop", { "tax.js": "tax = 0.7;" }).sh("git tag v1.0").commit("Add cart", { "cart.js": "cart();" })
        .sh("git checkout v1.0").commit("Fix tax rate", { "tax.js": "tax = 0.07;" }),
    goals: [
      { text: "fix-tax contains \"Fix tax rate\"", check: (r) => subjects(r, "fix-tax").includes("Fix tax rate") },
      { text: "You are on main", check: (r) => on(r, "main") },
      { text: "main has not changed", check: (r, c) => r.branches.main === c.start.branches.main },
    ],
    hints: ["You are standing on the commit now. Label it before you leave.", "`git switch -c <name>` works from a detached HEAD too."],
    solution: cmds("git switch -c fix-tax", "git switch main"),
    why: "Detached HEAD just means that no label follows your commits. Add a label and it is an ordinary branch.",
  },
  {
    kind: "problem",
    id: "push-rejected",
    title: "Push rejected",
    level: "Tricky",
    summary: "The server has commits you lack.",
    story: "Your push was refused because Mira pushed first. Get both commits onto the server's `main` without erasing hers.",
    seed: (w) =>
      w.teammate(SHOP, "Mira", "Add shop", { "shop.js": "open();" }).sh(`git clone ${SHOP}`)
        .commit("Add wishlist", { "wishlist.js": "wish();" })
        .teammate(SHOP, "Mira", "Add coupons", { "coupons.js": "coupon();" }).sh("git push"),
    goals: [
      { text: "The server still has \"Add coupons\"", check: (r, c) => has(r, r.hosted[SHOP].branches.main, c.start.hosted[SHOP].branches.main) },
      { text: "The server has \"Add wishlist\"", check: (r) => subjects(r, r.hosted[SHOP].branches.main).includes("Add wishlist") },
      { text: "Your main matches the server", check: (r) => r.branches.main === r.hosted[SHOP].branches.main },
    ],
    hints: ["Bring her commit to your side first.", "A plain `git pull` asks how to combine the two. Choose `--rebase` or `--no-rebase`.", "Then push again."],
    solution: cmds("git pull --rebase", "git push"),
    why: "`git push --force` would have worked too, by deleting Mira's commit. The refusal was protecting it.",
  },
  {
    kind: "problem",
    id: "bad-release",
    title: "Undo a pushed commit",
    level: "Tricky",
    summary: "A broken change is live and shared.",
    story: "\"Disable login check\" is on the server and everyone has it. Undo it for the whole team, without rewriting the shared history, and keep the commit that came after.",
    seed: (w) =>
      w.teammate(SHOP, "Mira", "Add login", { "auth.js": "requireLogin();" })
        .teammate(SHOP, "Jon", "Disable login check", { "auth.js": "// requireLogin();" })
        .teammate(SHOP, "Mira", "Add footer", { "footer.html": "<footer></footer>" }).sh(`git clone ${SHOP}`),
    goals: [
      { text: "The login check is back on the server", check: (r) => fileAt(r, r.hosted[SHOP].branches.main, "auth.js") === "requireLogin();\n" },
      { text: "Every original commit is still in history", check: (r, c) => has(r, r.hosted[SHOP].branches.main, c.start.hosted[SHOP].branches.main) },
      { text: "The footer is still there", check: (r) => fileAt(r, r.hosted[SHOP].branches.main, "footer.html") !== undefined },
    ],
    hints: ["Find the commit with `git log --oneline`.", "You need a new commit that does the opposite of the bad one.", "`git revert HEAD~1`, then push."],
    solution: cmds("git revert HEAD~1", "git push"),
    why: "A revert is a normal commit, so teammates receive it with a normal pull.",
  },
  {
    kind: "problem",
    id: "squash-wip",
    title: "Three commits called wip",
    level: "Tricky",
    summary: "Clean up before anyone reviews it.",
    story: "Your branch `profile` has three commits named \"wip\". Turn them into one commit called `Add profile page`, with the same final files.",
    seed: (w) =>
      w.sh("git init").commit("Add shop", { "shop.js": "open();" }).sh("git switch -c profile")
        .commit("wip", { "profile.js": "name();" }).commit("wip", { "profile.js": "name();\nphoto();" }).commit("wip", { "profile.css": "img { width: 64px }" }),
    goals: [
      { text: "profile is one commit ahead of main", check: (r) => !!r.branches.main && parentsOf(r, "profile")[0] === r.branches.main && parentsOf(r, "profile").length === 1 },
      { text: "It is called \"Add profile page\"", check: (r) => subjects(r, "profile")[0] === "Add profile page" },
      { text: "The files are the same as before", check: (r) => fileAt(r, "profile", "profile.js") === "name();\nphoto();\n" && fileAt(r, "profile", "profile.css") === "img { width: 64px }\n" },
      { text: "main has not changed", check: (r, c) => r.branches.main === c.start.branches.main },
    ],
    hints: ["Move the branch back to `main`, but keep all the changes.", "`git reset --soft` moves the label and leaves everything staged.", "`git reset --soft main`, then commit once."],
    solution: cmds("git reset --soft main", 'git commit -m "Add profile page"'),
    why: "`git rebase -i` with `fixup` does this too, and lets you choose which commits to join. A soft reset is quicker when you want a single commit.",
  },
  {
    kind: "problem",
    id: "one-old-file",
    title: "One file from the past",
    level: "Tricky",
    summary: "Last week's stylesheet was better.",
    story: "`style.css` looked right at the tag `v1.0`. Bring back that version of the file and commit it. Leave every other file as it is now.",
    seed: (w) =>
      w.sh("git init").commit("Launch", { "style.css": "body { color: black }", "app.js": "v1();" }).sh("git tag v1.0")
        .commit("Rework colors", { "style.css": "body { color: pink }" }).commit("Update app", { "app.js": "v2();" }),
    goals: [
      { text: "style.css matches v1.0, and is committed", check: (r) => fileAt(r, "main", "style.css") === "body { color: black }\n" },
      { text: "app.js is still the new version", check: (r) => fileAt(r, "main", "app.js") === "v2();\n" },
      { text: "The earlier commits are all still there", check: (r, c) => has(r, "main", c.start.branches.main) },
      { text: "Nothing is left uncommitted", check: (r) => settled(r) },
    ],
    hints: ["You do not need to move the branch. You only need one file.", "`git restore` accepts `--source=<commit>`, and a tag counts as a commit."],
    solution: cmds("git restore --source=v1.0 style.css", 'git commit -am "Restore original colors"'),
    why: "Reverting \"Rework colors\" works here as well. Restoring from a source is handier when many commits touched the file.",
  },
  {
    kind: "problem",
    id: "just-the-fix",
    title: "Ship only the fix",
    level: "Tricky",
    summary: "One good commit on an unfinished branch.",
    story: "The `dev` branch has a security fix in the middle of unfinished work. Put only that fix on `release`.",
    seed: (w) =>
      w.sh("git init").commit("Release 2.0", { "app.js": "run();", "upload.js": "accept('*');" }).sh("git branch -m release", "git switch -c dev")
        .commit("Start chat feature", { "chat.js": "// not done" }).commit("Fix upload security hole", { "upload.js": "accept('image/*');" }).commit("More chat work", { "chat.js": "// still not done" }),
    goals: [
      { text: "release has the fixed upload.js", check: (r) => fileAt(r, "release", "upload.js") === "accept('image/*');\n" },
      { text: "release has no chat code", check: (r) => !!r.branches.release && fileAt(r, "release", "chat.js") === undefined && !subjects(r, "release").some((s) => /chat/i.test(s)) },
      { text: "dev has not changed", check: (r, c) => r.branches.dev === c.start.branches.dev },
    ],
    hints: ["You are on `dev`. The commit has to land on `release`.", "`git log --oneline dev` gives you the hash.", "`git cherry-pick <hash>` copies one commit onto the current branch."],
    solution: cmds("git switch release", "git cherry-pick dev~1"),
    why: "A merge would have brought the chat work along. Cherry-pick copies a single change.",
  },
  {
    kind: "problem",
    id: "interrupted",
    title: "Drop everything",
    level: "Tricky",
    summary: "An urgent fix arrives while your work is half done.",
    story: "You are on `checkout` with an uncommitted edit in `pay.js`. The site is down: `config.js` on `main` says `port = 8O` with a letter O. Fix it to `port = 80` on `main`, then come back and carry on with your edit uncommitted.",
    seed: (w) =>
      w.sh("git init").commit("Add shop", { "config.js": "port = 8O", "pay.js": "pay();" }).sh("git switch -c checkout")
        .commit("Start checkout", { "pay.js": "pay();\ncard();" }).write({ "pay.js": "pay();\ncard();\npaypal(" }),
    goals: [
      { text: "main has the fixed config.js", check: (r) => fileAt(r, "main", "config.js") === "port = 80\n" },
      { text: "main has none of your unfinished work", check: (r) => fileAt(r, "main", "pay.js") === "pay();\n" },
      { text: "You are back on checkout", check: (r) => on(r, "checkout") },
      { text: "Your pay.js edit is there, uncommitted", check: (r) => !!r.work["pay.js"]?.endsWith("paypal(\n") && !fileAt(r, "checkout", "pay.js")?.includes("paypal") },
      { text: "The stash is empty", check: (r) => !r.stash.length },
    ],
    hints: ["If you just switch, git refuses, because your edit is in the way.", "`git stash` puts it on a shelf.", "Fix and commit on `main`, switch back, then `git stash pop`."],
    solution: [...cmds("git stash", "git switch main"), save("config.js", "port = 80"), ...cmds('git commit -am "Fix port number"', "git switch checkout", "git stash pop")],
    why: "The stash belongs to the repository, not to a branch. You could have popped it anywhere, so mind where you are.",
  },
  {
    kind: "problem",
    id: "deleted-branch",
    title: "The deleted branch",
    level: "Nasty",
    summary: "You used -D and meant a different branch.",
    story: "You ran `git branch -D payments` a minute ago. It was never merged and never pushed. Bring the branch back with both of its commits.",
    seed: (w) =>
      w.sh("git init").commit("Add shop", { "shop.js": "open();" }).sh("git switch -c payments")
        .commit("Add card form", { "card.js": "form();" }).commit("Add refunds", { "refund.js": "refund();" })
        .sh("git switch main").commit("Update shop", { "shop.js": "open();\nclose();" }).sh("git branch -D payments"),
    goals: [
      { text: "payments exists again", check: (r) => !!r.branches.payments },
      { text: "It ends with \"Add refunds\", as before", check: (r) => subjects(r, "payments").slice(0, 2).join() === "Add refunds,Add card form" },
      { text: "main has not changed", check: (r, c) => r.branches.main === c.start.branches.main },
    ],
    hints: ["The label is gone. The commits are not.", "`git reflog` lists every commit you have stood on.", "Find \"Add refunds\", then `git branch payments <hash>`."],
    solution: cmds("git reflog", "git branch payments HEAD@{2}"),
    why: "Deleting a branch removes a name, nothing more. Unreferenced commits normally survive for at least two weeks.",
  },
  {
    kind: "problem",
    id: "hard-reset",
    title: "One reset too far",
    level: "Nasty",
    summary: "A hard reset ate a day of commits, and you kept going.",
    story: "You meant to drop one commit and dropped three. Then you committed \"Add changelog\" on top. Get \"Add tests\" and \"Add docs\" back on `main`, leave \"Broken experiment\" out, and keep the changelog.",
    seed: (w) =>
      w.sh("git init").commit("Add library", { "lib.js": "lib();" }).commit("Add tests", { "test.js": "test();" }).commit("Add docs", { "docs.md": "# Docs" })
        .commit("Broken experiment", { "lib.js": "explode();" }).sh("git reset --hard HEAD~3").commit("Add changelog", { "changelog.md": "# 1.0" }),
    goals: [
      { text: "main has the tests and the docs", check: (r) => fileAt(r, "main", "test.js") !== undefined && fileAt(r, "main", "docs.md") !== undefined },
      { text: "main has the changelog", check: (r) => fileAt(r, "main", "changelog.md") !== undefined },
      { text: "The broken experiment is not on main", check: (r) => fileAt(r, "main", "lib.js") === "lib();\n" && !subjects(r, "main").includes("Broken experiment") },
      { text: "Everything is committed, on main", check: (r) => settled(r) && on(r, "main") },
    ],
    hints: ["Use `git reflog` to find \"Add docs\". It still has \"Add tests\" as its parent.", "Two ways work: cherry-pick the two lost commits, or merge the commit \"Add docs\".", "`git merge <hash of Add docs>` brings both back at once."],
    solution: cmds("git reflog", "git merge HEAD@{3}"),
    why: "Any commit can be merged, not just a branch. Had those changes never been committed, the hard reset would have been final.",
  },
  {
    kind: "problem",
    id: "rebase-conflict",
    title: "Conflict in mid-rebase",
    level: "Nasty",
    summary: "Your branch and main disagree about a price.",
    story: "Rebase `sale` onto `main`. Both changed the same line in `price.js`. The final version must use the new base price and keep the discount: `price = 25 * 0.9;`. End with a straight history.",
    seed: (w) =>
      w.sh("git init").commit("Add price", { "price.js": "price = 20;" }).sh("git switch -c sale")
        .commit("Apply discount", { "price.js": "price = 20 * 0.9;" }).commit("Add sale banner", { "banner.html": "<b>Sale</b>" })
        .sh("git switch main").commit("Raise base price", { "price.js": "price = 25;" }).sh("git switch sale"),
    goals: [
      { text: "sale sits on top of main", check: (r) => !!r.branches.main && has(r, "sale", r.branches.main) && subjects(r, "sale").length === 4 },
      { text: "price.js says price = 25 * 0.9;", check: (r) => fileAt(r, "sale", "price.js") === "price = 25 * 0.9;\n" },
      { text: "The banner commit survived", check: (r) => fileAt(r, "sale", "banner.html") !== undefined },
      { text: "No merge commit, nothing in progress", check: (r) => settled(r) && on(r, "sale") && newestAreSingle(r) },
    ],
    hints: ["Run `git rebase main` and read what it says.", "Fix the file, then `git add price.js`.", "Continue with `git rebase --continue`, not with a new commit."],
    solution: [...cmds("git rebase main"), save("price.js", "price = 25 * 0.9;"), ...cmds("git add price.js", "git rebase --continue")],
    why: "During a rebase \"ours\" is the branch you are moving onto, and \"theirs\" is your own commit. That is the reverse of a merge.",
  },
  {
    kind: "problem",
    id: "find-the-bug",
    title: "Which commit broke it?",
    level: "Nasty",
    summary: "Search the history by halves, then undo the culprit.",
    story: "`rate.js` was correct at `v1.0`: `rate = 1.19`. Now it is wrong, and the messages do not say why. Find the commit that broke it, then revert that commit on `main` and keep all the others.",
    seed: (w) =>
      w.sh("git init").commit("Release 1.0", { "rate.js": "rate = 1.19", "app.js": "a();" }).sh("git tag v1.0")
        .commit("Update app", { "app.js": "a();\nb();" }).commit("Tidy up", { "util.js": "u();" }).commit("Small cleanup", { "app.js": "a();\nb();\nc();" })
        .commit("Improve formatting", { "util.js": "u();\nv();", "rate.js": "rate = 11.9" }).commit("Refactor", { "app.js": "a();\nc();" })
        .commit("Update util", { "util.js": "u();\nv();\nw();" }).commit("Polish", { "readme.md": "# App" }),
    goals: [
      { text: "rate.js on main is correct again", check: (r) => fileAt(r, "main", "rate.js") === "rate = 1.19\n" },
      { text: "The culprit was reverted, not edited over", check: (r) => subjects(r, "main").includes('Revert "Improve formatting"') },
      { text: "The other commits are all still there", check: (r, c) => has(r, "main", c.start.branches.main) && fileAt(r, "main", "readme.md") !== undefined },
      { text: "You are on main, with no bisect running", check: (r) => on(r, "main") && !r.bisect && settled(r) },
    ],
    hints: ["`git bisect start`, then `git bisect bad`, then `git bisect good v1.0`. Git now jumps to the middle.", "At each stop run `cat rate.js` and answer `git bisect good` or `git bisect bad`.", "When git names the first bad commit, run `git bisect reset`, then revert that hash. The util.js change may conflict: keep all three lines, `git add` it, and run `git revert --continue`."],
    solution: [
      ...cmds("git bisect start", "git bisect bad", "git bisect good v1.0", "git bisect good", "git bisect bad", "git bisect bad", "git bisect reset", "git revert HEAD~3"),
      save("util.js", "u();\nv();\nw();"),
      ...cmds("git add util.js", "git revert --continue"),
    ],
    why: "Bisect needs about log2(n) checks: 7 for a hundred commits, 10 for a thousand. `git log -p rate.js` also works when you already know the file.",
  },
];

function newestAreSingle(r: Parameters<typeof settled>[0]) {
  return subjects(r, "sale").length === 4 && parentsOf(r, "sale").length === 1 && parentsOf(r, "sale~1").length === 1;
}
