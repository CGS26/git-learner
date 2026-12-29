import { writeFile } from "@/lib/git/files";
import { finishEdit, promptOf, run } from "@/lib/git/shell";
import { activeRepo } from "@/lib/git/repo";
import type { Line, Repo } from "@/lib/git/types";
import type { Context, Exercise, SessionEvent } from "./types";
import { World } from "./world";

export interface TermLine extends Line {
  /** Set on the lines the learner typed: the prompt shown in front. */
  prompt?: string;
}

export interface Session {
  start: Repo;
  repo: Repo;
  lines: TermLine[];
  /** Lessons: the step the learner is on. Equal to steps.length when finished. */
  step: number;
  /** Commands since the current step began. */
  ran: string[];
  /** The same, with the refused ones. */
  tried: string[];
  goals: boolean[];
  done: boolean;
  events: SessionEvent[];
  /** A file the last command asked to open in the editor. */
  open?: string;
}

const context = (s: Session): Context => ({ start: s.start, ran: (p) => s.ran.some((c) => p.test(c)), tried: (p) => s.tried.some((c) => p.test(c)) });

function judge(ex: Exercise, s: Session): Session {
  if (ex.kind === "problem") {
    const goals = ex.goals.map((g) => g.check(s.repo, context(s)));
    return { ...s, goals, done: s.done || (s.events.length > 0 && goals.every(Boolean)) };
  }
  if (ex.kind === "lesson") {
    let next = s;
    while (next.step < ex.steps.length && ex.steps[next.step].check(next.repo, context(next))) {
      const step = next.step + 1;
      const world = new World(next.repo);
      ex.steps[step]?.before?.(world);
      next = { ...next, step, ran: [], tried: [], repo: world.repo, done: step === ex.steps.length };
    }
    return next;
  }
  return s;
}

export function begin(ex: Exercise): Session {
  const world = new World();
  ex.seed(world);
  const s: Session = {
    start: world.repo, repo: world.repo, lines: [], step: 0, ran: [], tried: [], goals: [], done: false, events: [],
  };
  return ex.kind === "problem" ? judge(ex, s) : s;
}

/** Tidy a command so checks do not trip over spacing. */
const squeeze = (cmd: string) => cmd.trim().replace(/\s+/g, " ");

export function apply(ex: Exercise, s: Session, event: SessionEvent): Session {
  const events = [...s.events, event];
  if ("file" in event) {
    const repo = structuredClone(s.repo);
    writeFile(repo, event.file, event.text);
    const lines = [...s.lines, { text: `saved ${event.file} in the editor`, tone: "dim" as const }];
    return judge(ex, { ...s, repo, lines, events, open: undefined });
  }
  if ("editor" in event) {
    const res = finishEdit(s.repo, event.editor);
    const { path } = activeRepo(s.repo).editor ?? { path: "the file" };
    const note: TermLine = { text: `closed ${path} in the editor`, tone: "dim" };
    return judge(ex, { ...s, repo: res.repo, lines: [...s.lines, note, ...res.lines], ran: res.ok ? [...s.ran, "editor"] : s.ran, events, open: undefined });
  }
  const res = run(s.repo, event.cmd);
  const typed: TermLine = { text: event.cmd, tone: "cmd", prompt: promptOf(s.repo) };
  const clear = res.effect && "clear" in res.effect;
  const typedNow = event.cmd.split(/&&|;/).map(squeeze);
  return judge(ex, {
    ...s,
    repo: res.repo,
    lines: clear ? [] : [...s.lines, typed, ...res.lines],
    // A refused command should not count as having done the step.
    ran: res.ok ? [...s.ran, ...typedNow] : s.ran,
    tried: [...s.tried, ...typedNow],
    events,
    open: res.effect && "open" in res.effect ? res.effect.open : undefined,
  });
}

export const replay = (ex: Exercise, events: SessionEvent[]) => events.reduce((s, e) => apply(ex, s, e), begin(ex));
