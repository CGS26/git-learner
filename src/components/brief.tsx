"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRightIcon, CheckIcon } from "lucide-react";
import { Inline, Prose } from "@/components/prose";
import { Button, buttonVariants } from "@/components/ui/button";
import { lessons, problems } from "@/lib/course";
import type { Session } from "@/lib/course/session";
import type { Exercise, Lesson, Move, Problem } from "@/lib/course/types";
import { openHint } from "@/lib/progress";
import { cn } from "@/lib/utils";

function Answer({ events }: { events: Move[] }) {
  return (
    <div className="flex flex-col gap-2 rounded-md bg-ink p-4 font-mono text-sm leading-6 text-background">
      {events.map((e, i) =>
        "cmd" in e ? (
          <code key={i} className="break-words whitespace-pre-wrap">{e.cmd}</code>
        ) : "say" in e ? (
          <p key={i} className="border-l-4 border-pine-line pl-4 font-sans"><Inline text={e.say} /></p>
        ) : "editor" in e ? null : (
          <div key={i}>
            <span className="font-sans text-[#9dbdb0]">Edit {e.file} so that it reads:</span>
            <pre className="mt-1 border-l-4 border-pine-line pl-4 break-words whitespace-pre-wrap">{e.text}</pre>
          </div>
        ),
      )}
    </div>
  );
}

function Marker({ state }: { state: "done" | "now" | "later" }) {
  return (
    <span
      className={cn(
        "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border-4 border-pine bg-background",
        state === "done" && "bg-pine text-background",
        state === "now" && "bg-signal",
        state === "later" && "border-border",
      )}
    >
      {state === "done" && <CheckIcon className="size-3" strokeWidth={4} aria-label="Done" />}
    </span>
  );
}

function Finished({ title, text, next }: { title: string; text: string; next: { href: string; label: string } }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would take it for a clean-up.
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={box} role="status" className="flex animate-arrive scroll-mb-8 flex-col items-start gap-4 bg-signal p-6 text-ink">
      <p className="font-heading text-base font-extrabold">{title}</p>
      <Prose text={text} className="[&_code]:bg-ink/10" />
      <Link href={next.href} className={buttonVariants()}>
        {next.label} <ArrowRightIcon />
      </Link>
    </div>
  );
}

function LessonStep({ step, state, first, last }: { step: Lesson["steps"][number]; state: "done" | "now" | "later"; first: boolean; last: boolean }) {
  const [shown, setShown] = useState(false);
  const item = useRef<HTMLLIElement>(null);
  const isNow = state === "now";
  useEffect(() => {
    // The first step would scroll the title away.
    if (isNow && !first) item.current?.scrollIntoView({ block: "nearest" });
  }, [isNow, first]);
  return (
    <li ref={item} aria-current={isNow ? "step" : undefined} className="relative flex scroll-my-8 gap-4 pb-6">
      {!last && <span className={cn("absolute top-0 bottom-0 left-2.5 w-1", state === "done" ? "bg-pine" : "bg-border")} aria-hidden />}
      <Marker state={state} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-4">
        <h3 className={cn("text-base leading-6", isNow ? "font-extrabold" : "font-normal", state === "later" && "text-muted-foreground")}>{step.title}</h3>
        {isNow && (
          <>
            <Prose text={step.body} />
            {shown ? <Answer events={step.answer} /> : (
              <Button variant="outline" size="sm" onClick={() => setShown(true)}>
                Show me
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function LessonBrief({ lesson, session }: { lesson: Lesson; session: Session }) {
  const next = lessons[lessons.indexOf(lesson) + 1];
  return (
    <>
      <Prose text={lesson.intro} />
      <ol>
        {lesson.steps.map((step, i) => (
          <LessonStep
            key={i}
            step={step}
            state={i < session.step ? "done" : i === session.step ? "now" : "later"}
            first={i === 0}
            last={i === lesson.steps.length - 1}
          />
        ))}
      </ol>
      {session.done && (
        <Finished
          title="Lesson finished"
          text={lesson.recap}
          next={next ? { href: `/lessons/${next.id}`, label: next.title } : { href: "/#problems", label: "Try the problems" }}
        />
      )}
    </>
  );
}

function ProblemBrief({ problem, session, hintsOpen }: { problem: Problem; session: Session; hintsOpen: number }) {
  const next = problems[problems.indexOf(problem) + 1];
  const { hints } = problem;
  const used = session.events.length;
  return (
    <>
      <Prose text={problem.story} />
      <div>
        <h2 className="mb-4 text-base font-extrabold">Solved when</h2>
        <ul className="flex flex-col gap-2">
          {problem.goals.map((g, i) => (
            <li key={i} className="flex gap-4 leading-6">
              <Marker state={session.goals[i] ? "done" : "later"} />
              <span className="min-w-0">
                <Inline text={g.text} />
              </span>
            </li>
          ))}
        </ul>
      </div>
      {session.done && (
        <Finished
          title={`Solved in ${used} ${used === 1 ? "move" : "moves"}`}
          text={problem.why}
          next={next ? { href: `/problems/${next.id}`, label: next.title } : { href: "/#problems", label: "Back to all problems" }}
        />
      )}
      <div className="flex flex-col items-start gap-4">
        {hints.slice(0, hintsOpen).map((h, i) => (
          <div key={i} className="w-full border-l-4 border-pine pl-4">
            <h3 className="text-sm font-extrabold">Hint {i + 1}</h3>
            <Prose text={h} />
          </div>
        ))}
        {hintsOpen > hints.length && <Answer events={problem.solution} />}
        {hintsOpen <= hints.length && (
          <Button variant="outline" size="sm" onClick={() => openHint(problem.id, hintsOpen + 1)}>
            {hintsOpen === hints.length ? "Show the answer" : hintsOpen ? "Another hint" : "Give me a hint"}
          </Button>
        )}
      </div>
    </>
  );
}

export function Brief({ exercise, session, hintsOpen, className }: { exercise: Exercise; session: Session; hintsOpen: number; className?: string }) {
  const place =
    exercise.kind === "lesson" ? `Lesson ${lessons.indexOf(exercise) + 1} of ${lessons.length}`
    : exercise.kind === "problem" ? `${exercise.level} problem`
    : null;
  return (
    <section className={cn("flex flex-col gap-8 p-4 sm:p-8", className)} aria-label="Instructions">
      <div>
        {place && <p className="mb-2 text-sm text-muted-foreground">{place}</p>}
        <h1 className="font-heading text-title font-extrabold text-balance">{exercise.title}</h1>
      </div>
      {exercise.kind === "lesson" && <LessonBrief lesson={exercise} session={session} />}
      {exercise.kind === "problem" && <ProblemBrief problem={exercise} session={session} hintsOpen={hintsOpen} />}
      {exercise.kind === "playground" && (
        <>
          <Prose text={"Nothing to solve here. Break things, undo them, and watch the graph.\n\nThe repository is kept between visits until you press Restart. An empty server is waiting at `https://git.example/you/playground.git` if you want to practise pushing."} />
          <div>
            <h2 className="mb-2 text-base font-extrabold">Things to try</h2>
            <ul className="flex flex-col gap-2 leading-6">
              <li><Inline text="`git help` lists every command that works here" /></li>
              <li><Inline text="`git remote add origin <address>`, then push" /></li>
              <li><Inline text="Two branches that edit the same line, then a merge" /></li>
              <li><Inline text="`git worktree add ../second`, then `cd ../second`" /></li>
              <li><Inline text="`git rebase -i HEAD~2`, once you have a few commits" /></li>
              <li><Inline text="`git reset --hard`, then rescue it with `git reflog`" /></li>
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
