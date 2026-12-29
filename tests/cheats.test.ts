import { expect, it } from "vitest";
import { CHEATS, FIELDS, fieldsOf, fill, search } from "@/lib/cheats";
import { GUIDES, rankGuides, searchGuides } from "@/lib/guides";
import { lessons, problems } from "@/lib/course";
import { World } from "@/lib/course/world";
import { run } from "@/lib/git/shell";

const all = CHEATS.flatMap((g) => g.items);
const text = (cmd: string, values = {}) => fill(cmd, values).map((p) => p.text).join("");

it("every command is one the practice terminal understands", () => {
  const { repo } = new World().sh("git init").commit("one", { "app.js": "a", ".gitignore": "*.log", "test.sh": "true", "docs/read.md": "b" }).sh("git branch fix", "git config alias.lg log");
  const steps = GUIDES.flatMap((g) => g.items).flatMap((g) => [...g.steps, ...(g.cases ?? [])]).filter((s) => s.cmd).map((s) => ({ cmd: s.cmd! }));
  const values = { folder: "docs", text: "start", name: "Ada", email: "ada@example.com", branch: "fix", commit: "HEAD", file: "app.js", message: "hi there", tag: "v1", url: "https://x.y/z.git" };
  for (const c of [...all, ...steps]) {
    expect(fieldsOf(c.cmd).every((id) => FIELDS.some((f) => f.id === id)), c.cmd).toBe(true);
    const out = run(repo, text(c.cmd, values)).lines.map((l) => l.text).join("\n");
    expect(out, c.cmd).not.toMatch(/unknown option|not a git command|usage:|pathspec|requires a value|this terminal knows/);
  }
  expect(new Set(all.map((c) => c.cmd)).size).toBe(all.length);
});

it("guides are complete and link to pages that exist", () => {
  const guides = GUIDES.flatMap((g) => g.items);
  expect(new Set(guides.map((g) => g.id)).size).toBe(guides.length);
  const pages = [...lessons.map((l) => `/lessons/${l.id}`), ...problems.map((p) => `/problems/${p.id}`)];
  for (const g of guides) if (g.practise) expect(pages, g.id).toContain(g.practise);
  expect(searchGuides("password").flatMap((g) => g.items).map((g) => g.id)).toContain("secret");
  expect(rankGuides("wrong branch")[0].guide.id).toBe("wrong-branch");
});

it("fills in values safely", () => {
  expect(text("git switch {branch}")).toBe("git switch <branch>");
  expect(text("git switch {branch}", { branch: " fix login " })).toBe("git switch fix-login");
  expect(text("git rebase {base}")).toBe("git rebase main");
  expect(text("git reset --soft HEAD~{count}", { count: "2; rm" })).toBe("git reset --soft HEAD~1");
  expect(text("git add {file}", { file: "my file.txt" })).toBe('git add "my file.txt"');
  expect(text("git add {file}", { file: "a;rm -rf x" })).toBe('git add "a;rm -rf x"');
  expect(text("git commit -m {message}", { message: "It's $5 `now`" })).toBe("git commit -m 'It'\\''s $5 `now`'");
});

it("finds commands by word and by field", () => {
  const cmds = (q: string, only: Parameters<typeof search>[1] = []) => search(q, only).flatMap((g) => g.items.map((c) => c.cmd));
  expect(cmds("delete branch")).toContain("git branch -d {branch}");
  expect(cmds("", ["commit"]).every((c) => c.includes("{commit}"))).toBe(true);
  expect(cmds("zzz")).toEqual([]);
});
