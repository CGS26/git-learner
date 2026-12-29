import { getStatus, headId, resolve } from "@/lib/git/repo";
import type { Lesson } from "./types";
import { cmds, fileAt, has, on, parentsOf, save, settled, subjects } from "./world";

const BAKERY = "https://git.example/bakery/site.git";

export const lessons: Lesson[] = [
  {
    kind: "lesson",
    id: "first-commit",
    title: "Your first commit",
    summary: "Turn a folder into a repository and save a snapshot.",
    intro:
      "Git keeps snapshots of a folder. Each snapshot is a commit. You choose what goes into one, so making a commit takes two moves: stage the files, then commit them.",
    seed: (w) => w.write({ "index.html": "<h1>Corner Bakery</h1>" }),
    steps: [
      {
        title: "Create the repository",
        body: "There is one file here and git knows nothing about it. Run `git init` to start tracking this folder.",
        answer: cmds("git init"),
        check: (r) => r.initialized,
      },
      {
        title: "Ask git what it sees",
        body: "Run `git status`. It is the command to reach for whenever you feel lost, and it never changes anything.\n\nLook for `index.html` under \"Untracked files\".",
        answer: cmds("git status"),
        check: (_, c) => c.ran(/^git status/),
      },
      {
        title: "Stage the file",
        body: "Run `git add index.html`. The file moves to the staging area, which is the draft of your next commit. Watch it change place in the files panel.",
        answer: cmds("git add index.html"),
        check: (r) => "index.html" in r.index,
      },
      {
        title: "Commit it",
        body: "Run `git commit -m \"Add home page\"`. The text after `-m` is the message. Write what the commit does, so that you can find it later.",
        answer: cmds('git commit -m "Add home page"'),
        check: (r) => !!headId(r),
      },
      {
        title: "Change something",
        body: "Add a line to the page. You can click `index.html` in the files panel, or type:\n\n`echo \"<p>Open at 7</p>\" >> index.html`",
        answer: cmds('echo "<p>Open at 7</p>" >> index.html'),
        check: (r) => r.work["index.html"] !== undefined && r.work["index.html"] !== fileAt(r, "HEAD", "index.html"),
      },
      {
        title: "Make a second commit",
        body: "Same two moves: stage, then commit. For files git already tracks you can do both at once with `git commit -am \"Add opening hours\"`.",
        answer: cmds('git commit -am "Add opening hours"'),
        check: (r) => subjects(r, "HEAD").length >= 2 && settled(r),
      },
      {
        title: "Read the history",
        body: "Run `git log --oneline`. Newest is on top. The code at the start of each line is the commit's hash, its permanent name.",
        answer: cmds("git log --oneline"),
        check: (_, c) => c.ran(/^git log/),
      },
    ],
    recap: "Edit, `git add`, `git commit`. Everything else in git builds on that loop.",
  },
  {
    kind: "lesson",
    id: "read-changes",
    title: "Read your changes",
    summary: "See what you are about to commit, line by line.",
    intro:
      "Your work lives in three places: the files on disk, the staging area, and the last commit. `git diff` compares two of them at a time.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add price list", { "prices.txt": "bread 3.00\nrolls 0.60\ncake 18.00", "hours.txt": "Mon-Fri 7-18" })
        .write({ "prices.txt": "bread 3.20\nrolls 0.60\ncake 18.00\nbagel 1.10", "hours.txt": "Mon-Sat 7-18" }),
    steps: [
      {
        title: "See unstaged changes",
        body: "Two files were edited. Run `git diff`. Lines with `-` were removed and lines with `+` were added.",
        answer: cmds("git diff"),
        check: (_, c) => c.ran(/^git diff( |$)(?!.*--(staged|cached))/),
      },
      {
        title: "Stage one file only",
        body: "The price change and the opening hours are separate ideas, so they deserve separate commits. Stage just the prices with `git add prices.txt`.",
        answer: cmds("git add prices.txt"),
        check: (r) => getStatus(r).staged.some((c) => c.path === "prices.txt") && !getStatus(r).staged.some((c) => c.path === "hours.txt"),
      },
      {
        title: "See what is staged",
        body: "`git diff` now shows only the hours, because it compares disk with staging. To see what the next commit will contain, run `git diff --staged`.",
        answer: cmds("git diff --staged"),
        check: (_, c) => c.ran(/^git diff .*--(staged|cached)/),
      },
      {
        title: "Commit the prices",
        body: "Run `git commit -m \"Raise bread price, add bagels\"`. No `-a` this time, or the hours would come along too.",
        answer: cmds('git commit -m "Raise bread price, add bagels"'),
        check: (r) => fileAt(r, "HEAD", "prices.txt")!.includes("bagel") && !fileAt(r, "HEAD", "hours.txt")!.includes("Sat"),
      },
      {
        title: "Commit the hours",
        body: "Now stage and commit `hours.txt` as its own commit.",
        answer: cmds("git add hours.txt", 'git commit -m "Open on Saturdays"'),
        check: (r) => settled(r) && fileAt(r, "HEAD", "hours.txt")!.includes("Sat"),
      },
      {
        title: "Look back at a commit",
        body: "`git show` prints the latest commit and its diff. Name an older one with `git show HEAD~1`, which means \"one before HEAD\". Try that.",
        answer: cmds("git show HEAD~1"),
        check: (_, c) => c.ran(/^git show .+/),
      },
    ],
    recap: "`git diff` is disk against staging. `git diff --staged` is staging against the last commit. `git show` is one commit against its parent.",
  },
  {
    kind: "lesson",
    id: "undo-edits",
    title: "Undo uncommitted edits",
    summary: "Unstage a file, or throw an edit away.",
    intro: "Until you commit, a mistake sits in one of two places: the staging area or your files. `git restore` cleans up both, and one of them cannot be undone.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add menu", { "menu.txt": "espresso\nlatte\ntea", "notes.txt": "call the miller" })
        .write({ "menu.txt": "espresso\nlatte\ntea\nasdfgh", "notes.txt": "call the miller\nbuy flour" })
        .sh("git add ."),
    steps: [
      {
        title: "See the mess",
        body: "Someone ran `git add .` too early. Run `git status`: both files are staged, but only the notes are ready.",
        answer: cmds("git status"),
        check: (_, c) => c.ran(/^git status/),
      },
      {
        title: "Unstage the menu",
        body: "Run `git restore --staged menu.txt`. This takes the file out of the next commit. Your edit stays on disk, so nothing is lost.",
        answer: cmds("git restore --staged menu.txt"),
        check: (r) => !getStatus(r).staged.some((c) => c.path === "menu.txt") && getStatus(r).staged.some((c) => c.path === "notes.txt"),
      },
      {
        title: "Throw the edit away",
        body: "The extra line in `menu.txt` is junk. Run `git restore menu.txt` to put back the last staged version.\n\nTake care with this one. The edit was never committed, so git has no copy of it.",
        answer: cmds("git restore menu.txt"),
        check: (r) => r.work["menu.txt"] === fileAt(r, "HEAD", "menu.txt"),
      },
      {
        title: "Commit what is left",
        body: "Only the notes are staged now. Commit them with any message.",
        answer: cmds('git commit -m "Update notes"'),
        check: (r) => settled(r) && subjects(r, "HEAD").length === 2,
      },
    ],
    recap: "`git restore --staged <file>` unstages and is safe. `git restore <file>` deletes your edit for good.",
  },
  {
    kind: "lesson",
    id: "branches",
    title: "Work on a branch",
    summary: "Try an idea without touching the main line.",
    intro: "A branch is a movable label on a commit. When you commit, the label you are on moves forward. `HEAD` marks which label that is.",
    seed: (w) =>
      w.sh("git init").commit("Add home page", { "index.html": "<h1>Corner Bakery</h1>" }).commit("Add styles", { "style.css": "h1 { color: brown }" }),
    steps: [
      {
        title: "Create a branch and move to it",
        body: "Run `git switch -c menu-page`. The `-c` creates the branch. In the graph, both labels now sit on the same commit.",
        answer: cmds("git switch -c menu-page"),
        check: (r) => on(r, "menu-page"),
      },
      {
        title: "Commit on the branch",
        body: "Create a file and commit it:\n\n`echo \"<h1>Menu</h1>\" > menu.html`\n\nThen stage it and commit. Watch which label moves.",
        answer: cmds('echo "<h1>Menu</h1>" > menu.html', "git add menu.html", 'git commit -m "Add menu page"'),
        check: (r) => !!r.branches["menu-page"] && r.branches["menu-page"] !== r.branches.main && has(r, "menu-page", r.branches.main),
      },
      {
        title: "Go back to main",
        body: "Run `git switch main`, then `ls`. The menu page is gone from the folder, because `main` never had it. It is safe on the other branch.",
        answer: cmds("git switch main", "ls"),
        check: (r, c) => on(r, "main") && c.ran(/^ls/),
      },
      {
        title: "Let main move on",
        body: "Edit `style.css` in any way and commit it on `main`. The graph now splits in two, since each branch has a commit the other lacks.",
        answer: cmds('echo "body { margin: 0 }" >> style.css', 'git commit -am "Remove page margin"'),
        check: (r) => !!r.branches["menu-page"] && !has(r, "menu-page", r.branches.main) && !has(r, "main", r.branches["menu-page"]),
      },
      {
        title: "List the branches",
        body: "Run `git branch`. The star marks where you are.",
        answer: cmds("git branch"),
        check: (_, c) => c.ran(/^git branch/),
      },
    ],
    recap: "`git switch -c <name>` starts a branch, `git switch <name>` moves between them. Making one costs nothing, so make many.",
  },
  {
    kind: "lesson",
    id: "merge",
    title: "Merge a branch",
    summary: "Bring finished work back into main.",
    intro: "Merging takes the commits of another branch into the one you are on. Depending on the history, git either slides the label forward or creates a commit with two parents.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add home page", { "index.html": "<h1>Corner Bakery</h1>" })
        .sh("git switch -c footer")
        .commit("Add footer", { "footer.html": "<footer>Main St 4</footer>" })
        .sh("git switch main", "git branch gallery")
        .sh("git switch gallery")
        .commit("Add gallery", { "gallery.html": "<h1>Photos</h1>" })
        .sh("git switch main"),
    steps: [
      {
        title: "Merge the footer",
        body: "You are on `main`, which is where the work should land. Run `git merge footer`.\n\nGit says \"Fast-forward\": `main` had no new commits of its own, so its label just slid ahead.",
        answer: cmds("git merge footer"),
        check: (r) => has(r, "main", r.branches.footer ?? resolve(r, "HEAD")) && fileAt(r, "main", "footer.html") !== undefined,
      },
      {
        title: "Merge the gallery",
        body: "Now run `git merge gallery`. This time both sides have commits, so git creates a merge commit that joins them. Find it in the graph: it has two lines going in.",
        answer: cmds("git merge gallery"),
        check: (r) => fileAt(r, "main", "gallery.html") !== undefined && parentsOf(r, "main").length === 2,
      },
      {
        title: "Tidy up",
        body: "Both branches are merged, so their labels are no longer needed. Run `git branch -d footer gallery`. The commits stay, because `main` contains them.",
        answer: cmds("git branch -d footer gallery"),
        check: (r) => !r.branches.footer && !r.branches.gallery,
      },
    ],
    recap: "Switch to the branch that should receive the work, then `git merge <other>`. The other branch does not change.",
  },
  {
    kind: "lesson",
    id: "conflicts",
    title: "Resolve a conflict",
    summary: "Two branches changed the same line. You decide.",
    intro: "Git merges most things alone. When both sides changed the same lines, it stops and asks. A conflict is a question, not an error.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add opening hours", { "hours.txt": "Opening hours\nWeekdays 8-18\nClosed on Sunday" })
        .sh("git switch -c summer")
        .commit("Summer hours", { "hours.txt": "Opening hours\nWeekdays 7-20\nClosed on Sunday" })
        .sh("git switch main")
        .commit("Open earlier", { "hours.txt": "Opening hours\nWeekdays 6-18\nClosed on Sunday" }),
    steps: [
      {
        title: "Start the merge",
        body: "Run `git merge summer`. Both branches edited the weekday line, so the merge pauses half way.",
        answer: cmds("git merge summer"),
        check: (r) => r.op?.type === "merge",
      },
      {
        title: "Look at the conflict",
        body: "Run `cat hours.txt`. Between `<<<<<<<` and `=======` is your version. Between `=======` and `>>>>>>>` is theirs.",
        answer: cmds("cat hours.txt"),
        check: (_, c) => c.ran(/^(cat hours|git diff|edit hours|nano hours|vim hours|code hours)/),
      },
      {
        title: "Write the answer",
        body: "The bakery wants the early start and the late finish: `Weekdays 6-20`.\n\nClick `hours.txt` in the files panel. Leave one weekday line and delete all three marker lines, then save.",
        answer: [save("hours.txt", "Opening hours\nWeekdays 6-20\nClosed on Sunday")],
        check: (r) => /^Weekdays 6-20$/m.test(r.work["hours.txt"] ?? "") && !/[<=>]{7}|6-18|7-20/.test(r.work["hours.txt"]),
      },
      {
        title: "Mark it resolved",
        body: "Run `git add hours.txt`. During a merge, staging a file tells git that you are happy with it.",
        answer: cmds("git add hours.txt"),
        check: (r) => !Object.keys(r.conflicts).length,
      },
      {
        title: "Finish the merge",
        body: "Run `git commit`. Git already has a merge message ready, so you do not need `-m`.",
        answer: cmds("git commit"),
        check: (r) => settled(r) && parentsOf(r, "main").length === 2,
      },
    ],
    recap: "Edit the file until it reads the way you want, `git add` it, `git commit`. If you want out, `git merge --abort` puts everything back.",
  },
  {
    kind: "lesson",
    id: "rewrite-local",
    title: "Fix commits you have not shared",
    summary: "Amend the last one, or step back and redo it.",
    intro: "While a commit exists only on your machine you are free to replace it. Two tools do this: `--amend` for the latest commit, and `reset` to go further back.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add order form", { "order.html": "<form></form>" })
        .commit("Add emial field", { "email.html": "<input type=email>" })
        .write({ "phone.html": "<input type=tel>" }),
    steps: [
      {
        title: "Correct the message",
        body: "The last commit says \"emial\". Run `git commit --amend -m \"Add email field\"`.\n\nThe hash changes. Amending makes a new commit and drops the old one, which the graph shows faded.",
        answer: cmds('git commit --amend -m "Add email field"'),
        check: (r) => subjects(r, "HEAD")[0] === "Add email field" && subjects(r, "HEAD").length === 2,
      },
      {
        title: "Add a forgotten file",
        body: "`phone.html` should have been in that commit too. Stage it, then run `git commit --amend --no-edit` to keep the message.",
        answer: cmds("git add phone.html", "git commit --amend --no-edit"),
        check: (r) => fileAt(r, "HEAD", "phone.html") !== undefined && subjects(r, "HEAD").length === 2,
      },
      {
        title: "Undo the commit, keep the work",
        body: "You decide the two fields should be separate commits after all. Run `git reset HEAD~1`. The branch moves back one commit, and the files stay on disk.",
        answer: cmds("git reset HEAD~1"),
        check: (r) => subjects(r, "HEAD").length === 1 && "email.html" in r.work && "phone.html" in r.work,
      },
      {
        title: "Commit them separately",
        body: "Make one commit for `email.html` and another for `phone.html`.",
        answer: cmds("git add email.html", 'git commit -m "Add email field"', "git add phone.html", 'git commit -m "Add phone field"'),
        check: (r) => settled(r) && subjects(r, "HEAD").length === 3 && !getStatus(r).untracked.length,
      },
    ],
    recap: "`reset --soft` keeps changes staged, plain `reset` keeps them on disk, `reset --hard` deletes them. Use these only on commits nobody else has.",
  },
  {
    kind: "lesson",
    id: "revert",
    title: "Undo a shared commit",
    summary: "Cancel a change without rewriting history.",
    intro: "Once others have your commit, removing it from history breaks their copies. `git revert` adds a new commit that does the opposite instead.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add checkout", { "checkout.js": "const tax = 0.07;" })
        .commit("Remove tax", { "checkout.js": "const tax = 0;" })
        .commit("Add receipt", { "receipt.js": "print(total);" }),
    steps: [
      {
        title: "Find the bad commit",
        body: "Customers are paying no tax. Run `git log --oneline` and find the commit that caused it.",
        answer: cmds("git log --oneline"),
        check: (_, c) => c.ran(/^git log/),
      },
      {
        title: "Revert it",
        body: "Run `git revert` with that commit's hash, or `git revert HEAD~1`, since it is one before the latest.",
        answer: cmds("git revert HEAD~1"),
        check: (r) => settled(r) && fileAt(r, "HEAD", "checkout.js") === "const tax = 0.07;\n" && subjects(r, "HEAD").length === 4,
      },
      {
        title: "See what it did",
        body: "Run `git show`. The new commit is the mirror image of the bad one, and the receipt from the commit in between is untouched.",
        answer: cmds("git show"),
        check: (_, c) => c.ran(/^git show/),
      },
    ],
    recap: "Shared history: `git revert`. Private history: `git reset` or `--amend`.",
  },
  {
    kind: "lesson",
    id: "stash",
    title: "Set work aside",
    summary: "Park a half-finished change and come back to it.",
    intro: "Sometimes you must switch task before your work is worth a commit. The stash is a shelf for changes like that.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add order page", { "order.js": "let items = [];", "home.js": "title = 'Bakry';" })
        .write({ "order.js": "let items = [];\n// TODO half done" }),
    steps: [
      {
        title: "Shelve the change",
        body: "You are half way through `order.js` when someone spots a typo on the home page. Run `git stash`. Your files go back to the last commit.",
        answer: cmds("git stash"),
        check: (r) => r.stash.length === 1 && getStatus(r).clean,
      },
      {
        title: "Fix the typo",
        body: "Change `Bakry` to `Bakery` in `home.js` and commit it.",
        answer: [save("home.js", "title = 'Bakery';"), { cmd: 'git commit -am "Fix typo in title"' }],
        check: (r) => fileAt(r, "HEAD", "home.js")!.includes("Bakery") && getStatus(r).clean,
      },
      {
        title: "Check the shelf",
        body: "Run `git stash list`. Your change is waiting as `stash@{0}`.",
        answer: cmds("git stash list"),
        check: (_, c) => c.ran(/^git stash list/),
      },
      {
        title: "Take it back",
        body: "Run `git stash pop`. It reapplies the change and removes it from the shelf.",
        answer: cmds("git stash pop"),
        check: (r) => !r.stash.length && (r.work["order.js"] ?? "").includes("TODO"),
      },
    ],
    recap: "`git stash`, then `git stash pop`. New files are left behind unless you add `-u`.",
  },
  {
    kind: "lesson",
    id: "remotes",
    title: "Clone and push",
    summary: "Get a project from a server and send work back.",
    intro: "A remote is another copy of the repository, usually on a server. `origin` is the nickname git gives to the one you cloned from.",
    seed: (w) =>
      w.teammate(BAKERY, "Mira", "Add home page", { "index.html": "<h1>Corner Bakery</h1>" })
        .teammate(BAKERY, "Mira", "Add contact page", { "contact.html": "<p>555 0142</p>" }),
    steps: [
      {
        title: "Clone the project",
        body: `Run \`git clone ${BAKERY}\`. You get the files and the full history.`,
        answer: cmds(`git clone ${BAKERY}`),
        check: (r) => r.initialized && !!r.remotes.origin,
      },
      {
        title: "Meet origin/main",
        body: "Run `git branch -a`. `main` is yours. `remotes/origin/main` is your record of where the server's `main` was when you last asked.",
        answer: cmds("git branch -a"),
        check: (_, c) => c.ran(/^git (branch|log)/),
      },
      {
        title: "Commit something",
        body: "Change `contact.html` and commit it. In the graph your `main` moves ahead, and `origin/main` stays put.",
        answer: cmds('echo "<p>Main St 4</p>" >> contact.html', 'git commit -am "Add address"'),
        check: (r) => settled(r) && r.branches.main !== r.remoteRefs["origin/main"],
      },
      {
        title: "Push it",
        body: "Run `git push`. The server now has your commit, and `origin/main` catches up.",
        answer: cmds("git push"),
        check: (r) => !!r.branches.main && r.hosted[BAKERY].branches.main === r.branches.main && subjects(r, "main").length > 2,
      },
      {
        title: "Push a new branch",
        body: "Create a branch called `map`, commit any file on it, then run `git push -u origin map`.\n\nThe `-u` links the two branches, so from then on a plain `git push` is enough.",
        answer: cmds("git switch -c map", 'echo "<img src=map.png>" > map.html', "git add map.html", 'git commit -m "Add map"', "git push -u origin map"),
        check: (r) => !!r.hosted[BAKERY].branches.map && r.upstream.map === "origin/map" && !has(r, "main", r.branches.map),
      },
    ],
    recap: "`git clone` once, then commit and `git push`. The first push of a new branch needs `-u origin <name>`.",
  },
  {
    kind: "lesson",
    id: "pull",
    title: "Keep up with a team",
    summary: "Fetch, pull, and handle a history that split.",
    intro: "Other people push while you work. `git fetch` downloads their commits and changes nothing of yours. `git pull` downloads and then integrates.",
    seed: (w) =>
      w.teammate(BAKERY, "Mira", "Add home page", { "index.html": "<h1>Corner Bakery</h1>" })
        .sh(`git clone ${BAKERY}`)
        .teammate(BAKERY, "Mira", "Add price list", { "prices.txt": "bread 3.00" }),
    steps: [
      {
        title: "Fetch",
        body: "Mira has pushed since you cloned. Run `git fetch`. In the graph `origin/main` moves, and your `main` does not.",
        answer: cmds("git fetch"),
        check: (r) => r.remoteRefs["origin/main"] === r.hosted[BAKERY].branches.main,
      },
      {
        title: "Look before you take it",
        body: "Run `git log main..origin/main`. The two dots mean \"commits the second one has and the first one lacks\".",
        answer: cmds("git log main..origin/main"),
        check: (_, c) => c.ran(/^git (log|diff|show) .*origin\/main/),
      },
      {
        title: "Pull",
        body: "Run `git pull`. You had no commits of your own, so your branch fast-forwards.",
        answer: cmds("git pull"),
        check: (r) => !!r.branches.main && r.branches.main === r.remoteRefs["origin/main"],
      },
      {
        title: "Both of you commit",
        body: "Create `about.html` and commit it. While you do, Mira pushes again.",
        before: (w) => w.teammate(BAKERY, "Mira", "Add cake prices", { "prices.txt": "bread 3.00\ncake 18.00" }),
        answer: cmds('echo "<h1>About us</h1>" > about.html', "git add about.html", 'git commit -m "Add about page"'),
        check: (r) => settled(r) && fileAt(r, "main", "about.html") !== undefined,
      },
      {
        title: "Try to push",
        body: "Run `git push`. The server refuses, because accepting would lose Mira's commit. Then run `git fetch` to see the split in the graph.",
        answer: cmds("git push", "git fetch"),
        check: (r) => r.remoteRefs["origin/main"] === r.hosted[BAKERY].branches.main,
      },
      {
        title: "Pull with rebase, then push",
        body: "Run `git pull --rebase`. It places your commit after hers and keeps the line straight. Then `git push`.\n\n`git pull --no-rebase` would make a merge commit instead. Both are fine.",
        answer: cmds("git pull --rebase", "git push"),
        check: (r) => !!r.branches.main && r.hosted[BAKERY].branches.main === r.branches.main && subjects(r, "main").includes("Add cake prices") && fileAt(r, "main", "about.html") !== undefined,
      },
    ],
    recap: "Rejected push? Pull first, then push again. Never force a push onto a branch you share.",
  },
  {
    kind: "lesson",
    id: "rebase",
    title: "Rebase a branch",
    summary: "Replay your commits on top of the latest main.",
    intro: "A rebase takes your branch's commits and applies them again, one at a time, from a new starting point. The result reads as if you had begun today.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add home page", { "index.html": "<h1>Corner Bakery</h1>" })
        .sh("git switch -c orders")
        .commit("Add order form", { "order.html": "<form></form>" })
        .commit("Add order button", { "order.html": "<form><button>Order</button></form>" })
        .sh("git switch main")
        .commit("Add styles", { "style.css": "h1 { color: brown }" })
        .sh("git switch orders"),
    steps: [
      {
        title: "See the split",
        body: "Run `git log --oneline --graph --all`. `orders` began before `main` got its styles.",
        answer: cmds("git log --oneline --graph --all"),
        check: (_, c) => c.ran(/^git log/),
      },
      {
        title: "Rebase onto main",
        body: "You are on `orders`. Run `git rebase main`.\n\nThe two commits now sit on top of `main` with new hashes. The faded ones in the graph are the originals.",
        answer: cmds("git rebase main"),
        check: (r) => !!r.branches.orders && has(r, "orders", r.branches.main) && parentsOf(r, "orders").length === 1,
      },
      {
        title: "Fast-forward main",
        body: "Because the history is a straight line again, merging is trivial. Switch to `main` and merge `orders`.",
        answer: cmds("git switch main", "git merge orders"),
        check: (r) => !!r.branches.main && r.branches.main === r.branches.orders && parentsOf(r, "main").length === 1,
      },
    ],
    recap: "Rebase your own branch before you share it. Do not rebase commits that other people already build on.",
  },
  {
    kind: "lesson",
    id: "cherry-pick",
    title: "Copy one commit",
    summary: "Take a single fix from another branch.",
    intro: "Merging brings everything. When you want one commit and not the rest, use `git cherry-pick`.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add shop", { "shop.js": "open();", "price.js": "price = 3;" })
        .sh("git tag v1.0", "git switch -c redesign")
        .commit("Start new layout", { "layout.css": "main { display: grid }" })
        .commit("Fix price rounding", { "price.js": "price = 3.20;" })
        .commit("Unfinished header", { "header.html": "<header>" })
        .sh("git switch main"),
    steps: [
      {
        title: "Find the commit",
        body: "The `redesign` branch is not ready, but it contains a fix you need today. Run `git log --oneline redesign` and find it.",
        answer: cmds("git log --oneline redesign"),
        check: (_, c) => c.ran(/^git log .*(redesign|--all)/),
      },
      {
        title: "Pick it",
        body: "Run `git cherry-pick` with the hash of \"Fix price rounding\". `redesign~1` works too: one before the tip of that branch.",
        answer: cmds("git cherry-pick redesign~1"),
        check: (r) => fileAt(r, "main", "price.js") === "price = 3.20;\n" && fileAt(r, "main", "layout.css") === undefined && fileAt(r, "main", "header.html") === undefined,
      },
      {
        title: "Tag the release",
        body: "Give this commit a permanent name with `git tag v1.0.1`. Unlike a branch, a tag does not move.",
        answer: cmds("git tag v1.0.1"),
        check: (r) => !!r.tags["v1.0.1"] && r.tags["v1.0.1"] === r.branches.main,
      },
    ],
    recap: "`git cherry-pick <commit>` copies the change. The copy has its own hash, and the original stays where it was.",
  },
  {
    kind: "lesson",
    id: "reflog",
    title: "Get lost work back",
    summary: "Use the reflog, the diary of everywhere HEAD has been.",
    intro: "Commits do not vanish when no branch points at them. Git keeps them for weeks, and the reflog remembers how to find them.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add recipes", { "recipes.txt": "rye bread" })
        .commit("Add baguette", { "recipes.txt": "rye bread\nbaguette" })
        .commit("Add croissant", { "recipes.txt": "rye bread\nbaguette\ncroissant" }),
    steps: [
      {
        title: "Lose something on purpose",
        body: "Run `git reset --hard HEAD~2`. Two commits leave the branch, and the recipes leave the file.",
        answer: cmds("git reset --hard HEAD~2"),
        check: (r) => subjects(r, "HEAD").length === 1,
      },
      {
        title: "Open the diary",
        body: "`git log` no longer shows them. Run `git reflog`. Each line is a place `HEAD` has been, newest first.",
        answer: cmds("git reflog"),
        check: (_, c) => c.ran(/^git reflog/),
      },
      {
        title: "Go back",
        body: "`HEAD@{1}` means \"where HEAD was one move ago\". Run `git reset --hard HEAD@{1}`.",
        answer: cmds("git reset --hard HEAD@{1}"),
        check: (r) => subjects(r, "HEAD").length === 3 && settled(r),
      },
    ],
    recap: "If it was committed, you can nearly always get it back. If it was never committed, you cannot. So commit often.",
  },
];
