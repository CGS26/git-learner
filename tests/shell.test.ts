import { expect, it } from "vitest";
import { complete, run } from "@/lib/git/shell";
import { World } from "@/lib/course/world";

const world = () => new World().sh("git init").commit("one", { "app.js": "a", "docs/read.md": "b" }).sh("git branch feature");
const text = (cmd: string) => run(world().repo, cmd).lines.map((l) => l.text).join("\n");

it("completes commands, branches and files", () => {
  const { repo } = world();
  expect(complete(repo, "git com").line).toBe("git commit ");
  expect(complete(repo, "git add app.js && git com").line).toBe("git add app.js && git commit ");
  expect(complete(repo, "git switch fe").line).toBe("git switch feature ");
  expect(complete(repo, "cat do").line).toBe("cat docs/read.md ");
  expect(complete(repo, "git re").options).toContain("rebase");
});

it("suggests what was meant", () => {
  expect(text("git com")).toContain("commit");
  expect(text("git stauts")).toContain("status");
  expect(text("commit")).toContain("git commit");
});

it("handles quotes, chains and redirects", () => {
  expect(run(world().repo, `echo "it's > here" >> app.js`).repo.work["app.js"]).toBe("a\nit's > here\n");
  expect(run(world().repo, "git nope && rm app.js").repo.work["app.js"]).toBe("a\n");
  expect(run(world().repo, "git nope ; rm app.js").repo.work["app.js"]).toBeUndefined();
  expect(text('echo "open')).toContain("no closing");
  expect(text("cat app.js docs/read.md | wc -l")).toBe("2");
});
