/** Runs a script in the simulator and in a real shell with real git, and compares the two after every step. */
import { execFile, type ExecFileException } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { allFiles, writeFile as simWrite } from "@/lib/git/files";
import { activeRepo, ancestors, commitOnServer, currentBranch, emptyRepo, newestFirst, normalize, visibleTips } from "@/lib/git/repo";
import { finishEdit, run } from "@/lib/git/shell";
import type { Repo } from "@/lib/git/types";

type Swap = [string, string];
export type Step =
  | string
  | { write: string; text: string }
  /** One list of regex swaps for each time git opens the editor. */
  | { cmd: string; edits?: Swap[][]; answers?: string[] }
  | { teammate: string; files: Record<string, string>; url?: string };

export const w = (write: string, ...lines: string[]): Step => ({ write, text: normalize(lines.join("\n")) });
export const e = (cmd: string, ...edits: Swap[][]): Step => ({ cmd, edits });
export const APP = "https://example.com/team/app.git";
export const LIB = "https://example.com/team/lib.git";
export const nine = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export const nums = (n: number, change: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`);

export const start: Step[] = ["git init", w("a.txt", ...nine), w("b.txt", "bee"), "git add .", 'git commit -m "first"'];
export const save = (m: string, f: string, ...l: string[]): Step[] => [w(f, ...l), "git add .", `git commit -m "${m}"`];
export const row: Step[] = [...start, ...save("add c", "c.txt", "c"), ...save("add d", "d.txt", "d"), ...save("add e", "e.txt", "e")];
export const clash: Step[] = [...start, "git switch -c feature", ...save("feature b", "b.txt", "feature"), "git switch main", ...save("main b", "b.txt", "main")];
export const msg = (text: string): Swap[] => [["^[^]*$", text]];

/** Where wording is allowed to differ: progress text, editors and hints. */
const COMPARED = /^(git (status|diff|branch|log|tag|grep|notes show|describe|shortlog|cherry -|merge-base|rev-list|apply|ls-|cat-file|hash-object|write-tree|symbolic-ref|worktree list|submodule status|sparse-checkout|show \$|show HEAD|show --stat|last|hi|rev-parse HEAD:|format-patch|fsck|remote -v|-C)|cat|ls|pwd|echo|test|\[|if|NAME)/;
const exact = /hash-object|ls-files|write-tree|ls-tree|cat-file -[pt] (?!HEAD$)|rev-parse HEAD:/;

const sh = (cwd: string, command: string, env: Record<string, string | undefined>, input = "") =>
  new Promise<{ ok: boolean; text: string }>((done) => {
    const child = execFile("/bin/sh", ["-c", command], { cwd, env: env as NodeJS.ProcessEnv }, (err: ExecFileException | null, stdout, stderr) => done({ ok: !err, text: stdout + stderr }));
    child.stdin?.end(input);
  });

const tidy = (text: string, hashes: boolean) =>
  (hashes ? text : text.replace(/(\b|-g)[0-9a-f]{7,40}\b/g, "HASH"))
    .replace(/^index .*\n/gm, "")
    .replace(/^(Date|Author|Tagger|TaggerDate): .*\n/gm, "")
    .replace(/^Merge: .*\n/gm, "")
    .replace(/^(Last commands? done|Next commands? to do|No commands remaining).*\n( {3}\S.*\n| {2}\(use "git rebase --edit-todo.*\n)*/gm, "")
    .replace(/^ *(remotes\/)?\w+\/HEAD ->.*\n/gm, "")
    .replace(/^([|\\/ ]+ )(Date|Author): .*$/gm, "$1$2")
    .replace(/, \w+\/HEAD/g, "")
    .replace(/^(@@ .*? @@).*$/gm, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/ $/gm, "")
    .trim();

async function files(root: string, at = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of await readdir(join(root, at), { withFileTypes: true })) {
    if (f.name === ".git") continue;
    const path = at ? `${at}/${f.name}` : f.name;
    if (f.isDirectory()) Object.assign(out, await files(root, path));
    else out[path] = await readFile(join(root, path), "utf8");
  }
  return out;
}

const graph = (r: Repo) =>
  newestFirst(r, ancestors(r, ...visibleTips(r)))
    .map((c) => `${c.message.split("\n")[0]} <- ${c.parents.map((p) => r.commits[p].message.split("\n")[0]).join(", ")}`)
    .sort();

const EDITOR = `const fs = require("fs");
const dir = process.argv[2], file = process.argv[3];
const list = JSON.parse(fs.readFileSync(dir + "/edits.json", "utf8"));
let text = fs.readFileSync(file, "utf8");
for (const [a, b] of list.shift() ?? []) text = text.replace(new RegExp(a, "m"), b);
fs.writeFileSync(file, text);
fs.writeFileSync(dir + "/edits.json", JSON.stringify(list));
`;

export const matches = (scripts: Record<string, Step[]>, compared = COMPARED) => describe.concurrent("matches a real shell and real git", () => {
  for (const [name, script] of Object.entries(scripts))
    it(name, { timeout: 60_000 }, async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "git-learner-")));
      const aside = await realpath(await mkdtemp(join(tmpdir(), "git-learner-aside-")));
      try {
        await mkdir(join(root, "project"));
        await writeFile(join(aside, "editor.cjs"), EDITOR);
        await writeFile(join(aside, "gitconfig"), "[user]\nname = You\nemail = you@example.com\n[init]\ndefaultBranch = main\n[log]\ndecorate = short\n[protocol \"file\"]\nallow = always\n[pull]\nrebase = false\n");
        let tick = 1_800_000_000;
        const env = () => ({
          PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(aside, "gitconfig"), GIT_MERGE_AUTOEDIT: "no",
          GIT_EDITOR: `'${process.execPath}' '${aside}/editor.cjs' '${aside}'`,
          GIT_AUTHOR_DATE: `${++tick} +0000`, GIT_COMMITTER_DATE: `${tick} +0000`, LC_ALL: "C",
        });
        const servers: Record<string, string> = { [APP]: join(aside, "app"), [LIB]: join(aside, "lib") };
        const scrub = (s: string) => Object.entries(servers).reduce((t, [url, path]) => t.replaceAll(path, url.replace(/\.git$/, "")), s.replaceAll("file://", "")).replaceAll(root, "~");
        let cwd = join(root, "project");
        let vars = "";
        let repo = emptyRepo();
        const trail: string[] = [];
        for (const step of script) {
          let real = { ok: true, text: "" };
          let sim = { ok: true, text: "" };
          const command = typeof step === "string" ? step : "cmd" in step ? step.cmd : "";
          if (typeof step !== "string" && "write" in step) {
            trail.push(`write ${step.write}`);
            repo = structuredClone(repo);
            simWrite(repo, step.write, step.text);
            const path = join(root, repo.dir, step.write);
            await mkdir(dirname(path), { recursive: true });
            await writeFile(path, step.text);
          } else if (typeof step !== "string" && "teammate" in step) {
            trail.push(`teammate ${step.teammate}`);
            const url = step.url ?? APP;
            const mate = `${servers[url]}-mate`;
            repo = structuredClone(repo);
            const first = !repo.hosted[url];
            commitOnServer(repo, url, "main", "Mate", step.teammate, step.files);
            if (first) await sh(aside, `git init --bare '${servers[url]}.git' && git clone '${servers[url]}.git' '${mate}'`, env());
            for (const [p, t] of Object.entries(step.files)) await writeFile(join(mate, p), t);
            await sh(mate, `git add . && git commit -m '${step.teammate}' && git push -u origin main`, env());
          } else {
            trail.push(command);
            const edits = (typeof step === "object" && step.edits) || [];
            const answers = (typeof step === "object" && step.answers) || [];
            await writeFile(join(aside, "edits.json"), JSON.stringify(edits));
            let res = run(repo, command);
            const lines = [...res.lines];
            const left = [...edits];
            for (const a of answers) {
              res = run(res.repo, a);
              lines.push(...res.lines);
            }
            for (let i = 0; i < 9 && activeRepo(res.repo).editor; i++) {
              const text = (left.shift() ?? []).reduce((t, [a, b]) => t.replace(new RegExp(a, "m"), b), activeRepo(res.repo).editor!.text);
              res = finishEdit(res.repo, text);
              lines.push(...res.lines);
            }
            repo = res.repo;
            sim = { ok: res.ok, text: lines.map((l) => l.text).join("\n") };
            const shown = Object.entries(servers).reduce((t, [url, path]) => t.replaceAll(url, `file://${path}.git`), command);
            const marker = "@@state@@";
            real = await sh(cwd, `${vars}${shown}\ncode=$?\nprintf '%s' '${marker}'\npwd\nprintf '%s' "$ID"\nexit $code`, env(), answers.map((a) => a + "\n").join(""));
            const [text, state = ""] = [real.text.replace(new RegExp(`${marker}[^\\n]*\\n[0-9a-f]*`), ""), new RegExp(`${marker}([^\\n]*)\\n([0-9a-f]*)`).exec(real.text)?.[0]];
            const [, where = cwd, id = ""] = new RegExp(`${marker}([^\\n]*)\\n([0-9a-f]*)`).exec(state) ?? [];
            real.text = text;
            cwd = where;
            if (id) vars = `ID=${id}\n`;
          }
          const at = trail.join("\n");
          expect(sim.ok, `${at}\n--- real said:\n${real.text}\n--- simulator said:\n${sim.text}`).toBe(real.ok);
          if (command && compared.test(command) && real.ok) {
            const hashes = exact.test(command);
            const list = (t: string) => (/^ls( |$)(?!.*\|)/.test(command) ? t.split(/\s+/).map((x) => x.replace(/\/$/, "")).join(" ") : t);
            const said = sim.text.replaceAll("/home/you", "~").replace(/^hint: Waiting for your editor.*\n?/gm, "");
            expect(list(tidy(said, hashes)), at).toBe(list(tidy(scrub(real.text), hashes)));
          }
          const top = join(root, repo.dir);
          const clean = (t: Record<string, string>) =>
            Object.fromEntries(Object.entries(t).filter(([p]) => !p.endsWith(".patch")).map(([p, v]) => [p, scrub(v).replace(/^(>{7}|<{7}|\|{7}) .*$/gm, "$1")]));
          expect(clean(allFiles(repo)), at).toEqual(clean(await files(top)));
          if (!repo.initialized || repo.atHome) continue;
          const here = activeRepo(repo);
          const git = async (args: string) => (await sh(here === repo ? top : cwd, `git ${args}`, env())).text;
          const branch = (await git("branch --show-current")).trim();
          expect(currentBranch(here) ?? "", at).toBe(branch);
          const log = await git("log --exclude=refs/stash --exclude='refs/notes/*' --all HEAD --format='%h%x09%p%x09%s'");
          if (log.startsWith("fatal")) continue;
          const rows = log.split("\n").filter(Boolean).map((l) => l.split("\t"));
          const subjects = Object.fromEntries(rows.map(([h, , s]) => [h, s]));
          // Each worktree has a HEAD of its own, which --all leaves out.
          if (!Object.values(repo.others).some((o) => o.head.kind === "detached"))
            expect(graph(here), at).toEqual(rows.map(([, p, s]) => scrub(`${s} <- ${p.split(" ").filter(Boolean).map((h) => subjects[h]).join(", ")}`)).sort());
        }
      } finally {
        await chmod(root, 0o700);
        await rm(root, { recursive: true, force: true });
        await rm(aside, { recursive: true, force: true });
      }
    });
});
