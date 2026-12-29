# Git Learner

Learn git by breaking it. An interactive git terminal in your browser with 28 lessons, 32 broken repos to fix, and a live commit graph. No login, no install.

Try it at https://git-learner.cgsushant.com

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

`npm test` needs git installed. The `tests/parity*.test.ts` files run the same scripts through the simulator and through real git, in temporary folders, and compare them after every command.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/lib/git` | The git simulator. Plain functions over a JSON `Repo`, no React |
| `src/lib/git/shell.ts` | The terminal: folders, pipes, variables, hooks and small scripts |
| `src/lib/course/lessons.ts`, `lessons-more.ts` | Lessons: steps, each with a check |
| `src/lib/course/problems.ts`, `problems-more.ts` | Problems: a starting state, goals, hints and an answer |
| `src/lib/course/session.ts` | Turns the list of things a learner did into a repository |
| `src/lib/guides.ts` | The cheat sheet: situations and what to do, step by step |
| `src/lib/cheats.ts` | The cheat sheet: the list of commands, with blanks such as `{branch}` |
| `src/lib/progress.ts` | Saves that list, and what is finished, in `localStorage` |
| `src/components/ui` | shadcn/ui primitives |
| `src/app/globals.css` | Colors, type scale and other design tokens |

## Add a problem

Append an entry to `problems.ts`. `seed` builds the broken repository from ordinary git commands, and `goals` check the final state, so any valid solution counts. `npm test` confirms that your `solution` solves it and that it is not solved from the start.

## Limits of the simulator

It covers 78 git commands with their common and many of their rarer options, including worktrees, submodules, interactive rebase, `git add -p`, shallow clones, bundles, archives, `git filter-repo`, hooks and the commands underneath. The terminal has folders, pipes, `$( )`, loops, functions, background jobs and a small set of shell tools.

Git has hundreds of options, and not every one is here. When one is missing, the terminal says so. Signing commits is one example, because there is no key. The terminal holds one project at a time. Commit hashes are made up, while file and folder hashes are the real ones. A `git archive` file can be opened with `tar` and `unzip` in this terminal, not outside it.
