import { matches } from "./cheats";

export interface GuideStep {
  text: string;
  /** May hold blanks such as {branch}. */
  cmd?: string;
}

/** One situation and what to do about it. */
export interface Guide {
  id: string;
  title: string;
  /** How to recognise the situation. */
  when: string;
  steps: GuideStep[];
  /** How to tell that it worked. */
  worked?: string;
  careful?: string;
  /** Variations: "If this is different, do that". */
  cases?: GuideStep[];
  /** Extra words people search for. */
  also?: string;
  /** Where to practise it on this site. */
  practise?: string;
}

const s = (text: string, cmd?: string): GuideStep => ({ text, cmd });

export const GUIDES: { title: string; items: Guide[] }[] = [
  {
    title: "Set up and start",
    items: [
      {
        id: "first-time", title: "Set up git on a new computer", when: "You have just installed git, or commits show the wrong name.",
        steps: [
          s("Tell git your name. It appears on every commit.", "git config --global user.name {name}"),
          s("Tell git your email. Use the one from your GitHub or GitLab account, so commits are linked to you.", "git config --global user.email {email}"),
          s("Call the first branch of new repositories main.", "git config --global init.defaultBranch main"),
          s("Check the result.", "git config --list"),
        ],
        worked: "`git config --list` shows your name and email.",
        cases: [s("If one project needs a different email, run this inside it, without `--global`.", "git config user.email {email}")], also: "configure identity author install",
      },
      {
        id: "new-project", title: "Put an existing folder on GitHub", when: "You have a project on your computer, and an empty repository on a server.",
        steps: [
          s("Open a terminal in the project folder and create the repository.", "git init"),
          s("List files that must stay out, such as passwords and downloaded packages, in a file called `.gitignore`. Do this before the first commit."),
          s("Stage everything and check the list before you go on.", "git add ."), s("Look for files that should not be there.", "git status"),
          s("Commit.", "git commit -m {message}"),
          s("Connect the server.", "git remote add {remote} {url}"),
          s("Upload. `-u` links the branches, so that plain `git push` works from now on.", "git push -u {remote} {base}"),
        ],
        worked: "`git status` says that your branch is up to date with the remote one.",
        cases: [
          s("If the server already has a commit, such as a readme, the push is rejected. Bring it in first.", "git pull --rebase {remote} {base}"),
          s("If you typed the address wrong, change it.", "git remote set-url {remote} {url}"),
        ],
        also: "create upload github gitlab first push", practise: "/problems/wrong-address",
      },
      {
        id: "join-project", title: "Join a project that already exists", when: "Someone gave you a repository address.",
        steps: [s("Download it, with its full history.", "git clone {url}"), s("Go into the new folder with `cd`, then look at the recent history.", "git log --oneline -10"), s("Start a branch for your work.", "git switch -c {branch}")],
        cases: [
          s("If some folders are empty, the project uses submodules. Fill them.", "git submodule update --init"),
          s("If the repository is huge, download only the newest commit.", "git clone --depth 1 {url}"), s("If you need the older commits after all, fetch the rest.", "git fetch --unshallow"),
          s("Or download all commits, and file contents only when they are needed.", "git clone --filter=blob:none {url}"),
        ],
        also: "clone download copy team", practise: "/lessons/remotes",
      },
      {
        id: "ignore", title: "Keep files out of git", when: "`git status` keeps listing logs, build output, `.env` or `node_modules`.",
        steps: [
          s("Write one pattern per line into `.gitignore` at the top of the project. `*.log` matches by name, `build/` matches a folder, `!keep.log` makes an exception."),
          s("Check that a file is covered. The name is printed if it is ignored.", "git check-ignore -v {file}"),
          s("Commit the rules, so that everyone has them.", "git add .gitignore"),
        ],
        cases: [
          s("If the file is already tracked, the rule has no effect until you untrack it. This keeps your copy on disk.", "git rm --cached {file}"),
          s("If it is a whole folder, add `-r`.", "git rm -r --cached {file}"),
          s("If only you need the rule, write it into `.git/info/exclude` instead. That file is never shared."),
        ],
        careful: "Everyone who pulls the commit from `git rm --cached` loses their copy of the file.", also: "gitignore untrack env node_modules secret", practise: "/lessons/ignore",
      },
    ],
  },
  {
    title: "Save your work",
    items: [
      {
        id: "daily", title: "The everyday loop", when: "You changed something and want to save and share it.",
        steps: [
          s("See what changed.", "git status"), s("Read your own changes before you commit them.", "git diff"),
          s("Stage what belongs together.", "git add {file}"), s("Commit it. Say what the commit does.", "git commit -m {message}"),
          s("Take in what others did.", "git pull --rebase"), s("Upload.", "git push"),
        ],
        worked: "`git status` says \"nothing to commit\" and \"up to date\".", also: "basic workflow routine add commit push", practise: "/lessons/first-commit",
      },
      {
        id: "part-of-file", title: "Commit only part of a file", when: "One file holds two unrelated changes.",
        steps: [
          s("Walk through the changes one at a time.", "git add -p {file}"),
          s("Answer `y` to stage a piece, `n` to leave it, `s` to split it into smaller ones, `q` to stop."),
          s("Check what is staged.", "git diff --staged"), s("Commit without `-a`, which would stage the rest as well.", "git commit -m {message}"),
        ],
        worked: "`git diff` still shows the piece you left out.",
        cases: [s("If you staged a piece by mistake, unstage the file and start again. Your edits stay.", "git restore --staged {file}")],
        also: "hunk patch split partial interactive", practise: "/problems/two-in-one",
      },
      {
        id: "good-message", title: "Write a longer commit message", when: "The reason for a change needs more than one line.",
        steps: [
          s("Commit without `-m`. Your editor opens.", "git commit"),
          s("First line: what the commit does, in about 50 characters. Leave a blank line, then explain why."),
          s("Save and close the editor. Lines that start with `#` are left out."),
        ],
        cases: [
          s("If you change your mind, close the editor with an empty message. Nothing is committed."),
          s("If the wrong editor opens, choose another. `nano` is the simplest.", 'git config --global core.editor "nano"'),
          s("If you are stuck in Vim, press Esc, type `:wq` and press Enter to save, or `:q!` to leave without saving."),
        ], also: "editor vim nano body description",
      },
      {
        id: "set-aside", title: "Put unfinished work aside", when: "You need a clean folder for a moment, but you are not ready to commit.",
        steps: [
          s("Shelve your changes, with a note to yourself. `-u` includes new files.", "git stash push -u -m {message}"), s("Do the other thing."),
          s("Take your work back.", "git stash pop"),
        ],
        cases: [
          s("If you have several, list them.", "git stash list"), s("Look inside one before you take it.", "git stash show -p stash@{0}"),
          s("If `pop` conflicts, fix the files and stage them. The stash is kept until you drop it.", "git stash drop"),
          s("If your branch has moved on too far, turn the stash into its own branch.", "git stash branch {branch}"),
          s("If you only want to shelve one file, name it.", "git stash push {file}"),
        ],
        careful: "Stashes are easy to forget and exist only on your computer. For more than an hour or two, a commit on a branch or a worktree is safer.",
        also: "shelve wip temporary dirty", practise: "/lessons/stash",
      },
    ],
  },
  {
    title: "Fix a mistake",
    items: [
      {
        id: "unstage", title: "I staged the wrong file", when: "`git status` lists it under \"Changes to be committed\".",
        steps: [s("Unstage it. Your edits stay in the file.", "git restore --staged {file}")],
        cases: [s("To unstage everything, leave out the name.", "git reset")], also: "undo git add remove", practise: "/problems/staged-secret",
      },
      {
        id: "discard", title: "Throw away my edits", when: "You tried something and want the last committed version back.",
        steps: [s("Look at what you are about to lose.", "git diff {file}"), s("Restore the file.", "git restore {file}")],
        careful: "Edits that were never committed or stashed cannot be recovered.",
        cases: [
          s("If the edits are staged too, restore both places.", "git restore --staged --worktree {file}"),
          s("To discard every change to tracked files.", "git reset --hard"),
          s("To delete files that git does not track, look first.", "git clean -nd"), s("Then delete them.", "git clean -fd"),
          s("If you are not sure, stash them instead. You can still get them back.", "git stash -u"),
        ], also: "revert reset undo changes clean", practise: "/lessons/undo-edits",
      },
      {
        id: "amend-message", title: "The last commit message is wrong", when: "You have not pushed the commit yet.",
        steps: [s("Replace the message.", "git commit --amend -m {message}")], worked: "`git log -1` shows the new text, and a new hash.",
        cases: [
          s("If it is an older commit, open the list, change `pick` to `reword` on its line, then save.", "git rebase -i HEAD~{count}"),
          s("If you already pushed, and nobody else uses the branch, amend and then replace it on the server.", "git push --force-with-lease"),
        ], also: "typo rename edit commit", practise: "/problems/typo-in-message",
      },
      {
        id: "amend-file", title: "I forgot a file in the last commit", when: "The commit is not pushed yet, or nobody else uses the branch.",
        steps: [s("Stage the missing file.", "git add {file}"), s("Add it to the commit and keep the message.", "git commit --amend --no-edit")],
        cases: [
          s("If it belongs in an older commit, make a fixup commit that names it.", "git commit --fixup {commit}"),
          s("Then let git fold it into place. `HEAD~{count}` must reach back past that commit.", "git rebase -i --autosquash HEAD~{count}"),
        ], also: "missing add to previous commit fixup", practise: "/problems/forgotten-file",
      },
      {
        id: "undo-commit", title: "Undo the last commit", when: "You committed too early, or in the wrong place. It is not pushed.",
        steps: [s("Remove the commit, and keep its changes staged.", "git reset --soft HEAD~1")],
        cases: [
          s("To keep the changes but unstaged.", "git reset HEAD~1"), s("To throw the changes away as well.", "git reset --hard HEAD~1"),
          s("If it was already pushed, add a commit that undoes it instead.", "git revert HEAD"),
          s("If you regret this, go straight back.", "git reset --hard ORIG_HEAD"),
        ],
        careful: "`--hard` also deletes edits you had not committed yet.", also: "remove delete uncommit reset", practise: "/lessons/rewrite-local",
      },
      {
        id: "undo-pushed", title: "Undo a commit others already have", when: "It is pushed, and a teammate may have pulled it.",
        steps: [s("Find the commit.", "git log --oneline"), s("Make a new commit that does the opposite.", "git revert {commit}"), s("Share it.", "git push")],
        cases: [
          s("If it is a merge, say which side to keep. 1 is the branch you merged into.", "git revert -m 1 {commit}"),
          s("If several commits have to go, revert them from newest to oldest, in one commit.", "git revert -n HEAD~{count}..HEAD"),
          s("If you want the change back later, revert the revert."),
        ],
        careful: "Do not reset and force-push a shared branch. It deletes other people's work from the server.", also: "rollback production bad release", practise: "/problems/undo-merge",
      },
      {
        id: "wrong-branch", title: "I committed on the wrong branch", when: "The commit is on main, but it should be on a branch. It is not pushed.",
        steps: [
          s("Create the right branch here. It keeps the commit.", "git branch {branch}"), s("Move main back to where the server has it.", "git reset --hard {remote}/{base}"),
          s("Go to the new branch.", "git switch {branch}"),
        ],
        cases: [s("If the right branch already exists, switch to it and copy the commit over.", "git cherry-pick {commit}")],
        careful: "Commit or stash other edits first, because `reset --hard` deletes them.", also: "move commit main master", practise: "/problems/wrong-branch",
      },
      {
        id: "old-file", title: "Bring back an old version of one file", when: "A file was better before, but everything else should stay.",
        steps: [s("Find a commit where it was good.", "git log --oneline -- {file}"), s("Look at it.", "git show {commit}:{file}"), s("Take that version.", "git restore --source={commit} {file}"), s("Commit it.", "git commit -am {message}")],
        cases: [
          s("If the file was deleted, find the commit that deleted it. It is the first in the list.", "git log --oneline -- {file}"),
          s("Then take the version from just before it.", "git restore --source={commit}~1 {file}"),
        ], also: "restore deleted recover previous", practise: "/problems/one-old-file",
      },
      {
        id: "secret", title: "I committed a password", when: "A key, token or password is in the history.",
        steps: [
          s("If it was pushed, change the password first. Assume that someone has read it."),
          s("If it is only in the last commit, untrack the file and amend.", "git rm --cached {file}"), s("Replace the commit.", "git commit --amend --no-edit"),
          s("Add the file to `.gitignore`, so that it does not come back."),
        ],
        cases: [
          s("If it is a few commits back, open the list and mark the commit that added it with `edit`. Remove the file at the pause, amend, and continue.", "git rebase -i HEAD~{count}"),
          s("If it is spread over the whole history, use git-filter-repo, a separate tool you have to install. Run it in a fresh clone, because it rewrites every commit.", "git filter-repo --invert-paths --path {file}"),
          s("If the password sits inside a file you want to keep, write it in a file such as `secrets.txt`, one per line. Every copy becomes `***REMOVED***`.", "git filter-repo --replace-text secrets.txt"),
          s("The tool removes the remote on purpose. Add it again.", "git remote add {remote} {url}"), s("Then replace the history on the server.", "git push --force --all {remote}"),
        ],
        worked: "`git log --all -- <file>` prints nothing.",
        careful: "Deleting the file in a new commit is not enough, because the old commits still contain it. After rewriting, everyone has to clone again.",
        also: "secret key token leak remove history sensitive", practise: "/problems/secret-in-history",
      },
      {
        id: "wrong-author", title: "The commit has the wrong author", when: "Your work email or name is missing on a commit.",
        steps: [s("Correct your settings first.", "git config user.email {email}"), s("Rebuild the last commit with them.", "git commit --amend --reset-author --no-edit")],
        cases: [s("For several commits, do the same for each one.", "git rebase -i HEAD~{count} --exec 'git commit --amend --reset-author --no-edit'")], also: "email name identity change",
      },
    ],
  },
  {
    title: "Recover something lost",
    items: [
      {
        id: "lost-commits", title: "My commits are gone", when: "After a reset, a rebase or an amend, `git log` no longer shows your work.",
        steps: [s("Open the diary of everywhere HEAD has been, newest first.", "git reflog"), s("Find the line from before the accident, and look at it.", "git show {commit}"), s("Put a branch on it. This is always safe.", "git branch rescue {commit}")],
        worked: "`git log rescue` shows the lost commits.",
        cases: [
          s("To move your current branch back instead.", "git reset --hard {commit}"),
          s("If the reflog does not help, list commits that nothing points at.", "git fsck --lost-found"),
        ],
        careful: "Git deletes unreachable commits after some weeks. Work that was never committed is not in the reflog.", also: "recover deleted disappeared reset rebase", practise: "/problems/hard-reset",
      },
      {
        id: "lost-branch", title: "I deleted a branch", when: "You ran `git branch -D` and need it back.",
        steps: [s("Deleting printed the hash: \"was a1b2c3d\". If it has scrolled away, find it here.", "git reflog"), s("Create the branch again.", "git branch {branch} {commit}")],
        cases: [s("If it had been pushed, get it from the server.", "git switch {branch}")], also: "restore undelete", practise: "/problems/deleted-branch",
      },
      {
        id: "detached", title: "It says \"detached HEAD\"", when: "You checked out a commit or tag, and are on no branch.",
        steps: [s("If you only wanted to look, go back to your branch.", "git switch -"), s("If you made commits here, keep them by creating a branch before you leave.", "git switch -c {branch}")],
        cases: [s("If you left already, find the commits in the reflog, and put a branch on them.", "git branch {branch} HEAD@{1}")], careful: "Commits made here belong to no branch, so they are easy to lose.", also: "head detached no branch", practise: "/problems/detached-work",
      },
      {
        id: "bad-rebase", title: "The rebase or merge went wrong", when: "You are in the middle of it, or have just finished, and want to go back.",
        steps: [s("In the middle of a rebase, cancel it.", "git rebase --abort"), s("In the middle of a merge, cancel that.", "git merge --abort"), s("If it is finished, go back to where the branch was before.", "git reset --hard ORIG_HEAD")],
        cases: [s("If you have done other things since, look up the right line in the diary.", "git reflog")], also: "cancel undo abort broken", practise: "/problems/merge-panic",
      },
    ],
  },
  {
    title: "Branches and merging",
    items: [
      {
        id: "feature", title: "Build a feature on its own branch", when: "You start something new.",
        steps: [
          s("Begin with the newest main.", "git switch {base}"), s("Update it.", "git pull"), s("Create the branch.", "git switch -c {branch}"),
          s("Work and commit as usual, then upload the branch.", "git push -u {remote} {branch}"), s("Open a pull request on GitHub or GitLab."),
          s("After it is merged, clean up.", "git switch {base}"), s("Get the merged result.", "git pull"), s("Delete the branch.", "git branch -d {branch}"),
        ],
        cases: [
          s("If git says the branch is not fully merged, although the pull request was squashed, delete it by force.", "git branch -D {branch}"),
          s("To forget branches that were deleted on the server.", "git fetch --prune"),
        ], also: "pull request pr workflow github flow", practise: "/lessons/branches",
      },
      {
        id: "update-branch", title: "Bring my branch up to date with main", when: "main has moved on while you were working.",
        steps: [s("Get the news.", "git fetch {remote}"), s("Put your commits on top of it.", "git rebase {remote}/{base}"), s("If the branch was pushed before, replace it on the server.", "git push --force-with-lease")],
        cases: [
          s("If other people work on your branch, merge instead. It rewrites nothing.", "git merge {remote}/{base}"),
          s("If there are too many conflicts, cancel and merge instead.", "git rebase --abort"),
        ],
        careful: "A rebase gives your commits new hashes. Never rebase commits that others have built on.", also: "sync rebase merge outdated behind", practise: "/lessons/rebase",
      },
      {
        id: "conflict", title: "Solve a merge conflict", when: "Git says \"CONFLICT\" and \"fix conflicts and then commit the result\".",
        steps: [
          s("See which files are affected.", "git status"),
          s("Open each one. Between `<<<<<<<` and `=======` is your version, and from there to `>>>>>>>` is theirs. Write what it should say, and delete all three marker lines."),
          s("Check that no markers are left.", "git diff --check"), s("Mark the file as solved.", "git add {file}"),
          s("Finish a merge.", "git commit"), s("Or carry on with a rebase.", "git rebase --continue"),
        ],
        cases: [
          s("To take your side of the whole file.", "git checkout --ours {file}"), s("To take their side.", "git checkout --theirs {file}"),
          s("If all conflicts should go to the other branch, say so when you merge.", "git merge -X theirs {branch}"),
          s("If the same conflict keeps coming back, let git remember your solution.", "git config rerere.enabled true"),
          s("To give up and start over.", "git merge --abort"),
        ],
        careful: "During a rebase the sides are swapped: \"ours\" is the branch you are rebasing onto, and \"theirs\" is your own commit.", also: "resolve markers ours theirs HEAD", practise: "/lessons/conflicts",
      },
      {
        id: "merge-or-rebase", title: "Choose between merge, squash and rebase", when: "A branch is finished and has to get into main.",
        steps: [
          s("Merge keeps every commit, and records that there was a branch.", "git merge --no-ff {branch}"),
          s("Squash turns the branch into one commit. Good when the single steps do not matter.", "git merge --squash {branch}"),
          s("After a squash you have to commit yourself.", "git commit -m {message}"),
          s("Rebase and fast-forward keeps the commits and gives a straight line.", "git rebase {base} {branch}"),
        ],
        cases: [s("If you want the merge only when it can be a straight line.", "git merge --ff-only {branch}")], also: "strategy fast-forward compare difference",
      },
      {
        id: "one-commit", title: "Take one commit from another branch", when: "You need a fix from a branch that is not ready.",
        steps: [s("Find the commit.", "git log --oneline {branch}"), s("Copy it onto your current branch.", "git cherry-pick {commit}")],
        cases: [
          s("To note where it came from, in the message.", "git cherry-pick -x {commit}"), s("To take only the changes, without committing.", "git cherry-pick -n {commit}"),
          s("To see which commits you have not taken yet. They start with `+`.", "git cherry -v {base} {branch}"),
          s("If it conflicts, fix and stage the files, then continue.", "git cherry-pick --continue"),
        ], also: "copy backport hotfix cherry", practise: "/lessons/cherry-pick",
      },
      {
        id: "wrong-base", title: "My branch starts from the wrong branch", when: "It contains someone else's commits, because you did not start from main.",
        steps: [s("Move only your own commits. Replace `old-base` with the branch you started from.", "git rebase --onto {base} old-base {branch}"), s("Check the result.", "git log --oneline {base}..{branch}")],
        worked: "The list shows only your commits.", also: "onto parent transplant move", practise: "/problems/wrong-base",
      },
      {
        id: "rename-branch", title: "Rename a branch", when: "The name is wrong, here or on the server.",
        steps: [s("Rename the branch you are on.", "git branch -m {branch}"), s("Upload it under the new name.", "git push -u {remote} {branch}"), s("Delete the old name on the server.", "git push {remote} --delete old-name")],
        also: "change name", careful: "Open pull requests from the old name are closed. Tell people who use the branch.",
      },
      {
        id: "clean-branches", title: "Clean up old branches", when: "`git branch` is a long list.",
        steps: [s("See which are merged already.", "git branch --merged {base}"), s("Delete one.", "git branch -d {branch}"), s("Forget branches that no longer exist on the server.", "git fetch --prune"), s("Delete one on the server.", "git push {remote} --delete {branch}")],
        also: "delete stale prune remove",
      },
    ],
  },
  {
    title: "Work with a server",
    items: [
      {
        id: "rejected", title: "My push was rejected", when: "Git says \"rejected\", \"fetch first\" or \"non-fast-forward\".",
        steps: [s("Someone pushed before you. Get their commits, and put yours on top.", "git pull --rebase"), s("Solve conflicts if there are any, then push again.", "git push")],
        cases: [
          s("If it was rejected because you rebased or amended your own branch, replace the branch on the server.", "git push --force-with-lease"),
          s("If you always want to pull this way.", "git config --global pull.rebase true"),
        ],
        careful: "Never use plain `--force` to get past this message. It deletes your teammates' commits.", also: "non-fast-forward failed to push some refs", practise: "/problems/push-rejected",
      },
      {
        id: "diverged", title: "\"Your branch and origin have diverged\"", when: "Both sides have commits that the other one lacks.",
        steps: [s("See what is only on your side.", "git log --oneline {remote}/{base}..HEAD"), s("See what is only on the server.", "git log --oneline HEAD..{remote}/{base}"), s("Combine them.", "git pull --rebase")],
        cases: [
          s("If the server is right and yours can go.", "git reset --hard {remote}/{base}"), s("If yours is right, because you rebased it.", "git push --force-with-lease"),
        ],
        careful: "`reset --hard` deletes your local commits and edits. Put a branch on them first if you are unsure.", also: "ahead behind pull", practise: "/lessons/pull",
      },
      {
        id: "no-upstream", title: "\"The current branch has no upstream branch\"", when: "You push a new branch for the first time.",
        steps: [s("Push it once with `-u`. After that, `git push` is enough.", "git push -u {remote} {branch}")],
        cases: [s("To link a branch that already exists on the server.", "git branch --set-upstream-to={remote}/{branch}"), s("To never see this message again.", "git config --global push.autoSetupRemote true")], also: "set-upstream tracking",
      },
      {
        id: "their-branch", title: "Try out a teammate's branch", when: "You want to run or review their work.",
        steps: [s("Get the news.", "git fetch"), s("Switch to it. Git creates a local copy.", "git switch {branch}"), s("See what it changes, compared with main.", "git diff {base}...{branch}"), s("Go back.", "git switch -")],
        cases: [
          s("If you have unfinished work, open their branch in a second folder instead.", "git worktree add ../{folder} {branch}"),
          s("For a GitHub pull request, use its number. The playground has one with number 123.", "git fetch origin pull/123/head:pr-123"),
        ], also: "review checkout remote pull request",
      },
      {
        id: "fork", title: "Keep a fork up to date", when: "You copied someone's project on GitHub, and the original has moved on.",
        steps: [s("Connect the original once. By custom it is called upstream.", "git remote add upstream {url}"), s("Get its news.", "git fetch upstream"), s("Go to your main branch.", "git switch {base}"), s("Bring it in.", "git merge upstream/{base}"), s("Update your fork.", "git push origin {base}")],
        worked: "`git remote -v` lists both addresses.", also: "upstream open source contribute sync",
      },
      {
        id: "ssh", title: "\"Permission denied\" or asked for a password", when: "Push or clone fails before anything is sent.",
        steps: [
          s("Check which address you are using.", "git remote -v"),
          s("An address that starts with `https://` needs a token. GitHub does not accept your account password. Create a token in its settings, or run `gh auth login`."),
          s("An address that starts with `git@` needs an SSH key. Create one with `ssh-keygen -t ed25519`, and add the `.pub` file to your account."),
          s("Switch between the two by changing the address.", "git remote set-url {remote} {url}"),
        ], also: "authentication ssh https token credentials login 403",
      },
      {
        id: "release", title: "Publish a release", when: "A version is ready and needs a fixed name.",
        steps: [s("Tag the commit, with a message.", "git tag -a {tag} -m {message}"), s("Upload the tag. A plain push leaves it out.", "git push {remote} {tag}")],
        cases: [
          s("If the release is an older commit, name it.", "git tag -a {tag} -m {message} {commit}"), s("If you tagged the wrong commit and have not pushed, delete the tag.", "git tag -d {tag}"),
          s("If it is on the server already, delete it there too.", "git push {remote} --delete {tag}"), s("To see how far you are past the last release.", "git describe --tags"),
          s("To list what is new since a release.", "git log --oneline {tag}..HEAD"), s("To make a zip without the history.", "git archive --format=zip -o release.zip {tag}"),
        ], careful: "Do not move a tag that others have. Publish a new version instead.", also: "version tag semver zip changelog", practise: "/lessons/tags",
      },
    ],
  },
  {
    title: "Tidy up history",
    items: [
      {
        id: "squash", title: "Turn many commits into one", when: "Your branch is full of \"wip\" and \"fix typo\", and is not shared.",
        steps: [
          s("Open the last commits in the editor, oldest first.", "git rebase -i HEAD~{count}"),
          s("Leave `pick` on the first line. On the others, write `squash` to keep the message, or `fixup` to drop it."), s("Save and close. With `squash`, a second editor opens for the combined message."),
        ],
        worked: "`git log --oneline` shows one commit.",
        cases: [
          s("If you want everything in one commit, this is quicker.", "git reset --soft HEAD~{count}"), s("Then commit once.", "git commit -m {message}"),
          s("If you want the whole branch, count from where it began.", "git rebase -i {base}"), s("If something goes wrong midway.", "git rebase --abort"),
        ],
        careful: "The commits get new hashes. If they were pushed, you need `git push --force-with-lease`.", also: "combine join fixup interactive wip", practise: "/lessons/interactive-rebase",
      },
      {
        id: "drop-commit", title: "Remove or reorder older commits", when: "One commit in the middle has to go, or the order is wrong.",
        steps: [s("Open the list.", "git rebase -i HEAD~{count}"), s("Write `drop` in front of a commit to remove it, or move whole lines to change the order. Save and close.")],
        cases: [s("If a later commit needs the dropped one, git stops with a conflict. Fix the file, stage it and continue.", "git rebase --continue"), s("If the commit is pushed, revert it instead.", "git revert {commit}")],
        also: "delete commit from history interactive", practise: "/problems/drop-the-middle",
      },
      {
        id: "split", title: "Split a commit in two", when: "One commit does two things.",
        steps: [
          s("Open the list and write `edit` in front of it.", "git rebase -i HEAD~{count}"), s("Git stops right after that commit. Take it apart. The files stay.", "git reset HEAD~1"),
          s("Stage and commit the first part.", "git add {file}"), s("Name it.", "git commit -m {message}"), s("Do the same for the rest, then carry on.", "git rebase --continue"),
        ],
        cases: [s("If both parts are in the same file, choose pieces.", "git add -p {file}"), s("If it is the last commit, you do not need the rebase. Begin with the reset.")], also: "separate edit interactive", practise: "/problems/split-commit",
      },
      {
        id: "compare-rebase", title: "Check that a rebase changed nothing by accident", when: "You solved conflicts and want to compare before and after.",
        steps: [s("Compare the old commits with the new ones. `=` is the same and `!` is different.", "git range-diff {base} ORIG_HEAD HEAD")], also: "range-diff review verify",
      },
    ],
  },
  {
    title: "Several folders and repositories",
    items: [
      {
        id: "worktree", title: "Work on two branches at the same time", when: "Something urgent comes in and your folder is full of unfinished work. Or a long build is running.",
        steps: [
          s("Open the branch in a new folder next to this one.", "git worktree add ../{folder} {branch}"), s("Go there, work and commit as usual.", "cd ../{folder}"),
          s("Go back when you are done.", "cd -"), s("Remove the folder. The commits stay.", "git worktree remove ../{folder}"),
        ],
        worked: "`git worktree list` shows one line per folder.",
        cases: [
          s("To create the branch at the same time, starting from main.", "git worktree add -b {branch} ../{folder} {base}"), s("To look at a commit or tag, without a branch.", "git worktree add --detach ../{folder} {commit}"),
          s("If git says the branch is \"already used by worktree\", work in that folder, or remove it. A branch can only be open once.", "git worktree list"),
          s("If you deleted the folder by hand, clear the leftover entry.", "git worktree prune"), s("If the folder has changes you do not need, force the removal.", "git worktree remove --force ../{folder}"),
        ],
        careful: "Ignored files such as `.env` and `node_modules` are not copied. Copy or install them in the new folder.", also: "parallel second folder checkout hotfix stash alternative", practise: "/lessons/worktree",
      },
      {
        id: "submodule-use", title: "Clone or update a project with submodules", when: "Folders are empty after cloning, or `git status` shows \"new commits\" in a folder you did not touch.",
        steps: [s("Clone the project and its submodules together.", "git clone --recurse-submodules {url}"), s("In a clone you already have, fill them.", "git submodule update --init --recursive"), s("After every pull, move them to the commits the project asks for.", "git submodule update")],
        cases: [s("To see the state. `-` means not downloaded, `+` means a different commit than the project asks for.", "git submodule status")], also: "empty folder missing dependency nested", practise: "/problems/empty-submodule",
      },
      {
        id: "submodule-own", title: "Add, update or remove a submodule", when: "Your project uses another repository at an exact version.",
        steps: [s("Add it.", "git submodule add {url} {folder}"), s("Commit the link.", "git commit -m {message}"), s("Later, move to its newest commit.", "git submodule update --remote {folder}"), s("Commit the new version, or nobody else gets it.", "git commit -am {message}")],
        cases: [
          s("To change the library itself, go into its folder, switch to a branch, commit and push there first. Then commit in the project."),
          s("To remove it. This also deletes its entry in `.gitmodules`.", "git rm {folder}"),
        ],
        careful: "Push the submodule before the project. Otherwise the project points to a commit that nobody can download.", also: "library vendor dependency pin", practise: "/lessons/submodules",
      },
      {
        id: "sparse", title: "Work with only part of a big repository", when: "The repository holds many projects and you need one.",
        steps: [s("Keep one folder. Files at the top stay as well.", "git sparse-checkout set {folder}"), s("Add another later.", "git sparse-checkout add {folder}"), s("Get everything back.", "git sparse-checkout disable")],
        cases: [s("To avoid downloading the rest at all, start like this.", "git clone --filter=blob:none --sparse {url}")], also: "monorepo large slow partial", practise: "/lessons/sparse",
      },
      {
        id: "patch", title: "Send changes without a server", when: "The other person cannot reach your repository.",
        steps: [s("Write every commit that main lacks to a file.", "git format-patch {base}"), s("Send the `.patch` files. The other person turns them into commits, with your name on them.", "git am *.patch")],
        cases: [
          s("For changes that are not committed.", "git diff > changes.patch"), s("Check first whether a patch fits.", "git apply --check changes.patch"), s("Apply it to the files, without a commit.", "git apply changes.patch"),
          s("Take it out again.", "git apply -R changes.patch"), s("To send a whole repository as one file.", "git bundle create project.bundle --all"),
        ], also: "email diff offline bundle", practise: "/lessons/patches",
      },
    ],
  },
  {
    title: "Investigate",
    items: [
      {
        id: "who-changed", title: "Find out why a line is there", when: "A line looks odd, and you want to know before you touch it.",
        steps: [s("See the last commit for each line.", "git blame {file}"), s("Read the commit's message and its other changes.", "git show {commit}")],
        cases: [
          s("If that commit only moved or reformatted the line, look at the file before it.", "git show {commit}~1:{file}"), s("See the file's whole history, with the changes.", "git log -p -- {file}"),
        ], also: "blame annotate history author", practise: "/lessons/search",
      },
      {
        id: "when-text", title: "Find when some text appeared or vanished", when: "A function or setting used to exist.",
        steps: [s("List commits that added or removed the text.", "git log --oneline -S {text}"), s("Look at one.", "git show {commit}")],
        cases: [
          s("To include commits that changed a line with it.", "git log --oneline -G {text}"), s("To search the messages instead.", "git log --oneline --grep={text}"),
          s("To search the files as they are now.", "git grep -n {text}"), s("To search the files as they were.", "git grep {text} {commit}"), s("To see which branches contain a commit.", "git branch --contains {commit}"),
        ], also: "pickaxe search history removed deleted code", practise: "/lessons/search",
      },
      {
        id: "bisect", title: "Find the commit that broke something", when: "It worked in an older version, and you do not know which change broke it.",
        steps: [
          s("Start, and say that the current state is broken.", "git bisect start"), s("Mark it.", "git bisect bad"), s("Name a commit or tag where it still worked.", "git bisect good {commit}"),
          s("Git checks out a commit in the middle. Test it, and answer `git bisect good` or `git bisect bad`. Repeat until it names the commit."), s("Go back to where you were.", "git bisect reset"),
        ],
        cases: [s("If a command can test it, let git do all the answering. It has to succeed when things are fine.", "git bisect run sh test.sh")], also: "bug regression binary search", practise: "/lessons/bisect",
      },
      {
        id: "compare", title: "Compare versions", when: "You want to know what is different.",
        steps: [
          s("Your edits against the staging area.", "git diff"), s("The staging area against the last commit.", "git diff --staged"), s("Two branches, as they are now.", "git diff {base} {branch}"),
          s("Only what the branch added since it split off. A pull request shows this.", "git diff {base}...{branch}"), s("Just the file names.", "git diff --name-only {base} {branch}"),
        ],
        cases: [s("To list the commits instead of the changes.", "git log --oneline {base}..{branch}"), s("To compare one file with an older commit.", "git diff {commit} -- {file}"), s("To find where two branches split.", "git merge-base {base} {branch}")], also: "difference changes two dots three dots",
      },
      {
        id: "what-happened", title: "See who did what lately", when: "You were away, or write release notes.",
        steps: [s("The whole picture.", "git log --oneline --graph --all"), s("Commits by one person.", "git log --oneline --author={name}"), s("Number of commits per person.", "git shortlog -s -n"), s("Your own format: hash, author, subject.", "git log --format='%h %an %s'")],
        cases: [s("For files that were touched.", "git log --stat -5"), s("To follow only the main line, without the commits inside merged branches.", "git log --oneline --first-parent")], also: "report statistics activity changelog",
      },
    ],
  },
  {
    title: "Automate and look inside",
    items: [
      {
        id: "alias", title: "Shorten commands you type often", when: "You are tired of typing the same options.",
        steps: [s("Create an alias. This one adds `git lg`.", 'git config --global alias.lg "log --oneline --graph --all"'), s("Use it.", "git lg")],
        cases: [s("Another useful one: `git last` shows the latest commit.", 'git config --global alias.last "log -1 --stat"'), s("To run something that is not a git command, begin with `!`.", "git config --global alias.count '!git log --oneline | wc -l'"), s("To remove one.", "git config --global --unset alias.lg")], also: "shortcut config custom", practise: "/lessons/shortcuts",
      },
      {
        id: "hook", title: "Run a check before every commit", when: "Debug lines or broken tests keep slipping in.",
        steps: [s("Write a script to `.git/hooks/pre-commit`. If it fails, there is no commit. This one refuses staged lines with DEBUG.", "echo '! git diff --cached | grep -q DEBUG' > .git/hooks/pre-commit"), s("Allow it to run.", "chmod +x .git/hooks/pre-commit"), s("Try it.", "git commit -am {message}")],
        cases: [s("To skip the check once.", "git commit --no-verify -m {message}"), s("Hooks are not cloned. To share them, keep them in a folder of the project, and have everyone point git to it.", "git config core.hooksPath .githooks")],
        careful: "Anyone can skip hooks, so important checks also belong in CI.", also: "pre-commit lint test commit-msg pre-push automate", practise: "/lessons/hooks",
      },
      {
        id: "same-conflict", title: "Solve the same conflict only once", when: "You rebase or merge often, and fix the same lines every time.",
        steps: [s("Turn on rerere, short for \"reuse recorded resolution\".", "git config --global rerere.enabled true"), s("Solve the conflict as usual. Next time, git fills in your answer. Check it, stage it and continue.")],
        cases: [s("If it remembered a wrong answer, make it forget.", "git rerere forget {file}")], also: "rerere repeated rebase", practise: "/lessons/shortcuts",
      },
      {
        id: "note", title: "Add a remark to a commit without changing it", when: "The commit is pushed, and you want to add a review note or a ticket number.",
        steps: [s("Write the note.", "git notes add -m {message} {commit}"), s("It shows up in the log.", "git log -1 {commit}")],
        cases: [s("Notes are not pushed by default. Send them like this.", "git push {remote} 'refs/notes/*'")], also: "annotate comment metadata",
      },
      {
        id: "internals", title: "See how git stores things", when: "You are curious, or something is broken and you need the facts.",
        steps: [
          s("What HEAD points at.", "cat .git/HEAD"), s("A commit, as git stores it: a tree, a parent, an author and a message.", "git cat-file -p HEAD"), s("The files in it, with their hashes.", "git ls-tree -r HEAD"),
          s("The staging area.", "git ls-files -s"), s("The hash behind any name.", "git rev-parse {commit}"),
        ],
        cases: [s("To check the repository for damage.", "git fsck"), s("To tidy up its storage.", "git gc")], also: "objects blob tree plumbing", practise: "/lessons/internals",
      },
    ],
  },
];

export const searchGuides = (query: string) =>
  GUIDES.map(({ title, items }) => ({
    title,
    items: items.filter((g) => matches(query, [title, g.title, g.when, g.also ?? "", ...[...g.steps, ...(g.cases ?? [])].map((x) => `${x.text} ${x.cmd ?? ""}`)].join(" "))),
  })).filter((g) => g.items.length);

/** The same results in one list, the closest match first. */
export function rankGuides(query: string): { group: string; guide: Guide }[] {
  const score = (g: Guide) => (matches(query, g.title) ? 0 : matches(query, `${g.title} ${g.when} ${g.also ?? ""}`) ? 1 : 2);
  return searchGuides(query).flatMap(({ title, items }) => items.map((guide) => ({ group: title, guide }))).sort((a, b) => score(a.guide) - score(b.guide));
}
