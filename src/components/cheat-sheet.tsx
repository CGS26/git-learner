"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELDS, fill, search, type Cheat, type FieldId, type Values } from "@/lib/cheats";
import { saveValues, useProgress } from "@/lib/progress";
import { cn } from "@/lib/utils";

const input = "h-10 w-full rounded-md border border-pine bg-background px-3 text-base placeholder:text-muted-foreground";

function Row({ cheat, values }: { cheat: Cheat; values: Values }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const parts = fill(cheat.cmd, values);

  async function copy() {
    try {
      await navigator.clipboard.writeText(parts.map((p) => p.text).join(""));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
    setTimeout(() => setCopied(null), 1600);
  }

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
      <div className="max-xl:col-span-2">
        <p>{cheat.text}</p>
        {cheat.careful && (
          <p className="text-sm">
            <span className="rounded-sm bg-signal px-1 font-extrabold">Careful</span> {cheat.careful}
          </p>
        )}
        {cheat.realOnly && <p className="text-sm text-muted-foreground">Not available in this site&apos;s terminal</p>}
      </div>
      <code className="rounded-md bg-ink px-3 py-2 font-mono text-sm leading-6 [overflow-wrap:anywhere] text-background">
        {parts.map((p, i) =>
          !p.field ? p.text
          : p.filled ? <span key={i} className="font-extrabold text-signal">{p.text}</span>
          : (
            <button
              key={i} type="button" onClick={() => document.getElementById(`field-${p.field}`)?.focus()}
              aria-label={`Fill in ${p.field}`} className="text-[#9dbdb0] underline decoration-dashed underline-offset-4 hover:text-background"
            >
              {p.text}
            </button>
          ),
        )}
      </code>
      <Button variant="outline" size="icon" onClick={copy} aria-label={`Copy: ${cheat.text}`}>
        {copied === "yes" ? <CheckIcon /> : <CopyIcon />}
      </Button>
      <span role="status" className={cn(copied !== "no" && "sr-only", "col-span-full text-sm")}>
        {copied === "yes" ? "Copied" : copied === "no" ? "The browser blocked copying. Select the command instead." : ""}
      </span>
    </li>
  );
}

export function CheatSheet() {
  const { values } = useProgress();
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const typed = FIELDS.filter((f) => values[f.id]?.trim()).map((f): FieldId => f.id);
  const groups = search(query, showAll ? [] : typed);
  const count = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
      <form className="flex flex-col gap-4 lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:self-start lg:overflow-y-auto lg:p-1" onSubmit={(e) => e.preventDefault()}>
        <h2 className="text-base font-extrabold">Your details</h2>
        <div className="grid gap-4 sm:max-lg:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.id} className="flex flex-col gap-1 text-sm">
              {f.label}
              <input
                id={`field-${f.id}`} value={values[f.id] ?? ""} placeholder={f.example}
                onChange={(e) => saveValues({ ...values, [f.id]: e.target.value })}
                inputMode={f.id === "count" ? "numeric" : undefined}
                autoComplete="off" autoCapitalize="off" spellCheck={false} className={cn(input, "font-mono")}
              />
            </label>
          ))}
        </div>
        <Button variant="outline" disabled={!typed.length} onClick={() => saveValues({})}>Clear details</Button>
      </form>

      <div className="min-w-0">
        <label className="flex flex-col gap-2 text-base font-extrabold">
          Find a command
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="undo, delete branch, conflict" className={cn(input, "h-12 font-normal")}
          />
        </label>
        <div className="mt-4 mb-8 flex min-h-8 flex-wrap items-center gap-4 text-sm">
          <p role="status">
            {count} {count === 1 ? "command" : "commands"}
            {typed.length > 0 && !showAll && ` that use your ${typed.map((id) => FIELDS.find((f) => f.id === id)!.label.toLowerCase()).join(", ")}`}
          </p>
          {typed.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Only ones using my details" : "Show all commands"}
            </Button>
          )}
        </div>
        {!count && <p>Nothing matches. Try a simpler word, such as undo or branch.</p>}
        <div className="flex flex-col gap-12">
          {groups.map((g) => (
            <section key={g.title}>
              <h2 className="border-b-4 border-pine pb-2 text-base font-extrabold">{g.title}</h2>
              <ul className="divide-y">
                {g.items.map((c) => <Row key={c.cmd} cheat={c} values={values} />)}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
