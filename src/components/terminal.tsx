"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { complete } from "@/lib/git/shell";
import { promptOf, type Session } from "@/lib/course/session";
import type { Tone } from "@/lib/git/types";
import { cn } from "@/lib/utils";

const tones: Record<Tone, string> = {
  err: "text-signal",
  del: "text-signal",
  add: "text-[#8fe3bd]",
  dim: "text-[#9dbdb0]",
  strong: "font-extrabold text-background",
  cmd: "font-extrabold text-background",
};

export function Terminal({
  session,
  onCommand,
  autoFocus,
  placeholder,
  className,
}: {
  session: Session;
  onCommand: (cmd: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [value, setValue] = useState("");
  const [options, setOptions] = useState<string[]>([]);
  /** How far back in the history the arrow keys have gone. 0 is the new line. */
  const [back, setBack] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const history = session.events.flatMap((e) => ("cmd" in e ? [e.cmd] : []));

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [session.lines, options]);

  const set = (next: string) => {
    setValue(next);
    setOptions([]);
  };

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (value.trim()) onCommand(value);
      set("");
      setBack(0);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(history.length, Math.max(0, back + (e.key === "ArrowUp" ? 1 : -1)));
      setBack(next);
      set(next ? history[history.length - next] : "");
    } else if (e.key === "Tab" && !e.shiftKey && value.trim()) {
      // An empty line lets Tab move focus on, so keyboard users are not trapped.
      e.preventDefault();
      const res = complete(session.repo, value);
      setValue(res.line);
      setOptions(res.options.length > 1 ? res.options : []);
    } else if (e.ctrlKey && e.key === "l") {
      e.preventDefault();
      onCommand("clear");
    } else if (e.ctrlKey && e.key === "c" && !window.getSelection()?.toString()) set("");
  }

  return (
    <div
      ref={scroller}
      className={cn("cursor-text overflow-auto bg-ink p-4 font-mono text-sm leading-6 text-[#d3e6dc]", className)}
      onClick={() => !window.getSelection()?.toString() && input.current?.focus()}
    >
      <div role="log" aria-label="Terminal output">
        {session.lines.map((line, i) => (
          <div key={i} className={cn("min-h-6 break-words whitespace-pre-wrap", line.tone && tones[line.tone], line.prompt && i > 0 && "mt-2")}>
            {line.prompt && <span className="font-normal text-[#9dbdb0]">{line.prompt} </span>}
            {line.text}
          </div>
        ))}
      </div>
      {options.length > 0 && <div className="mt-2 text-[#9dbdb0]">{options.join("  ")}</div>}
      <label className={cn("flex gap-2", session.lines.length > 0 && "mt-2")}>
        <span className="shrink-0 text-[#9dbdb0]">{promptOf(session.repo)}</span>
        <input
          ref={input}
          value={value}
          onChange={(e) => set(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Type a command"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent font-extrabold text-background caret-signal outline-none placeholder:font-normal placeholder:text-[#7fa395] max-sm:text-base"
        />
      </label>
    </div>
  );
}
