/** Runs the same scripts through the simulator and through real git, and compares them after every command. */
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { commitOnServer, emptyRepo, getStatus, newestFirst, normalize, ancestors, visibleTips, currentBranch } from "@/lib/git/repo";
import { run } from "@/lib/git/shell";
import type { Repo } from "@/lib/git/types";

type Step = string | { write: string; text: string } | { teammate: string; files: Record<string, string>; branch?: string };
const w = (write: string, ...lines: string[]): Step => ({ write, text: normalize(lines.join("\n")) });
const URL = "https://example.com/team/app.git";

const start: Step[] = ["git init", w("a.txt", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"), w("b.txt", "bee"), "git add .", 'git commit -m "first"'];
const fork: Step[] = [...start, "git switch -c feature", w("f.txt", "feature"), "git add .", 'git commit -m "feature one"', w("f.txt", "feature", "more"), 'git commit -am "feature two"', "git switch main", w("b.txt", "bee", "main"), 'git commit -am "main work"'];
const clash: Step[] = [...start, "git switch -c feature", w("a.txt", "one", "TWO feature", "three", "four", "five", "six", "seven", "eight", "nine"), 'git commit -am "feature edit"', "git switch main", w("a.txt", "one", "two main", "three", "four", "five", "six", "seven", "eight", "NINE"), 'git commit -am "main edit"'];
const remote: Step[] = [{ teammate: "server start", files: { "a.txt": "one\ntwo\nthree\n" } }, `git clone ${URL} .`];

const scripts: Record<string, Step[]> = {
  basics: ["git status", "git init", "git status", "git log", w("a.txt", "x"), w("src/deep/b.js", "y"), "git status", "git status -s", "git add a.txt", "git status", 'git commit -m "one"', "git status", "git add .", w("a.txt", "x", "z"), "git status", "git diff", "git diff --staged", "git add nope", 'git commit -m "two"', 'git commit -m "nothing"', "git restore a.txt", "git status", 'git commit -m "nothing"', "git log --oneline"],
  staging: [...start, w("a.txt", "one"), "git add a.txt", w("a.txt", "one", "2"), "git status", "git restore --staged a.txt", "git status", "git diff", "git restore a.txt", "rm b.txt", "git status", "git restore b.txt", "git rm b.txt", "git status", "git restore --staged b.txt", "git checkout -- b.txt", "git status", "git mv b.txt c.txt", "git status -s", "git reset", "git status", "git clean -n", "git clean -f", "git status"],
  ignore: [...start, w("debug.log", "x"), w("node_modules/x/i.js", "x"), w(".env", "KEY=1"), "git add .", "git commit -m junk", w(".gitignore", "*.log", "node_modules/", ".env"), "git status", "git rm -r --cached node_modules", "git rm --cached .env debug.log", "git status", "git add .", "git commit -m clean", "git status", "git add debug.log", w("keep/debug.log", "z"), "git status"],
  "diff hunks": [...start, w("a.txt", "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"), "git diff", "git diff --stat", w("a.txt", "one", "three", "four", "FIVE", "six", "seven", "eight", "nine"), "git diff", "git commit -am edit", "git diff HEAD~1 HEAD", "git diff HEAD~1 HEAD --name-only"],
  "fast forward": [...start, "git switch -c feature", w("n.txt", "n"), "git add n.txt", 'git commit -m "n"', "git branch", "git switch main", "git branch -d feature", "git merge feature", "git branch -d feature", "git log --oneline --graph", "git merge feature"],
  "no ff": [...start, "git switch -c feature", w("n.txt", "n"), "git add n.txt", 'git commit -m "n"', "git switch main", "git merge --no-ff --no-edit feature", "git log --oneline --graph", "git branch --merged"],
  "true merge": [...fork, "git merge --ff-only feature", "git merge --no-edit feature", "git log --oneline --graph", "git status", "git reset --hard HEAD~1", "git status", "git merge --squash feature", "git status", 'git commit -m "squashed"', "git branch -d feature", "git branch -D feature"],
  conflict: [...clash, "git merge feature", "git status", "git status -s", 'git commit -m "early"', "git merge --abort", "git status", "git merge feature", w("a.txt", "one", "both", "three", "NINE"), "git add a.txt", "git status", "git commit --no-edit", "git log --oneline --graph", "git status"],
  "conflict sides": [...clash, "git merge feature", "git checkout --theirs a.txt", "git add a.txt", "git commit --no-edit", "git reset --hard HEAD~1", "git merge feature", "git checkout --ours a.txt", "git commit -am ours"],
  "modify delete": [...start, "git switch -c feature", "git rm b.txt", 'git commit -m "drop b"', "git switch main", w("b.txt", "bee", "2"), "git commit -am b2", "git merge feature", "git status", "git rm b.txt", "git commit --no-edit"],
  "add add": [...start, "git switch -c feature", w("n.txt", "x", "same"), "git add .", "git commit -m x", "git switch main", w("n.txt", "y", "same"), "git add .", "git commit -m y", "git merge feature", "git status"],
  amend: [...start, 'git commit --amend -m "better"', w("c.txt", "c"), "git add c.txt", "git commit --amend --no-edit", "git log --oneline", "git status"],
  reset: [...fork, "git reset --soft HEAD~1", "git status", "git reset", "git status", "git reset --hard", "git status", "git reset --hard feature", "git log --oneline", w("f.txt", "zz"), "git reset --hard HEAD~2", "git reset --hard ORIG_HEAD", "git reset HEAD~1", "git status"],
  revert: [...start, w("a.txt", "one", "bad"), "git commit -am bad", w("b.txt", "bee", "good"), "git commit -am good", "git revert --no-edit HEAD~1", "git log --oneline", "git status", "git revert --no-edit HEAD"],
  "revert conflict": [...start, w("b.txt", "2"), "git commit -am two", w("b.txt", "3"), "git commit -am three", "git revert --no-edit HEAD~1", "git status", "git revert --abort", "git status"],
  "cherry pick": [...fork, "git cherry-pick feature~1", "git log --oneline --graph", "git cherry-pick main~1..feature", "git cherry-pick --skip", "git status", "git log --oneline --graph"],
  "cherry conflict": [...clash, "git cherry-pick feature", "git status", w("a.txt", "solved"), "git add .", "git cherry-pick --continue", "git log --oneline", "git status"],
  rebase: [...fork, "git switch feature", "git rebase main", "git log --oneline --graph", "git rebase main", "git switch main", "git merge feature", "git log --oneline"],
  "rebase conflict": [...clash, "git switch feature", "git rebase main", "git status", "git switch main", "git rebase --abort", "git status", "git rebase main", w("a.txt", "fixed"), "git add a.txt", "git status", "git rebase --continue", "git log --oneline --graph", "git status"],
  "rebase skip": [...clash, "git switch feature", "git rebase main", "git rebase --skip", "git log --oneline", "git status"],
  "rebase onto": [...fork, "git switch -c topic feature", w("t.txt", "t"), "git add .", "git commit -m topic", "git rebase --onto main feature topic", "git log --oneline --graph"],
  "rebase drops": [...fork, "git cherry-pick feature~1", "git switch feature", "git rebase main", "git log --oneline"],
  dirty: [...clash, w("a.txt", "dirty"), "git switch feature", "git merge feature", "git rebase feature", w("b.txt", "dirty too"), "git restore a.txt", "git switch feature", "git status", "git switch main", "git merge feature", "git status"],
  untracked: [...fork, w("f.txt", "mine"), "git switch feature", "git merge feature", "git status"],
  stash: [...fork, w("a.txt", "wip"), w("u.txt", "untracked"), "git stash", "git status", "git stash list", "git switch feature", "git stash pop", "git status", "git stash -u", "git status", "git stash apply", "git status", "git stash drop", "git stash list", "git stash", 'git stash push -m "x"', "git stash pop"],
  "stash conflict": [...start, w("b.txt", "wip"), "git stash", w("b.txt", "other"), "git commit -am other", "git stash pop", "git status", "git stash list", w("b.txt", "done"), "git add b.txt", "git stash drop", "git status"],
  "stash staged": [...start, w("n.txt", "new"), "git add n.txt", w("b.txt", "x"), "git stash", "git status", "git stash pop", "git status"],
  detached: [...fork, "git switch feature~1", "git switch --detach feature~1", "git status", w("x.txt", "x"), "git add .", "git commit -m lost", "git switch main", "git branch rescue HEAD@{1}", "git log --oneline rescue", "git switch -", "git branch"],
  branches: [...fork, "git branch topic", "git branch topic", "git branch -m topic subject", "git branch old HEAD~1", "git branch", "git branch -d old", "git branch -d main", "git branch -f subject feature", "git switch nope", "git switch -c feature", "git switch -c 'bad name'", "git checkout -b another", "git checkout feature", "git switch feature", "git tag v1", "git tag v1", 'git tag -a v2 -m "two" HEAD~1', "git tag", "git checkout v1 -- b.txt", "git status"],
  bisect: [...start, ...[1, 2, 3, 4, 5, 6, 7].flatMap((n): Step[] => [w("n.txt", String(n)), "git add .", `git commit -m c${n}`]), "git bisect start", "git bisect bad", "git bisect good HEAD~7", "git bisect bad", "git bisect good", "git bisect good", "git bisect reset", "git status"],
  remote: [...remote, "git status", w("b.txt", "b"), "git add .", 'git commit -m "mine"', "git status", { teammate: "theirs", files: { "c.txt": "c\n" } }, "git push", "git fetch", "git status", "git push", "git pull", "git pull --no-rebase --no-edit", "git status", "git push", "git push", "git log --oneline --graph"],
  "remote rebase": [...remote, w("b.txt", "b"), "git add .", 'git commit -m "mine"', { teammate: "theirs", files: { "c.txt": "c\n" } }, "git pull --rebase", "git status", "git push", "git log --oneline", 'git commit --amend -m "mine again"', "git status", "git push", "git push --force-with-lease", "git status"],
  "remote branches": [...remote, "git switch -c topic", w("t.txt", "t"), "git add .", "git commit -m t", "git push", "git push -u origin topic", "git status", "git branch -a", "git switch main", "git push origin --delete topic", "git branch -a", "git branch -d topic", "git branch -D topic", { teammate: "side", files: { "s.txt": "s\n" }, branch: "side" }, "git fetch", "git switch side", "git status", "git branch --set-upstream-to=origin/main main", { teammate: "more", files: { "m.txt": "m\n" } }, "git switch main", "git fetch", "git status", "git pull", "git status"],
};

const compareOutput = /^git (status|diff|branch|log --oneline|tag|stash list|clean|restore|reset(?! --hard))/;
const sh = (cwd: string, args: string[], env: Record<string, string | undefined>) =>
  new Promise<{ ok: boolean; text: string }>((done) =>
    execFile("git", args, { cwd, env: env as NodeJS.ProcessEnv }, (err, stdout, stderr) => done({ ok: !err, text: stdout + stderr })),
  );

const tidy = (text: string) =>
  text
    .replace(/\b[0-9a-f]{7,40}\b/g, "HASH")
    .replace(/^index .*\n/gm, "")
    // Not simulated on purpose: origin/HEAD and the rebase to-do summary.
    .replace(/^ *remotes\/origin\/HEAD.*\n/gm, "")
    .replace(/, origin\/HEAD/g, "")
    .replace(/^(Last commands? done|Next commands? to do|No commands remaining).*\n( {3}\S.*\n| {2}\(use "git rebase --edit-todo.*\n)*/gm, "")
    .replace(/^(@@ .*? @@).*$/gm, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/ $/gm, "")
    .trim();

async function files(root: string, at = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(join(root, at), { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const path = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await files(root, path));
    else out[path] = await readFile(join(root, path), "utf8");
  }
  return out;
}

/** Commits as "subject <- parent subjects", which is comparable without hashes. */
function graph(r: Repo) {
  return newestFirst(r, ancestors(r, ...visibleTips(r)))
    .map((c) => `${c.message.split("\n")[0]} <- ${c.parents.map((p) => r.commits[p].message.split("\n")[0]).join(", ")}`)
    .sort();
}

describe.concurrent("matches real git", () => {
  for (const [name, script] of Object.entries(scripts))
    it(name, async () => {
      const root = await mkdtemp(join(tmpdir(), "git-learner-"));
      try {
        const cwd = join(root, "project");
        const server = join(root, "server.git");
        const mate = join(root, "mate");
        await mkdir(cwd);
        let tick = 1_800_000_000;
        const env = () => ({
          PATH: process.env.PATH,
          HOME: root,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
          GIT_EDITOR: "true",
          GIT_AUTHOR_DATE: `${++tick} +0000`,
          GIT_COMMITTER_DATE: `${tick} +0000`,
          LC_ALL: "C",
        });
        await writeFile(join(root, "gitconfig"), "[user]\nname = You\nemail = you@example.com\n[init]\ndefaultBranch = main\n[log]\ndecorate = short\n");
        const scrub = (s: string) => s.replaceAll(server.replace(/\.git$/, ""), URL.replace(/\.git$/, ""));
        let repo = emptyRepo();
        const trail: string[] = [];
        for (const step of script) {
          let real = { ok: true, text: "" };
          let sim = { ok: true, text: "" };
          if (typeof step === "string") {
            trail.push(step);
            const res = run(repo, step);
            repo = res.repo;
            sim = { ok: res.ok, text: res.lines.map((l) => l.text).join("\n") };
            if (step.startsWith("rm ")) await rm(join(cwd, step.slice(3)));
            else {
              const args = [...step.replace(URL, server).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
              real = await sh(cwd, args.slice(1), env());
            }
          } else if ("write" in step) {
            trail.push(`write ${step.write}`);
            repo = structuredClone(repo);
            repo.work[step.write] = step.text;
            await mkdir(dirname(join(cwd, step.write)), { recursive: true });
            await writeFile(join(cwd, step.write), step.text);
          } else {
            trail.push(`teammate ${step.teammate}`);
            const branch = step.branch ?? "main";
            repo = structuredClone(repo);
            const first = !repo.hosted[URL];
            commitOnServer(repo, URL, branch, "Mate", step.teammate, step.files);
            if (first) {
              await sh(root, ["init", "--bare", server], env());
              await sh(root, ["clone", server, mate], env());
            } else await sh(mate, ["pull", "--ff-only"], env());
            if (branch !== "main") await sh(mate, ["switch", "-c", branch], env());
            for (const [p, t] of Object.entries(step.files)) await writeFile(join(mate, p), t);
            await sh(mate, ["add", "."], env());
            await sh(mate, ["commit", "-m", step.teammate], env());
            await sh(mate, ["push", "-u", "origin", branch], env());
            await sh(mate, ["switch", "main"], env());
          }
          const at = trail.join("\n");
          expect(sim.ok, `${at}\n--- real git said:\n${real.text}\n--- simulator said:\n${sim.text}`).toBe(real.ok);
          if (typeof step === "string" && compareOutput.test(step) && real.ok) expect(tidy(sim.text), at).toBe(tidy(scrub(real.text)));

          const strip = (t: Record<string, string>) =>
            Object.fromEntries(Object.entries(t).map(([p, v]) => [p, v.replace(/^(>{7}|<{7}|\|{7}) .*$/gm, "$1")]));
          expect(strip(repo.work), at).toEqual(strip(await files(cwd)));
          if (!repo.initialized) continue;
          const porcelain = (await sh(cwd, ["status", "--porcelain", "-uall"], env())).text.split("\n").filter(Boolean).sort();
          const st = getStatus(repo);
          const mine = run(repo, "git status -s").lines.map((l) => l.text).filter((l) => !l.startsWith("??"));
          expect([...mine, ...st.untracked.map((p) => `?? ${p}`)].sort(), at).toEqual(porcelain);
          const log = (await sh(cwd, ["log", "--exclude=refs/stash", "--all", "HEAD", "--format=%h%x00%p%x00%s"], env())).text;
          if (log.startsWith("fatal")) continue;
          const rows = log.split("\n").filter(Boolean).map((l) => l.split("\0"));
          const subjects = Object.fromEntries(rows.map(([h, , s]) => [h, s]));
          expect(graph(repo), at).toEqual(rows.map(([, p, s]) => scrub(`${s} <- ${p.split(" ").filter(Boolean).map((h) => subjects[h]).join(", ")}`)).sort());
          const branch = (await sh(cwd, ["branch", "--show-current"], env())).text.trim();
          expect(currentBranch(repo) ?? "", at).toBe(branch);
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
});
