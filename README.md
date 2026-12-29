# Git Learner

Learn git by breaking it. An interactive git terminal in your browser with 14 lessons, 20 broken repos to fix, and a live commit graph. No login, no install.

Everything runs in the browser, with no server. Progress is kept in the browser's `localStorage`.

## Run it

```bash
npm install
npm run dev
```

## Check it

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

`npm test` needs git installed. `tests/parity.test.ts` runs the same scripts through the simulator and through real git, in temporary folders, and compares them after every command.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/lib/git` | The git simulator. Plain functions over a JSON `Repo`, no React |
| `src/lib/course/lessons.ts` | Lessons: steps, each with a check |
| `src/lib/course/problems.ts` | Problems: a starting state, goals, hints and an answer |
| `src/lib/course/session.ts` | Turns the list of things a learner did into a repository |
| `src/lib/cheats.ts` | The cheat sheet: commands with blanks such as `{branch}` |
| `src/lib/progress.ts` | Saves that list, and what is finished, in `localStorage` |
| `src/components/ui` | shadcn/ui primitives |
| `src/app/globals.css` | Colors, type scale and other design tokens |

## Add a problem

Append an entry to `problems.ts`. `seed` builds the broken repository from ordinary git commands, and `goals` check the final state, so any valid solution counts. `npm test` confirms that your `solution` solves it and that it is not solved from the start.

## Limits of the simulator

It covers 31 git commands with their common options. Commands that need a text editor (`git rebase -i`, `git commit` without `-m`), pipes and `cd` are not included, and the terminal says so when you try them.
