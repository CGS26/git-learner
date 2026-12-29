import { lessons as basics } from "./lessons";
import { moreLessons } from "./lessons-more";
import { problems as classics } from "./problems";
import { moreProblems } from "./problems-more";
import type { Lesson, Level, Playground, Problem } from "./types";

export const lessons: Lesson[] = [...basics, ...moreLessons];
export const problems: Problem[] = (["Warm-up", "Tricky", "Nasty"] as Level[]).flatMap((level) => [...classics, ...moreProblems].filter((p) => p.level === level));

export const PLAYGROUND_URL = "https://git.example/you/playground.git";

export const playground: Playground = {
  kind: "playground",
  id: "playground",
  title: "Playground",
  summary: "An open terminal with nothing to solve.",
  seed: (w) => w.server(PLAYGROUND_URL).write({ "readme.md": "# Playground" }).sh("git init").commit("First commit", {})
    .pullRequest(PLAYGROUND_URL, 123, "Sam", "Add a license", { "license.txt": "MIT" }),
};
