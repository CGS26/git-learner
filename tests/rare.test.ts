/** Things that cannot be compared with real git here: a separate tool, made-up archives, and pull requests. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { playground, PLAYGROUND_URL } from "@/lib/course";
import { subjects, World } from "@/lib/course/world";
import { run } from "@/lib/git/shell";
import { GIT } from "@/lib/git/programs";

const URL = "https://git.example/team/app.git";
const say = (w: World, cmd: string) => {
  const res = run(w.repo, cmd);
  w.repo = res.repo;
  return res.lines.map((l) => l.text).join("\n");
};
const team = () => new World().server(URL).teammate(URL, "Ann", "one", { "app/a.js": "a", "readme.md": "r" }).teammate(URL, "Ann", "add key", { "app/key.txt": "hunter2" }).teammate(URL, "Bo", "use key", { "app/a.js": "login(hunter2)" });

it("filter-repo removes a file from every commit", () => {
  const w = team().sh(`git clone ${URL} .`);
  expect(say(w, "git filter-repo --invert-paths --path app/key.txt")).toMatch(/Parsed 3 commits[\s\S]*Removing 'origin' remote[\s\S]*Completely finished/);
  expect(subjects(w.repo, "HEAD")).toEqual(["use key", "one"]);
  expect(say(w, "git log --all --oneline -- app/key.txt")).toBe("");
  expect(say(w, "git remote")).toBe("");
  expect(say(w, "git status")).toContain("working tree clean");
  // Back to the server, as the guide says.
  say(w, `git remote add origin ${URL}`);
  say(w, "git push --force --all origin");
  expect(w.repo.hosted[URL].branches.main).toBe(w.repo.branches.main);
});

it("filter-repo refuses to run in a repository with your own work, unless forced", () => {
  const w = team().sh(`git clone ${URL} .`).commit("mine", { "m.txt": "m" });
  const before = w.repo.branches.main;
  expect(say(w, "git filter-repo --path app")).toMatch(/does not look like a fresh clone|not look like a fresh clone/);
  expect(w.repo.branches.main).toBe(before);
  say(w, "git filter-repo --path app --force");
  expect(subjects(w.repo, "HEAD")).toEqual(["use key", "add key", "one"]);
});

it("filter-repo replaces text and moves folders", () => {
  const w = team().sh(`git clone ${URL} .`);
  w.write({ "secrets.txt": "hunter2" });
  say(w, "git filter-repo --force --replace-text secrets.txt --subdirectory-filter app");
  expect(say(w, "git show HEAD:a.js")).toBe("login(***REMOVED***)");
  expect(w.repo.work["secrets.txt"]).toBe("hunter2\n");
  expect(say(w, "git ls-files")).toBe("a.js\nkey.txt");
});

it("a bundle can be cloned and fetched from", () => {
  const w = team().sh(`git clone ${URL} .`, "git bundle create all.bundle --all");
  expect(say(w, "git bundle verify all.bundle")).toMatch(/is okay/);
  expect(say(w, "git fetch all.bundle main:copy")).toMatch(/copy/);
  expect(w.repo.branches.copy).toBe(w.repo.branches.main);
  expect(say(w, "git fetch readme.md main")).toMatch(/does not look like/);
});

it("archives open again with tar and unzip", () => {
  const w = team().sh(`git clone ${URL} .`, "git archive --format=zip --prefix=v1/ -o out.zip HEAD", "unzip out.zip");
  expect(w.repo.work["v1/app/a.js"]).toBe("login(hunter2)\n");
  expect(say(w, "git archive HEAD | tar -tf -")).toContain("readme.md");
  expect(say(w, "git archive HEAD")).toMatch(/Add -o/);
});

it("the playground has a pull request to fetch", () => {
  const w = new World();
  playground.seed(w);
  w.sh(`git remote add origin ${PLAYGROUND_URL}`, "git push -u origin main");
  expect(say(w, "git ls-remote origin")).toContain("refs/pull/123/head");
  say(w, "git fetch origin pull/123/head:pr-123");
  expect(subjects(w.repo, "pr-123")).toEqual(["Add a license", "First commit"]);
});

it("bisect skip picks another commit and never the skipped one", () => {
  const w = new World().sh("git init");
  for (const n of [1, 2, 3, 4, 5, 6, 7]) w.commit(`c${n}`, { "n.txt": String(n) });
  say(w, "git bisect start HEAD HEAD~6");
  const first = say(w, "git rev-parse HEAD");
  say(w, "git bisect skip");
  expect(say(w, "git rev-parse HEAD")).not.toBe(first);
  expect(say(w, "git bisect log")).toContain("skip");
});

it("a dropped stash can be found again", () => {
  const w = new World().sh("git init").commit("one", { "a.txt": "a" }).write({ "a.txt": "work" }).sh("git stash");
  const id = /\(([0-9a-f]+)\)/.exec(say(w, "git stash drop"))![1];
  expect(say(w, "git fsck")).toContain(id);
  say(w, `git stash apply ${id}`);
  expect(w.repo.work["a.txt"]).toBe("work\n");
});

it("a stash does not change the hashes of later commits", () => {
  const make = (stash: boolean) => {
    const w = new World().sh("git init").commit("one", { "a.txt": "a" }).write({ "a.txt": "b" });
    if (stash) w.sh("git stash", "git stash pop");
    return w.sh("git commit -am two").repo.branches.main;
  };
  expect(make(true)).toBe(make(false));
});

it("every git command explains itself and refuses nonsense politely", () => {
  const w = team().sh(`git clone ${URL} .`);
  // The number in the readme.
  expect(readFileSync("README.md", "utf8")).toContain(`It covers ${Object.keys(GIT).length} git commands`);
  for (const name of Object.keys(GIT)) {
    expect(say(w, `git help ${name}`), name).toContain("git ");
    expect(GIT[name].summary, name).not.toBe("");
    for (const tail of ["", " --nope", " nope", " HEAD", " -- x"]) expect(() => run(w.repo, `git ${name}${tail}`), name + tail).not.toThrow();
  }
});
