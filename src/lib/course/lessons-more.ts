import { getStatus, isIgnored } from "@/lib/git/repo";
import { isLink, linkId } from "@/lib/git/sha1";
import type { Lesson } from "./types";
import { cmds, edit, fileAt, has, on, save, settled, subjects } from "./world";

const FONTS = "https://git.example/type/fonts.git";
const SHOP = "https://git.example/bakery/shop.git";

const lines = (n: number, change: Record<number, string>) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `row ${i + 1}`).join("\n");

export const moreLessons: Lesson[] = [
  {
    kind: "lesson",
    id: "terminal",
    title: "Folders and pipes",
    summary: "Move around the terminal and filter what git prints.",
    intro: "Git is easier when the terminal around it holds no surprises. You need two ideas: where you are, and how to feed one command into another.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add menu", { "menu.txt": "rye\nbaguette" })
        .commit("Fix price of rye", { "src/prices.js": "rye = 4;" })
        .commit("Add opening hours", { "hours.txt": "7 to 18" })
        .commit("Fix closing time", { "hours.txt": "7 to 17" }),
    steps: [
      { title: "Go into a folder", body: "`ls` lists what is here, and names ending in `/` are folders. Run `cd src` to enter one. The text in front of the cursor shows where you are.", answer: cmds("cd src"), check: (r) => r.cwd === "src" },
      { title: "Notice that git follows you", body: "Add a line with `echo \"bun = 2;\" >> prices.js`, then run `git status`. Paths are written from where you stand, so you can copy them as they are.", answer: cmds('echo "bun = 2;" >> prices.js', "git status"), check: (r, c) => c.ran(/^git status/) && !getStatus(r).clean },
      { title: "Commit from here", body: "Run `git commit -am \"Add price of bun\"`. Commits always cover the whole project, whichever folder you are in.", answer: cmds('git commit -am "Add price of bun"'), check: (r) => subjects(r, "HEAD").length === 5 && settled(r) },
      { title: "Go back up", body: "`..` means the folder above. Run `cd ..`.", answer: cmds("cd .."), check: (r) => r.cwd === "" && !r.atHome },
      { title: "Filter with a pipe", body: "The `|` sign sends the output of one command into the next. Run `git log --oneline | grep Fix` to keep only lines that contain \"Fix\".", answer: cmds("git log --oneline | grep Fix"), check: (_, c) => c.ran(/^git log.*\| ?grep/) },
      { title: "Count with a pipe", body: "Run `git log --oneline | wc -l`. One commit per line, so the number of lines is the number of commits.", answer: cmds("git log --oneline | wc -l"), check: (_, c) => c.ran(/^git log.*\| ?wc/) },
    ],
    recap: "`cd` moves you, `..` is up, and `|` chains commands. Try `head`, `sort` and `uniq -c` after a pipe too.",
  },
  {
    kind: "lesson",
    id: "ignore",
    title: "Files git should not see",
    summary: "Write a .gitignore, and untrack what slipped in.",
    intro: "Logs, passwords and downloaded packages do not belong in a repository. A file called `.gitignore` lists what git should leave alone.",
    seed: (w) =>
      w.sh("git init").commit("Start app", { "app.js": "start();", "cache.tmp": "old" })
        .write({ ".env": "KEY=secret", "logs/today.log": "ok", "app.js": "start();\nrun();" }),
    steps: [
      { title: "Ignore two kinds of file", body: "Run `git status` and spot `.env` and `logs/`. Then put both in a `.gitignore`, one pattern per line. The editor works, or:\n\n`echo \".env\" > .gitignore`\n\n`echo \"logs/\" >> .gitignore`", answer: cmds('echo ".env" > .gitignore', 'echo "logs/" >> .gitignore'), check: (r) => isIgnored(r, ".env") && isIgnored(r, "logs/today.log") && !isIgnored(r, "app.js") },
      { title: "Ask why", body: "When you are unsure whether a rule works, ask. `git check-ignore .env` prints the name if it is ignored, and nothing if it is not.", answer: cmds("git check-ignore .env"), check: (_, c) => c.ran(/^git check-ignore/) },
      { title: "Untrack a file", body: "`cache.tmp` was committed long ago, and rules only apply to files git does not track yet. Run `git rm --cached cache.tmp`. The file stays on your disk.", answer: cmds("git rm --cached cache.tmp"), check: (r) => !("cache.tmp" in r.index) && r.work["cache.tmp"] !== undefined },
      { title: "Ignore it and commit", body: "Add `*.tmp` to the rules so that it does not come back, then stage everything and commit.", answer: cmds('echo "*.tmp" >> .gitignore', "git add .", 'git commit -m "Ignore local files"'), check: (r) => isIgnored(r, "cache.tmp") && fileAt(r, "HEAD", "cache.tmp") === undefined && fileAt(r, "HEAD", ".env") === undefined && fileAt(r, "HEAD", ".gitignore") !== undefined && settled(r) },
    ],
    recap: "Commit `.gitignore` itself, so that the whole team shares the rules. A password that was ever pushed must be changed: ignoring it later does not remove it from history.",
  },
  {
    kind: "lesson",
    id: "patch-staging",
    title: "Stage part of a file",
    summary: "Answer yes or no to each change with git add -p.",
    intro: "You fixed a bug and also tried an idea, in the same file. `git add -p` walks through the changes and asks about each one, so they can become separate commits.",
    seed: (w) => w.sh("git init").commit("Add table", { "table.txt": lines(20, {}) }).write({ "table.txt": lines(20, { 3: "row 3, fixed", 17: "row 17, wild idea" }) }),
    steps: [
      { title: "See both changes", body: "Run `git diff`. There are two hunks, and each starts with a line of `@@`.", answer: cmds("git diff"), check: (_, c) => c.ran(/^git diff/) },
      { title: "Start choosing", body: "Run `git add -p`. Git shows the first hunk and waits for an answer.", answer: cmds("git add -p"), check: (r) => !!r.prompt },
      { title: "Take the fix, leave the idea", body: "Type `y` and press Enter to stage the fix. Type `n` for the idea.\n\nOther answers: `s` splits a hunk, `q` stops, `?` explains them all.", answer: cmds("y", "n"), check: (r) => !r.prompt && !!r.index["table.txt"]?.includes("fixed") && !r.index["table.txt"].includes("wild") },
      { title: "Check before you commit", body: "Run `git diff --staged`. Only the fix should be there.", answer: cmds("git diff --staged"), check: (_, c) => c.ran(/^git diff .*(--staged|--cached)/) },
      { title: "Commit the fix", body: "Run `git commit -m \"Fix row 3\"`. No `-a` this time, because that would stage everything again.", answer: cmds('git commit -m "Fix row 3"'), check: (r) => !!fileAt(r, "HEAD", "table.txt")?.includes("fixed") && !fileAt(r, "HEAD", "table.txt")!.includes("wild") && !!r.work["table.txt"]?.includes("wild") },
    ],
    recap: "`git add -p` also makes you read your own changes, which catches stray debug lines.",
  },
  {
    kind: "lesson",
    id: "interactive-rebase",
    title: "Tidy commits before sharing",
    summary: "Squash, reword and reorder with git rebase -i.",
    intro: "Real work is messy: a commit, a typo fix, another typo fix. `git rebase -i` opens a plan of your recent commits in a text editor. You change the plan, and git replays the commits accordingly.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add shop", { "shop.js": "open();" })
        .commit("Add basket", { "basket.js": "add(;" })
        .commit("oops", { "basket.js": "add();" })
        .commit("ad checkout", { "checkout.js": "pay();" })
        .commit("Debug output", { "debug.js": "log();" }),
    steps: [
      { title: "Look at the mess", body: "Run `git log --oneline`. Four commits on top of \"Add shop\" need tidying.", answer: cmds("git log --oneline"), check: (_, c) => c.ran(/^git log/) },
      {
        title: "Fold the fix into its commit",
        body: "Run `git rebase -i HEAD~4`. The editor opens with one line per commit, oldest first.\n\nOn the \"oops\" line, change `pick` to `fixup`. That melts it into the commit above and drops its message. Then save and close.",
        answer: [...cmds("git rebase -i HEAD~4"), edit("Change `pick` to `fixup` on the \"oops\" line, then save and close.", ["pick (\\S+ # oops)", "fixup $1"])],
        check: (r) => !r.op && !r.editor && !subjects(r, "HEAD").includes("oops") && subjects(r, "HEAD").includes("Add basket") && fileAt(r, "HEAD", "basket.js") === "add();\n",
      },
      {
        title: "Correct a message and drop a commit",
        body: "Run `git rebase -i HEAD~2`. Change `pick` to `reword` for \"ad checkout\", and to `drop` for \"Debug output\". Save and close.\n\nA second editor opens for the message. Make it \"Add checkout\".",
        answer: [
          ...cmds("git rebase -i HEAD~2"),
          edit("Use `reword` for \"ad checkout\" and `drop` for \"Debug output\", then save and close.", ["pick (\\S+ # ad)", "reword $1"], ["pick (\\S+ # Debug)", "drop $1"]),
          edit("Change the first line to `Add checkout`, then save and close.", ["^ad checkout", "Add checkout"]),
        ],
        check: (r) => !r.op && !r.editor && subjects(r, "HEAD").join() === "Add checkout,Add basket,Add shop",
      },
    ],
    recap: "`pick`, `reword`, `fixup`, `squash`, `edit`, `drop`, or move the lines around. If it goes wrong midway, `git rebase --abort`. Like every rebase, do this before you push.",
  },
  {
    kind: "lesson",
    id: "worktree",
    title: "Two branches at once",
    summary: "Give a branch its own folder with git worktree.",
    intro: "You are deep in unfinished work when something urgent comes in. You could stash. Or you could open a second folder with another branch checked out, and leave this one exactly as it is.",
    seed: (w) =>
      w.sh("git init").commit("Launch site", { "index.html": "<h1>Bakery</h1>", "hours.html": "Open 7 to 81" })
        .sh("git switch -c redesign").write({ "index.html": "<h1>Bakery</h1>\n<!-- half finished -->" }),
    steps: [
      { title: "Open a second folder", body: "Run `git worktree add ../hotfix main`. This makes a folder next to this one with `main` checked out. Both folders share one repository.", answer: cmds("git worktree add ../hotfix main"), check: (r) => !!r.others.hotfix },
      { title: "Go there", body: "Run `cd ../hotfix`. Your half finished page is not here, and `git status` is clean.", answer: cmds("cd ../hotfix"), check: (r) => r.dir === "hotfix" },
      { title: "Fix the hours", body: "The bakery does not close at 81. Correct `hours.html` to say `Open 7 to 18` and commit it.", answer: cmds('echo "Open 7 to 18" > hours.html', 'git commit -am "Fix opening hours"'), check: (r) => !!fileAt(r, "main", "hours.html")?.includes("18") },
      { title: "Return to your work", body: "Run `cd ../project`. Your unfinished page is still here, untouched. The graph already shows the fix on `main`, because there is only one repository.", answer: cmds("cd ../project"), check: (r) => r.dir === "project" && !!r.work["index.html"]?.includes("half finished") },
      { title: "List the worktrees", body: "Run `git worktree list`. A branch can only be checked out in one of them at a time, so git refuses `git switch main` here for now.", answer: cmds("git worktree list"), check: (_, c) => c.ran(/^git worktree list/) },
      { title: "Clean up", body: "Run `git worktree remove ../hotfix`. The folder goes, and the commit stays.", answer: cmds("git worktree remove ../hotfix"), check: (r) => !r.others.hotfix && r.dir === "project" },
    ],
    recap: "`git worktree add ../folder branch` to start, `git worktree remove ../folder` to finish. Add `-b new-branch` to create the branch at the same time.",
  },
  {
    kind: "lesson",
    id: "tags",
    title: "Tags and releases",
    summary: "Name a version, describe a build, publish a tag.",
    intro: "A branch moves with every commit. A tag stays put, which makes it right for version numbers.",
    seed: (w) =>
      w.server(SHOP).sh("git init", `git remote add origin ${SHOP}`)
        .commit("Add shop", { "shop.js": "open();" }).commit("Add payments", { "pay.js": "pay();" }).commit("Start gift cards", { "gift.js": "todo();" })
        .sh("git push -u origin main"),
    steps: [
      { title: "Tag a release", body: "Version 1.0 is the commit \"Add payments\", one before the latest. Run:\n\n`git tag -a v1.0 -m \"First release\" HEAD~1`\n\nWith `-a` the tag records who made it, when, and a message.", answer: cmds('git tag -a v1.0 -m "First release" HEAD~1'), check: (r) => subjects(r, "v1.0")[0] === "Add payments" && r.tagNotes["v1.0"] !== undefined },
      { title: "Describe where you are", body: "Run `git describe`. It answers with the nearest tag, how many commits have come since, and the current hash. Build tools use this as a version number.", answer: cmds("git describe"), check: (_, c) => c.ran(/^git describe/) },
      { title: "Publish the tag", body: "`git push` does not send tags by itself. Run `git push origin v1.0`.", answer: cmds("git push origin v1.0"), check: (r) => !!r.hosted[SHOP].tags["v1.0"] },
      { title: "Look at the release", body: "Run `git switch --detach v1.0` to see the files as they were. `HEAD` now points at a commit instead of a branch.", answer: cmds("git switch --detach v1.0"), check: (r) => r.head.kind === "detached" && r.head.id === r.tags["v1.0"] },
      { title: "Come back", body: "Run `git switch main`.", answer: cmds("git switch main"), check: (r) => on(r, "main") },
    ],
    recap: "Tag, push the tag, never move it. If a release was wrong, tag a new one.",
  },
  {
    kind: "lesson",
    id: "search",
    title: "Search code and history",
    summary: "Find where a line is, who wrote it, and when it went away.",
    intro: "A repository remembers every version of every file. These commands ask it questions.",
    seed: (w) =>
      w.sh("git init")
        .commit("Add prices", { "src/prices.js": "rye = 4;\nTAX = 0.07;" })
        .commit("Add receipts", { "src/receipt.js": "print(total * TAX);" })
        .commit("Remove discount rules", { "src/prices.js": "rye = 4;\nTAX = 0.19;" })
        .commit("Add footer", { "footer.html": "Since 1962" }),
    steps: [
      { title: "Search the files", body: "Run `git grep -n TAX`. It searches tracked files only, so it skips packages and build output. `-n` adds line numbers.", answer: cmds("git grep -n TAX"), check: (_, c) => c.ran(/^git grep .*TAX/) },
      { title: "Search the past", body: "The tax used to be `0.07`. When did that change? Run `git log --oneline -S \"0.07\"`. It lists commits that added or removed that text.", answer: cmds('git log --oneline -S "0.07"'), check: (_, c) => c.ran(/^git log .*-S ?"?'?0\.07/) },
      { title: "Read the suspect", body: "\"Remove discount rules\" says nothing about tax, yet it is in the list. Run `git show HEAD~1` to see what it really did.", answer: cmds("git show HEAD~1"), check: (_, c) => c.ran(/^git show/) },
      { title: "Ask about one line", body: "Run `git blame src/prices.js`. Each line shows the commit that last changed it.", answer: cmds("git blame src/prices.js"), check: (_, c) => c.ran(/^git blame/) },
      { title: "Read an old version", body: "Run `git show HEAD~2:src/prices.js` to print the file as it was, without checking anything out.", answer: cmds("git show HEAD~2:src/prices.js"), check: (_, c) => c.ran(/^git show \S+:src\/prices\.js/) },
    ],
    recap: "`git grep` for now, `git log -S` for the past, `git blame` for a line, `git show commit:file` for an old copy.",
  },
  {
    kind: "lesson",
    id: "bisect",
    title: "Hunt a bug by halves",
    summary: "Let git bisect find the commit that broke things.",
    intro: "It worked last week and it is broken today, with many commits in between. `git bisect` checks out the middle one and asks. Every answer halves what is left.",
    seed: (w) => {
      w.sh("git init").commit("Launch", { "till.js": "total = sum(items);", "test.sh": "grep -q 'sum(items);' till.js" }).sh("git tag v1");
      ["Add icons", "Change colors", "Speed up the till", "Update readme", "Add map", "Translate menu"].forEach((m, i) =>
        w.commit(m, { [`part${i}.txt`]: m, ...(i === 2 ? { "till.js": "total = sum(items) - 1;" } : {}) }));
    },
    steps: [
      { title: "Say what you know", body: "The till is off by one now, and was right at `v1`. Run `git bisect start`, then `git bisect bad`, then `git bisect good v1`.", answer: cmds("git bisect start", "git bisect bad", "git bisect good v1"), check: (r) => !!r.bisect?.bad && r.bisect.good.length > 0 },
      { title: "Test one by hand", body: "Git has checked out a commit in the middle. Run `cat till.js`. If you see `- 1` the bug is here already, so answer `git bisect bad`. If not, `git bisect good`.", answer: cmds("cat till.js", "git bisect bad"), check: (_, c) => c.ran(/^git bisect (good|bad)/) },
      { title: "Let a script answer", body: "`test.sh` succeeds only when the till is right. Run `git bisect run sh test.sh` and git does the rest.", answer: cmds("git bisect run sh test.sh"), check: (_, c) => c.ran(/^git bisect run/) },
      { title: "Finish", body: "\"Speed up the till\" is the culprit. Run `git bisect reset` to go back to where you started.", answer: cmds("git bisect reset"), check: (r) => !r.bisect && on(r, "main") },
    ],
    recap: "Ten answers are enough to search a thousand commits. Small commits make the final answer more useful.",
  },
  {
    kind: "lesson",
    id: "submodules",
    title: "A repository inside another",
    summary: "Pin another project to an exact commit with submodules.",
    intro: "Your site uses a font library that lives in its own repository. A submodule puts it in a folder and records exactly which commit you use.",
    seed: (w) =>
      w.server(FONTS).teammate(FONTS, "Noor", "Add regular weight", { "regular.css": "400" })
        .sh("git init").commit("Launch site", { "index.html": "<h1>Bakery</h1>" }),
    steps: [
      { title: "Add it", body: `Run \`git submodule add ${FONTS} fonts\`. Two things get staged: the folder, and a \`.gitmodules\` file that remembers the address.`, answer: cmds(`git submodule add ${FONTS} fonts`), check: (r) => isLink(r.index.fonts) },
      { title: "Commit the link", body: "Run `git commit -m \"Use shared fonts\"`. Your repository does not store the fonts, only the hash of the commit to use.", answer: cmds('git commit -m "Use shared fonts"'), check: (r) => isLink(fileAt(r, "HEAD", "fonts")), },
      { title: "See the pin", body: "Run `git submodule status`. The long hash is what everyone who clones your site will get.", answer: cmds("git submodule status"), check: (_, c) => c.ran(/^git submodule status/) },
      { title: "Move to the new version", before: (w) => w.teammate(FONTS, "Noor", "Add bold weight", { "bold.css": "800" }), body: "Noor has just added a bold font. Run `git submodule update --remote` to fetch the newest version into the folder, then `git status`.", answer: cmds("git submodule update --remote", "git status"), check: (r, c) => c.ran(/^git status/) && r.work.fonts !== r.index.fonts },
      { title: "Commit the new pin", body: "The folder shows \"new commits\". Nobody else gets them until you commit the new hash: `git commit -am \"Update fonts\"`.", answer: cmds('git commit -am "Update fonts"'), check: (r) => { const f = fileAt(r, "HEAD", "fonts"); return isLink(f) && linkId(f) === r.hosted[FONTS].branches.main; } },
    ],
    recap: "After cloning a project with submodules, run `git submodule update --init`, or clone with `--recurse-submodules`. An empty folder means you forgot.",
  },
  {
    kind: "lesson",
    id: "hooks",
    title: "Checks that run by themselves",
    summary: "Stop bad commits with a pre-commit hook.",
    intro: "A hook is a small script that git runs at a certain moment. If a `pre-commit` hook fails, the commit does not happen.",
    seed: (w) => w.sh("git init").commit("Add till", { "till.js": "open();" }).write({ "till.js": "open();\nlog('DEBUG here');" }),
    steps: [
      { title: "Write the hook", body: "Hooks live in `.git/hooks`. This one fails when a staged change contains DEBUG. `! grep -q` means \"succeed if it is not found\":\n\n`echo '! git diff --cached | grep -q DEBUG' > .git/hooks/pre-commit`", answer: cmds("echo '! git diff --cached | grep -q DEBUG' > .git/hooks/pre-commit"), check: (r) => !!r.hooks["pre-commit"]?.text.trim() },
      { title: "Allow it to run", body: "Git skips scripts that are not marked as executable. Run `chmod +x .git/hooks/pre-commit`.", answer: cmds("chmod +x .git/hooks/pre-commit"), check: (r) => !!r.hooks["pre-commit"]?.exec },
      { title: "Watch it refuse", body: "Run `git commit -am \"Open the till\"`. Nothing is committed: the hook said no.", answer: cmds('git commit -am "Open the till"'), check: (r, c) => c.tried(/^git commit/) && subjects(r, "HEAD").length === 1 },
      { title: "Fix it and commit", body: "Remove the debug line from `till.js`, for example with `sed -i '/DEBUG/d' till.js`, and add something useful such as `echo \"count();\" >> till.js`. Then commit again.", answer: cmds("sed -i '/DEBUG/d' till.js", 'echo "count();" >> till.js', 'git commit -am "Open the till"'), check: (r) => subjects(r, "HEAD").length === 2 && !fileAt(r, "HEAD", "till.js")!.includes("DEBUG") },
    ],
    recap: "Other hooks: `commit-msg` checks the message and `pre-push` runs before a push. Hooks are not copied by `git clone`, and `--no-verify` skips them, so important checks belong on the server too.",
  },
  {
    kind: "lesson",
    id: "patches",
    title: "Send a commit as a file",
    summary: "Make patches, apply them, and tell apply from am.",
    intro: "Before pull requests there were patches: a commit written as a text file. They still help when two repositories cannot reach each other.",
    seed: (w) =>
      w.sh("git init").commit("Add menu", { "menu.txt": "rye\nbaguette" }).sh("git switch -c specials").commit("Add croissant", { "menu.txt": "rye\nbaguette\ncroissant" }).commit("Add brioche", { "menu.txt": "rye\nbaguette\ncroissant\nbrioche" }),
    steps: [
      { title: "Write the patches", body: "Run `git format-patch main`. You get one file for each commit that `main` does not have.", answer: cmds("git format-patch main"), check: (r) => Object.keys(r.work).filter((p) => p.endsWith(".patch")).length === 2 },
      { title: "Read one", body: "Run `cat 0001-Add-croissant.patch`. Author, message, and an ordinary diff.", answer: cmds("cat 0001-Add-croissant.patch"), check: (_, c) => c.ran(/^(cat|less|head) .*\.patch/) },
      { title: "Try it on main", body: "Run `git switch main`, then `git apply --check 0001-Add-croissant.patch`. Silence means that it would fit.", answer: cmds("git switch main", "git apply --check 0001-Add-croissant.patch"), check: (r, c) => on(r, "main") && c.ran(/^git apply --check/) },
      { title: "Turn them into commits", body: "`git apply` only changes files. `git am` also makes the commit, with its author and message. Run `git am *.patch`.", answer: cmds("git am *.patch"), check: (r) => subjects(r, "main").join() === "Add brioche,Add croissant,Add menu" },
    ],
    recap: "`git diff > fix.patch` and `git apply` for loose changes, `git format-patch` and `git am` for whole commits.",
  },
  {
    kind: "lesson",
    id: "shortcuts",
    title: "Make git yours",
    summary: "Aliases, notes, and conflicts that solve themselves.",
    intro: "Git reads its settings with `git config`. Three of them pay off quickly.",
    seed: (w) =>
      w.sh("git init").commit("Add sign", { "sign.txt": "Open" }).sh("git switch -c summer").commit("Summer sign", { "sign.txt": "Open late" }).sh("git switch main").commit("Polite sign", { "sign.txt": "Please come in" }),
    steps: [
      { title: "Create an alias", body: "Run `git config --global alias.lg \"log --oneline --graph --all\"`. From now on `git lg` is a command.", answer: cmds('git config --global alias.lg "log --oneline --graph --all"', "git lg"), check: (r, c) => !!r.config["alias.lg"] && c.ran(/^git lg/) },
      { title: "Remember conflict solutions", body: "Run `git config rerere.enabled true`. It stands for \"reuse recorded resolution\".", answer: cmds("git config rerere.enabled true"), check: (r) => r.config["rerere.enabled"] === "true" },
      { title: "Solve a conflict once", body: "Run `git merge summer` and it conflicts. Make `sign.txt` say `Please come in, open late`, then stage and commit it.", answer: [...cmds("git merge summer"), save("sign.txt", "Please come in, open late"), ...cmds("git add sign.txt", 'git commit -m "Merge summer"')], check: (r) => has(r, "main", r.branches.summer) && !r.op },
      { title: "Undo it and merge again", body: "Run `git reset --hard HEAD~1`, then `git merge summer` once more. Git reports the conflict, and has already filled in your answer.", answer: cmds("git reset --hard HEAD~1", "git merge summer"), check: (r) => r.op?.type === "merge" && r.work["sign.txt"] === "Please come in, open late\n" },
      { title: "Finish", body: "Check it with `cat sign.txt`, then stage and commit.", answer: cmds("cat sign.txt", "git add sign.txt", 'git commit -m "Merge summer again"'), check: (r) => settled(r) && has(r, "main", r.branches.summer) },
    ],
    recap: "`git config --list` shows what is set. `git notes add -m \"...\"` is worth knowing too: it attaches a remark to a commit without changing its hash.",
  },
  {
    kind: "lesson",
    id: "sparse",
    title: "Work in a huge repository",
    summary: "Keep only the folders you need on disk.",
    intro: "Some companies keep everything in one repository. With a sparse checkout, git still knows about all files but only writes your part to disk.",
    seed: (w) => w.sh("git init").commit("Import everything", { "readme.md": "# Everything", "web/index.html": "<h1>Hi</h1>", "phone/app.kt": "run()", "server/main.go": "serve()", "docs/rules.md": "Be kind" }),
    steps: [
      { title: "Keep one folder", body: "Run `git sparse-checkout set web`, then `ls`. The other folders left your disk, but not the repository.", answer: cmds("git sparse-checkout set web", "ls"), check: (r, c) => c.ran(/^ls/) && !!r.sparse?.includes("web") && r.work["server/main.go"] === undefined },
      { title: "Work as usual", body: "Change `web/index.html` and commit. Git does not think that you deleted the rest.", answer: cmds('echo "<h1>Hello</h1>" > web/index.html', 'git commit -am "Say hello"'), check: (r) => subjects(r, "HEAD").length === 2 && fileAt(r, "HEAD", "server/main.go") !== undefined },
      { title: "Add a folder", body: "You need the server too. Run `git sparse-checkout add server`.", answer: cmds("git sparse-checkout add server"), check: (r) => r.work["server/main.go"] !== undefined && r.work["phone/app.kt"] === undefined },
      { title: "Get everything back", body: "Run `git sparse-checkout disable`.", answer: cmds("git sparse-checkout disable"), check: (r) => r.sparse === null && r.work["phone/app.kt"] !== undefined },
    ],
    recap: "For a big download, real git also has `git clone --depth 1` for recent history only, and `git clone --filter=blob:none`, which fetches file contents when you need them.",
  },
  {
    kind: "lesson",
    id: "internals",
    title: "What a commit is made of",
    summary: "Open the .git folder and build a commit by hand.",
    intro: "Underneath, git is a store of objects named by their hash. There are three main kinds: a blob is a file's content, a tree is a folder, and a commit points at a tree.",
    seed: (w) => w.sh("git init").write({ "note.txt": "hello" }),
    steps: [
      { title: "Hash some content", body: "Run `git hash-object note.txt`. The name depends only on the content. On any computer in the world, a file that says `hello` gets this same hash.", answer: cmds("git hash-object note.txt"), check: (_, c) => c.ran(/^git hash-object/) },
      { title: "Stage it and look", body: "Run `git add note.txt`, then `git ls-files -s`. The staging area is a list of names and hashes.", answer: cmds("git add note.txt", "git ls-files -s"), check: (_, c) => c.ran(/^git ls-files.* (-s|--stage)/) },
      { title: "Write a tree", body: "Run `TREE=$(git write-tree)`. That stores the staging area as a tree and keeps its hash in a variable. Then `git cat-file -p $TREE` shows what is inside.", answer: cmds("TREE=$(git write-tree)", "git cat-file -p $TREE"), check: (r, c) => Object.keys(r.trees).length > 0 && c.ran(/^git cat-file/) },
      { title: "Write a commit", body: "Run `COMMIT=$(git commit-tree $TREE -m \"By hand\")`. The commit exists now, but nothing points at it, so `git log` cannot find it.", answer: cmds('COMMIT=$(git commit-tree $TREE -m "By hand")'), check: (r) => Object.values(r.commits).some((c) => "note.txt" in c.tree) },
      { title: "Point a branch at it", body: "A branch is a file that holds one hash. Run `git update-ref refs/heads/main $COMMIT`, then `cat .git/refs/heads/main`.", answer: cmds("git update-ref refs/heads/main $COMMIT", "cat .git/refs/heads/main"), check: (r, c) => !!r.branches.main && c.ran(/^cat \.git\/refs/) },
      { title: "Read HEAD", body: "Run `cat .git/HEAD`. It names the branch you are on. That is all there is: `HEAD` points to a branch, the branch to a commit, the commit to a tree, the tree to blobs.", answer: cmds("cat .git/HEAD"), check: (_, c) => c.ran(/^cat \.git\/HEAD/) },
    ],
    recap: "`git add` and `git commit` do exactly these steps for you. Commits never change, only the pointers move, and that is why lost work can usually be found.",
  },
];

