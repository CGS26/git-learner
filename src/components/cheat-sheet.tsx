"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import { Inline } from "@/components/prose";
import { Button } from "@/components/ui/button";
import { FIELDS, fill, search, type Cheat, type FieldId, type Values } from "@/lib/cheats";
import { searchGuides, type Guide, type GuideStep } from "@/lib/guides";
import { saveValues, useProgress } from "@/lib/progress";
import { cn } from "@/lib/utils";

const input = "h-10 w-full rounded-md border border-pine bg-background px-3 text-base placeholder:text-muted-foreground";

/** A command with the typed details filled in, and a button to copy it. */
function Command({ cmd, name, values }: { cmd: string; name: string; values: Values }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const parts = fill(cmd, values);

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
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1">
      <code className="rounded-md bg-ink px-3 py-2 font-mono text-sm leading-6 [overflow-wrap:anywhere] text-background">
        {parts.map((p, i) =>
          !p.field ? p.text
          : p.filled ? <span key={i} className="font-extrabold text-signal">{p.text}</span>
          : (
            <button
              key={i} type="button" onClick={() => document.dispatchEvent(new CustomEvent("fill-in", { detail: p.field }))}
              aria-label={`Fill in ${p.field}`} className="text-[#9dbdb0] underline decoration-dashed underline-offset-4 hover:text-background"
            >
              {p.text}
            </button>
          ),
        )}
      </code>
      <Button variant="outline" size="icon" onClick={copy} aria-label={`Copy: ${name}`}>
        {copied === "yes" ? <CheckIcon /> : <CopyIcon />}
      </Button>
      <span role="status" className={cn(copied !== "no" && "sr-only", "col-span-full text-sm")}>
        {copied === "yes" ? "Copied" : copied === "no" ? "The browser blocked copying. Select the command instead." : ""}
      </span>
    </div>
  );
}

const onlyReal = <p className="text-sm text-muted-foreground">Not available in this site&apos;s terminal</p>;

function Row({ cheat, values }: { cheat: Cheat; values: Values }) {
  return (
    <li className="grid items-center gap-x-4 gap-y-1 py-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div>
        <p>{cheat.text}</p>
        {cheat.careful && (
          <p className="text-sm">
            <span className="rounded-sm bg-signal px-1 font-extrabold">Careful</span> {cheat.careful}
          </p>
        )}
        {cheat.realOnly && onlyReal}
      </div>
      <Command cmd={cheat.cmd} name={cheat.text} values={values} />
    </li>
  );
}

function Step({ step, values }: { step: GuideStep; values: Values }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <p className="max-w-[64ch] leading-6"><Inline text={step.text} /></p>
      {step.cmd && <Command cmd={step.cmd} name={step.text} values={values} />}
      {step.realOnly && onlyReal}
    </div>
  );
}

function Situation({ guide, values, open, onToggle }: { guide: Guide; values: Values; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <details id={guide.id} open={open} onToggle={(e) => e.currentTarget.open !== open && onToggle(e.currentTarget.open)} className="group scroll-mt-8">
      <summary className="flex cursor-pointer list-none items-start gap-4 py-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-extrabold underline-offset-4 group-hover:underline">{guide.title}</span>
          <span className="block max-w-[64ch] leading-6 text-muted-foreground"><Inline text={guide.when} /></span>
        </span>
        <ChevronDownIcon className="mt-0.5 size-6 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-8 pt-2 pb-12">
        <ol className="flex flex-col gap-6">
          {guide.steps.map((s, i) => (
            <li key={i} className="flex gap-4">
              <span className="w-6 shrink-0 text-base leading-6 font-extrabold tabular-nums" aria-hidden>{i + 1}</span>
              <Step step={s} values={values} />
            </li>
          ))}
        </ol>
        {guide.worked && (
          <p className="max-w-[64ch] border-l-4 border-pine pl-4 leading-6"><strong className="font-extrabold">It worked if:</strong> <Inline text={guide.worked} /></p>
        )}
        {guide.careful && (
          <p className="max-w-[64ch] border-l-4 border-signal pl-4 leading-6"><strong className="font-extrabold">Careful.</strong> <Inline text={guide.careful} /></p>
        )}
        {guide.cases && (
          <div>
            <h3 className="mb-4 font-extrabold">Other cases</h3>
            <ul className="flex flex-col gap-6">
              {guide.cases.map((s, i) => <li key={i} className="flex"><Step step={s} values={values} /></li>)}
            </ul>
          </div>
        )}
        {guide.practise && (
          <Link href={guide.practise} className="flex items-center gap-2 self-start font-extrabold underline underline-offset-4">
            Practise this <ArrowRightIcon className="size-4" />
          </Link>
        )}
      </div>
    </details>
  );
}

export function CheatSheet() {
  const { values } = useProgress();
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const typed = FIELDS.filter((f) => values[f.id]?.trim()).map((f): FieldId => f.id);
  const [view, setView] = useState<"guides" | "commands">("guides");
  const [open, setOpen] = useState<string[]>([]);
  /** On small screens the fields are folded away, so the answers come first. */
  const [unfolded, setUnfolded] = useState(false);
  const groups = search(query, showAll ? [] : typed);
  const guides = searchGuides(query);
  const count = (view === "guides" ? guides : groups).reduce((n, g) => n + g.items.length, 0);

  // A blank in a command was pressed: go to its field.
  useEffect(() => {
    const go = (e: Event) => {
      flushSync(() => setUnfolded(true));
      document.getElementById(`field-${(e as CustomEvent<string>).detail}`)?.focus();
    };
    document.addEventListener("fill-in", go);
    return () => document.removeEventListener("fill-in", go);
  }, []);

  // A link such as /cheat-sheet#conflict opens that situation.
  useEffect(() => {
    const show = () => {
      const id = location.hash.slice(1);
      const target = id && document.getElementById(id);
      if (!(target instanceof HTMLDetailsElement)) return;
      setOpen((o) => [...o, id]);
      target.scrollIntoView({ behavior: "instant" });
    };
    show();
    window.addEventListener("hashchange", show);
    return () => window.removeEventListener("hashchange", show);
  }, []);

  return (
    <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
      <form className="flex flex-col gap-4 lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:self-start lg:overflow-y-auto lg:p-1" onSubmit={(e) => e.preventDefault()}>
        <h2 className="text-base font-extrabold max-lg:sr-only">Your details</h2>
        <Button type="button" variant="outline" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)} className="justify-between lg:hidden">
          {typed.length ? `Your details (${typed.length} filled in)` : "Fill in your branch, file and more"}
          <ChevronDownIcon className={cn(unfolded && "rotate-180")} />
        </Button>
        <div className={cn("grid gap-4 sm:max-lg:grid-cols-2", !unfolded && "max-lg:hidden")}>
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
        <Button variant="outline" className={cn(!unfolded && "max-lg:hidden")} disabled={!typed.length} onClick={() => saveValues({})}>Clear details</Button>
      </form>

      <div className="min-w-0">
        <div className="mb-8 flex gap-2" role="group" aria-label="What to show">
          <Button variant={view === "guides" ? "default" : "outline"} aria-pressed={view === "guides"} onClick={() => setView("guides")}>Step by step</Button>
          <Button variant={view === "commands" ? "default" : "outline"} aria-pressed={view === "commands"} onClick={() => setView("commands")}>All commands</Button>
        </div>
        <label className="flex flex-col gap-2 text-base font-extrabold">
          {view === "guides" ? "What happened, or what do you want to do?" : "Find a command"}
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={view === "guides" ? "rejected, wrong branch, password" : "undo, delete branch, conflict"} className={cn(input, "h-12 font-normal")}
          />
        </label>
        <div className="mt-4 mb-8 flex min-h-8 flex-wrap items-center gap-4 text-sm">
          <p role="status">
            {count} {view === "guides" ? (count === 1 ? "situation" : "situations") : count === 1 ? "command" : "commands"}
            {view === "commands" && typed.length > 0 && !showAll && ` that use your ${typed.map((id) => FIELDS.find((f) => f.id === id)!.label.toLowerCase()).join(", ")}`}
          </p>
          {view === "commands" && typed.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Only ones using my details" : "Show all commands"}
            </Button>
          )}
        </div>
        {!count && <p>Nothing matches. Try a simpler word, such as undo or branch.</p>}
        <div className="flex flex-col gap-12">
          {view === "guides" && guides.map((g) => (
            <section key={g.title}>
              <h2 className="border-b-4 border-pine pb-2 font-heading text-base font-extrabold">{g.title}</h2>
              <div className="divide-y">
                {g.items.map((item) => (
                  <Situation
                    key={item.id} guide={item} values={values} open={open.includes(item.id)}
                    onToggle={(now) => setOpen((o) => (now ? [...o, item.id] : o.filter((x) => x !== item.id)))}
                  />
                ))}
              </div>
            </section>
          ))}
          {view === "commands" && groups.map((g) => (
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
