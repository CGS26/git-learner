import { lessons } from "./lessons";
import { problems } from "./problems";
import type { Playground } from "./types";

export { lessons, problems };

export const PLAYGROUND_URL = "https://git.example/you/playground.git";

export const playground: Playground = {
  kind: "playground",
  id: "playground",
  title: "Playground",
  summary: "An open terminal with nothing to solve.",
  seed: (w) => w.server(PLAYGROUND_URL).write({ "readme.md": "# Playground" }).sh("git init").commit("First commit", {}),
};
