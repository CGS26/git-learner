import { describe, expect, it } from "vitest";
import { lessons, playground, problems } from "@/lib/course";
import { apply, begin, replay, type Session } from "@/lib/course/session";
import type { Move, SessionEvent } from "@/lib/course/types";
import { activeRepo } from "@/lib/git/repo";
import { GIT, RUN } from "@/lib/git/programs";

/** Carry out a described edit on the text that git has open. */
function concrete(s: Session, m: Move): SessionEvent {
  if (!("say" in m)) return m;
  const { text } = activeRepo(s.repo).editor!;
  const next = m.swaps.reduce((t, [a, b]) => t.replace(new RegExp(a, "m"), b), text);
  expect(next, m.say).not.toBe(text);
  return { editor: next };
}

describe("lessons", () => {
  for (const lesson of lessons)
    it(lesson.id, () => {
      let s = begin(lesson);
      lesson.steps.forEach((step, i) => {
        expect(s.step, `before "${step.title}"`).toBe(i);
        // The step must not count as done before its last action.
        step.answer.forEach((e) => {
          expect(s.step, `"${step.title}" finished early`).toBe(i);
          s = apply(lesson, s, concrete(s, e));
        });
        expect(s.step, `after "${step.title}": ${s.lines.slice(-6).map((l) => l.text).join("\n")}`).toBe(i + 1);
      });
      expect(s.done).toBe(true);
      expect(replay(lesson, s.events)).toEqual(s);
    });
});

describe("problems", () => {
  for (const problem of problems)
    it(problem.id, () => {
      let s = begin(problem);
      expect(s.goals.every(Boolean), "already solved at the start").toBe(false);
      problem.solution.forEach((e, i) => {
        expect(s.done, `solved before step ${i}`).toBe(false);
        s = apply(problem, s, concrete(s, e));
      });
      const missing = problem.goals.filter((_, i) => !s.goals[i]).map((g) => g.text);
      expect(missing, s.lines.map((l) => l.text).join("\n")).toEqual([]);
      expect(s.done).toBe(true);
      expect(replay(problem, s.events)).toEqual(s);
    });

  it("ids are unique", () => {
    const ids = [...lessons, ...problems, playground].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("tempting wrong answers do not pass", () => {
  const attempts: Record<string, string[][]> = {
    "push-rejected": [["git push --force"]],
    "bad-release": [["git reset --hard HEAD~2", "git push --force"]],
    "deleted-file": [["git reset --hard"]],
    "wrong-branch": [["git push"], ["git reset --hard origin/main"]],
    "just-the-fix": [["git switch release", "git merge dev"]],
    "both-links": [["git merge contact", "git add nav.html", "git commit"], ["git merge contact", "git checkout --theirs nav.html", "git commit -am x"]],
    "tracked-junk": [["git rm -f debug.log", "git commit -m x"]],
    "staged-secret": [["git commit -m x"]],
    "squash-wip": [["git commit --amend -m 'Add profile page'"]],
    interrupted: [["git switch main"], ["git commit -am wip", "git switch main"]],
    "find-the-bug": [["echo 'rate = 1.19' > rate.js", "git commit -am fix"]],
    "hook-says-no": [["git commit --no-verify -am x"], ["rm .git/hooks/pre-commit", "git commit -am x"]],
    "empty-submodule": [["git submodule update --init --remote"]],
    "mailed-patch": [["git apply 0001-Fix-spelling.patch", "git commit -am 'Fix spelling'"]],
    "two-in-one": [["git commit -am x"]],
    hotfix: [["git stash -u", "git switch main", "echo 'port = 8080' > server.js", "git commit -am x", "git switch redesign"], ["git worktree add ../hotfix main", "cd ../hotfix", "echo 'port = 8080' > server.js", "git commit -am x"]],
    "undo-merge": [["git reset --hard HEAD~1", "git push --force"]],
    "drop-the-middle": [["git revert --no-edit HEAD~2"]],
    "stale-library": [["git submodule update --remote"]],
    "secret-in-history": [["git reset --soft HEAD~4", "git commit -m x"]],
    "wrong-base": [["git rebase main"]],
    "hard-reset": [["git reset --hard HEAD@{1}"], ["git reset --hard HEAD@{2}"]],
  };
  for (const [id, tries] of Object.entries(attempts))
    it(id, () => {
      const problem = problems.find((p) => p.id === id)!;
      for (const t of tries) expect(replay(problem, t.map((cmd) => ({ cmd }))).done, t.join(" && ")).toBe(false);
    });
});

it("no command crashes on odd input", () => {
  const args = ["", " HEAD", " nope", " -z", " --", " -m", " .", " HEAD~99", " main..", " @{9}", " -- x", " --abort", " --continue", " -d", " a b c", " ''", " stash@{4}", " origin"];
  for (const ex of [playground, ...problems, lessons[0], lessons[9]]) {
    const s = begin(ex);
    for (const name of Object.keys(GIT)) for (const a of args) expect(() => apply(ex, s, { cmd: `git ${name}${a}` }), `${ex.id}: git ${name}${a}`).not.toThrow();
  }
});

it("no shell command crashes on odd input", () => {
  const args = ["", " .", " ..", " ../..", " ~", " /", " nope", " src/nope/x", " .git", " .git/HEAD", " .git/hooks", " -r .", " -rf ../other", " readme.md", " readme.md ..", " readme.md new/x", " -n", " -n x readme.md", " '['", " -x y z", " ''", " $NOPE", " $(git nope)", " *.md"];
  const frames = [(c: string) => c, (c: string) => `git log | ${c}`, (c: string) => `${c} > out.txt`, (c: string) => `if ${c}; then echo a; else echo b; fi`];
  for (const setup of ["true", "cd ~", "cd .git", "git worktree add ../other && cd ../other", "git add -p", "git commit --amend"]) {
    const s = apply(playground, begin(playground), { cmd: setup });
    for (const name of [...Object.keys(RUN), "sh", "xargs", "exit", "git worktree add", "git worktree remove", "git submodule add", "git -C"])
      for (const a of args) for (const f of frames) expect(() => apply(playground, s, { cmd: f(name + a) }), `${setup}: ${f(name + a)}`).not.toThrow();
  }
});

it("odd syntax is refused, not crashed on", () => {
  for (const cmd of ["|", "&&", "a &&", "| a", "a | | b", "if", "if true; then", "fi", "then", "$(", "$(echo", "`x`", ">", "> x", "< nope", "a &", "for x in y; do z; done", "x=1", "x=1 y=$x echo $y", "!", "! true", ";;", "echo ${x", "2>", "echo a 2>&1"])
    expect(() => apply(playground, begin(playground), { cmd }), cmd).not.toThrow();
});
