import { describe, expect, it } from "vitest";
import { lessons, playground, problems } from "@/lib/course";
import { apply, begin, replay } from "@/lib/course/session";
import { COMMANDS } from "@/lib/git/commands";

describe("lessons", () => {
  for (const lesson of lessons)
    it(lesson.id, () => {
      let s = begin(lesson);
      lesson.steps.forEach((step, i) => {
        expect(s.step, `before "${step.title}"`).toBe(i);
        // The step must not count as done before its last action.
        step.answer.forEach((e) => {
          expect(s.step, `"${step.title}" finished early`).toBe(i);
          s = apply(lesson, s, e);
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
        s = apply(problem, s, e);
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
    for (const name of Object.keys(COMMANDS)) for (const a of args) expect(() => apply(ex, s, { cmd: `git ${name}${a}` }), `${ex.id}: git ${name}${a}`).not.toThrow();
  }
});
