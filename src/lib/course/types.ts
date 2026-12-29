import type { Repo } from "@/lib/git/types";
import type { World } from "./world";

/** One thing the learner did. A session is a list of these, replayed on load. */
export type SessionEvent = { cmd: string } | { file: string; text: string };

export interface Context {
  /** True if a command matching this ran since the step began. */
  ran: (pattern: RegExp) => boolean;
  /** The repository as the exercise began. */
  start: Repo;
}

export type Check = (r: Repo, ctx: Context) => boolean;

export interface Step {
  title: string;
  /** Text with `code` spans. A blank line starts a new paragraph. */
  body: string;
  answer: SessionEvent[];
  /** Changes the world when the step begins, such as a teammate pushing. */
  before?: (w: World) => void;
  check: Check;
}

interface Base {
  id: string;
  title: string;
  summary: string;
  seed: (w: World) => void;
}

export interface Lesson extends Base {
  kind: "lesson";
  intro: string;
  steps: Step[];
  recap: string;
}

export type Level = "Warm-up" | "Tricky" | "Nasty";

export interface Problem extends Base {
  kind: "problem";
  level: Level;
  story: string;
  goals: { text: string; check: Check }[];
  hints: string[];
  solution: SessionEvent[];
  why: string;
}

export interface Playground extends Base {
  kind: "playground";
}

export type Exercise = Lesson | Problem | Playground;
