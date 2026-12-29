"use client";

import Link from "next/link";
import { Progress } from "@/components/ui/progress";
import { lessons, problems } from "@/lib/course";
import { useProgress } from "@/lib/progress";

const all = [...lessons, ...problems];

export function SiteHeader() {
  const { done } = useProgress();
  const count = all.filter((e) => done[e.id]).length;
  return (
    <header className="flex h-16 shrink-0 items-center gap-4 bg-ink px-4 text-background sm:gap-8 sm:px-8">
      <Link href="/" className="flex items-center gap-2 font-heading text-base font-extrabold whitespace-nowrap">
        <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
          <path d="M7 5v14M7 14c0-5 10-2 10-8" fill="none" stroke="currentColor" strokeWidth="2.5" />
          <circle cx="7" cy="5" r="3" fill="currentColor" />
          <circle cx="7" cy="19" r="3" fill="currentColor" />
          <circle cx="17" cy="6" r="3.5" className="fill-signal" />
        </svg>
        <span className="max-sm:sr-only">Git Learner</span>
      </Link>
      <nav className="flex min-w-0 gap-3 overflow-x-auto text-sm whitespace-nowrap sm:gap-6 [&>a]:py-2 [&>a]:underline-offset-8 [&>a:hover]:underline">
        <Link href="/#lessons">Lessons</Link>
        <Link href="/#problems">Problems</Link>
        <Link href="/playground">Playground</Link>
        <Link href="/cheat-sheet">Cheat sheet</Link>
      </nav>
      <div className="ml-auto flex items-center gap-4 text-sm max-sm:hidden">
        <span className="whitespace-nowrap tabular-nums">
          {count} of {all.length} done
        </span>
        <Progress
          value={(count / all.length) * 100}
          aria-label="Course progress"
          className="w-32 max-md:hidden [&_[data-slot=progress-indicator]]:bg-signal [&_[data-slot=progress-track]]:h-2 [&_[data-slot=progress-track]]:bg-pine-line"
        />
      </div>
    </header>
  );
}
