"use client";

import Link from "next/link";
import { ArrowRightIcon, CheckIcon } from "lucide-react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { lessons, problems } from "@/lib/course";
import type { Level } from "@/lib/course/types";
import { resetAll, useProgress } from "@/lib/progress";
import { cn } from "@/lib/utils";

export function StartButton() {
  const { done, sessions } = useProgress();
  const next = lessons.find((l) => !done[l.id]);
  const started = Object.keys(done).length > 0 || lessons.some((l) => sessions[l.id]?.length);
  const [href, label] = !next ? ["/#problems", "Go to the problems"]
    : [`/lessons/${next.id}`, started ? `Continue: ${next.title}` : "Start the first lesson"];
  return (
    <Link href={href} className={cn(buttonVariants({ variant: "signal", size: "lg" }))}>
      {label} <ArrowRightIcon />
    </Link>
  );
}

export function LessonList() {
  const { done } = useProgress();
  const next = lessons.find((l) => !done[l.id]);
  return (
    <ol>
      {lessons.map((l, i) => {
        const isDone = !!done[l.id];
        return (
          <li key={l.id} className="relative">
            {i < lessons.length - 1 && <span className={cn("absolute top-8 -bottom-8 left-3.5 w-1", isDone ? "bg-pine" : "bg-border")} aria-hidden />}
            <Link href={`/lessons/${l.id}`} className="group grid min-h-16 grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-6 py-2">
              <span
                className={cn(
                  "relative flex size-8 items-center justify-center rounded-full border-4 bg-background text-sm font-extrabold tabular-nums",
                  isDone ? "border-pine bg-pine text-background" : l === next ? "border-pine bg-signal" : "border-border",
                )}
              >
                {isDone ? <CheckIcon className="size-4" strokeWidth={4} aria-label="Done" /> : i + 1}
              </span>
              <span className="grid gap-x-8 sm:grid-cols-2">
                <span className="text-base font-extrabold underline-offset-4 group-hover:underline">{l.title}</span>
                <span className="text-base text-muted-foreground">{l.summary}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

const levels: { level: Level; note: string }[] = [
  { level: "Warm-up", note: "One or two commands." },
  { level: "Tricky", note: "Needs a plan." },
  { level: "Nasty", note: "The ones people panic about." },
];

export function ProblemList() {
  const { done, sessions } = useProgress();
  return (
    <div className="flex flex-col gap-16">
      {levels.map(({ level, note }) => (
        <section key={level} className="grid gap-x-8 gap-y-4 border-t-4 border-signal pt-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <div>
            <h3 className="text-base font-extrabold">{level}</h3>
            <p className="text-base text-[#b9d3c7]">{note}</p>
          </div>
          <ul className="divide-y divide-pine-line lg:-mt-4">
            {problems.filter((p) => p.level === level).map((p) => (
              <li key={p.id}>
                <Link href={`/problems/${p.id}`} className="group grid min-h-16 items-center gap-x-8 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]">
                  <span className="text-base font-extrabold underline-offset-4 group-hover:underline">{p.title}</span>
                  <span className="text-base text-[#b9d3c7]">{p.summary}</span>
                  <span className="text-sm sm:text-right">
                    {done[p.id] ? <span className="font-extrabold text-signal">Solved</span> : sessions[p.id]?.length ? "Started" : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ResetProgress() {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" />}>Erase my progress</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-extrabold">Erase all progress?</AlertDialogTitle>
          <AlertDialogDescription>
            This clears every finished lesson, solved problem, saved terminal and cheat sheet entry in this browser. There is no reflog for this one.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogCancel variant="default" onClick={resetAll}>Erase progress</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
