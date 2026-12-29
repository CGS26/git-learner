/** Loops, functions, sums and background jobs, compared with bash. */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { World } from "@/lib/course/world";
import { finishEdit, run } from "@/lib/git/shell";

const world = () => new World().sh("git init").commit("one", { "app.js": "a\n", "docs/read.md": "b\n" }).sh("git branch feature").sh("git branch fix/login");
const print = (cmd: string) => run(world().repo, cmd).lines.map((l) => l.text).join("\n");

/** Lines that need no repository, so bash can answer them too. */
const SAME = [
  "for x in a b c; do echo $x; done",
  "for i in {1..3} z; do echo n$i; done | sort -r",
  "for i in $(seq 2 4); do echo $i; done",
  "for ((i=0; i<6; i+=2)); do echo $i; done",
  "i=0; while [ $i -lt 3 ]; do echo $i; i=$((i+1)); done; echo end $i",
  "i=5; until [ $i -eq 3 ]; do echo $i; ((i--)); done",
  "for a in 1 2; do for b in x y; do if [ $b = y ]; then continue 2; fi; echo $a$b; done; done",
  "for i in 1 2 3 4; do [ $i = 3 ] && break; echo $i; done; echo out",
  "printf 'a b\\nc d\\n' | while read x y; do echo $y-$x; done",
  "n=0; printf '1\\n2\\n' | while read x; do n=$((n+x)); echo $n; done; echo $n",
  "greet() { echo hi $1 of $#; return 1; }; greet bob ann || echo failed",
  "add() { echo $(($1 + $2)); }; echo sum $(add 2 3)",
  "for f in one.js two.ts; do case $f in *.js) echo script;; *.ts|*.tsx) echo typed;; *) echo other;; esac; done",
  "case x in y) echo y;; *) echo star;; esac",
  "(X=1; echo in $X); echo out $X",
  "{ echo a; echo b; } | wc -l | tr -d ' '",
  "b=origin/fix/login; echo ${b#origin/} ${b##*/} ${b%/*} ${b%%/*} ${none:-empty}",
  "echo $((2 + 3 * 4)) $(( (2+3) * 4 )) $((7/2)) $((7%4)) $((3>2)) $((2**5))",
  "echo a{1,2}b x{3..1}",
  "echo `echo old style`",
  "cat <<< 'here you go'",
  "echo gone 1>/dev/null; echo kept",
  "if false; then echo a; elif true; then echo b; else echo c; fi",
  "for x in; do echo never; done; echo $?",
  "! false && echo yes",
  "false; echo $?; true; echo $?",
  "X=1 true; echo [$X]",
  "printf 'a\\nb\\nc\\n' | xargs -n 1 echo got",
  "printf 'a b\\nc\\n' | xargs -I{} echo '<{}>'",
  "printf 'one two three\\nfour five six\\n' | awk '{print $1, $3}'",
  "printf 'a:b\\nc:d\\n' | awk -F: '/c/ {print $2 \"-\" $1}'",
  "printf 'a 1\\nb 2\\n' | awk '$2 > 1 {print $1}'",
  "printf 'a\\nb\\n' | awk 'NR==2'",
  "basename /x/y.txt .txt; dirname /x/y.txt; dirname y",
  "for x in 1 2; do echo $x; done > /dev/null; echo done",
  "sh -c 'echo $1' name first",
  "wait; echo ok",
  "sleep 0; echo slept",
  "set -- a b; echo 'done' for while",
  "eval 'echo hi there'",
  "seq 3 | while read n; do echo $n; [ $n = 2 ] && break; done",
  "f() { for i in 1 2 3; do if [ $i = 2 ]; then return; fi; echo $i; done; }; f; echo after",
];

describe("same as bash", () => {
  it.each(SAME)("%s", (cmd) => {
    expect(print(cmd)).toBe(execFileSync("bash", ["-c", cmd], { encoding: "utf8" }).replace(/\n$/, ""));
  });
});

it("loops over branches", () => {
  const { repo } = run(world().repo, "git branch --format='%(refname:short)' | grep -v main | while read b; do git branch -D $b; done");
  expect(Object.keys(repo.branches)).toEqual(["main"]);
  const made = run(world().repo, "for b in a b; do git switch -c $b && git commit --allow-empty -m \"on $b\"; done").repo;
  expect(Object.values(made.commits).map((c) => c.message)).toEqual(["one", "on a", "on b"]);
});

it("stops a loop that never ends", () => {
  const { lines, ok } = run(world().repo, "while true; do echo x; done; echo after");
  expect(ok).toBe(false);
  expect(lines.at(-1)!.text).toContain("without ending");
});

it("carries on with a loop after the editor closes", () => {
  let { repo } = run(world().repo, "for n in 1 2 3; do git commit --allow-empty; git tag t$n; done; git tag end");
  const seen: string[] = [];
  for (let n = 1; repo.editor; n++) {
    seen.push(Object.keys(repo.tags).join());
    ({ repo } = finishEdit(repo, `edit ${n}`));
  }
  expect(seen).toEqual(["", "t1", "t1,t2"]);
  expect(Object.keys(repo.tags).sort()).toEqual(["end", "t1", "t2", "t3"]);
  expect(Object.values(repo.commits).map((c) => c.message)).toEqual(["one", "edit 1", "edit 2", "edit 3"]);
});

it("keeps the order of a line with an if around the editor", () => {
  const { repo } = run(world().repo, "if true; then git commit --allow-empty; echo one > a; fi; cp a b");
  expect(finishEdit(repo, "hello").repo.work.b).toBe("one\n");
});

it("runs jobs in the background", () => {
  const quick = run(world().repo, "git tag now &");
  expect(quick.lines.map((l) => l.text)).toEqual(["[1] 4201", "[1]+  Done                    git tag now"]);
  expect(quick.repo.tags.now).toBeDefined();

  const slow = run(world().repo, "sleep 5 && git tag late & git tag soon; jobs");
  expect(slow.repo.tags).toHaveProperty("soon");
  expect(slow.repo.tags).not.toHaveProperty("late");
  expect(slow.lines.at(-1)!.text).toContain("Running");
  expect(run(slow.repo, "wait").repo.tags).toHaveProperty("late");
  expect(run(slow.repo, "fg").repo.jobs).toEqual([]);
  const killed = run(slow.repo, "kill %1; wait").repo;
  expect(killed.jobs).toEqual([]);
  expect(killed.tags).not.toHaveProperty("late");
  let { repo } = slow;
  for (let i = 0; i < 3; i++) ({ repo } = run(repo, "git status"));
  expect(repo.tags).toHaveProperty("late");

  // A job works in the folder it started in, and leaves the person where they are.
  const apart = run(world().repo, "cd docs; (sleep 1; pwd; cd ..) & cd ..; wait; pwd");
  expect(apart.lines.map((l) => l.text)).toEqual(["[1] 4201", "/home/you/app/docs".replace("app", apart.repo.dir), expect.stringContaining("Done"), `/home/you/${apart.repo.dir}`]);
});

it("lets a program answer for the editor", () => {
  const base = run(world().repo, "git commit --allow-empty -m two; git commit --allow-empty -m three").repo;
  const res = run(base, "GIT_SEQUENCE_EDITOR=\"sed -i '1s/pick/drop/'\" git rebase -i HEAD~2");
  expect(res.repo.editor).toBeNull();
});

it("says what is wrong with a broken line", () => {
  expect(print("for x in a b; do echo $x")).toContain("done");
  expect(print("git commit -m fix(login)")).toContain("quotes");
  expect(print("done")).toContain("syntax error");
  expect(print("for x in a; do; done")).toContain("syntax error");
});
