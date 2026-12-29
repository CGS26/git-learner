"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, CopyIcon, SearchIcon } from "lucide-react";
import { Inline } from "@/components/prose";
import { Button, buttonVariants } from "@/components/ui/button";
import { CHEATS, FIELDS, fieldsOf, fill, search, type Cheat, type FieldId, type Values } from "@/lib/cheats";
import { GUIDES, rankGuides, searchGuides, type Guide, type GuideStep } from "@/lib/guides";
import { saveValues, useProgress } from "@/lib/progress";
import { cn } from "@/lib/utils";

/* What is on the page lives in the address, so links and the back button work:
   nothing for the overview, #commands for the list, #conflict for one situation. */

const COMMANDS = "commands";
const guideOf = (id: string) => GUIDES.flatMap((g) => g.items).find((g) => g.id === id);

const watchHash = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};
const useHash = () => useSyncExternalStore(watchHash, () => location.hash.slice(1), () => "");

/** Change the address without a new step in the browser history. */
function replaceHash(hash: string) {
  history.replaceState(history.state, "", hash ? `#${hash}` : location.pathname);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** A command with the typed details filled in, and a button to copy it. */
function Command({ cmd, name, values, quiet }: { cmd: string; name: string; values: Values; quiet?: boolean }) {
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
    <div className="min-w-0">
      <div className={cn("flex items-start rounded-md", quiet ? "bg-mist" : "bg-ink text-background")}>
        <code className={cn("min-w-0 flex-1 pl-4 font-mono text-sm leading-6 [overflow-wrap:anywhere]", quiet ? "py-2" : "py-3")}>
          {parts.map((p, i) =>
            !p.field ? p.text
            : p.filled ? <span key={i} className={cn(values[p.field]?.trim() && ["font-extrabold", quiet ? "bg-signal" : "text-signal"])}>{p.text}</span>
            : (
              <button
                key={i} type="button" aria-label={`Fill in ${p.field}`}
                onClick={() => document.dispatchEvent(new CustomEvent("fill-in", { detail: p.field }))}
                className={cn("underline decoration-dashed underline-offset-4", quiet ? "text-muted-foreground hover:text-ink" : "text-[#9dbdb0] hover:text-background")}
              >
                {p.text}
              </button>
            ),
          )}
        </code>
        <Button
          variant="ghost" size={quiet ? "icon" : "icon-lg"} onClick={copy} aria-label={`Copy: ${name}`}
          className={quiet ? "hover:bg-border" : "text-[#b9d3c7] hover:bg-pine hover:text-background"}
        >
          {copied === "yes" ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </div>
      <p role="status" className={cn(copied === "no" ? "mt-1 text-sm" : "sr-only")}>
        {copied === "yes" ? "Copied" : copied === "no" ? "The browser blocked copying. Select the command instead." : ""}
      </p>
    </div>
  );
}

function Fields({ ids, values, className }: { ids: readonly FieldId[]; values: Values; className?: string }) {
  return (
    <div className={cn("grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-4", className)}>
      {FIELDS.filter((f) => ids.includes(f.id)).map((f) => (
        <label key={f.id} className="flex flex-col gap-1 text-sm">
          {f.label}
          <input
            id={`field-${f.id}`} value={values[f.id] ?? ""} placeholder={f.example}
            onChange={(e) => saveValues({ ...values, [f.id]: e.target.value } as Record<string, string>)}
            inputMode={f.id === "count" ? "numeric" : undefined}
            autoComplete="off" autoCapitalize="off" spellCheck={false}
            className="h-10 w-full rounded-md border border-pine bg-background px-3 font-mono text-base placeholder:text-muted-foreground"
          />
        </label>
      ))}
    </div>
  );
}

/* ---------- situations ---------- */

/** Every situation at a glance. While searching, each one also says when it applies. */
function Overview({ groups, query }: { groups: typeof GUIDES; query: string }) {
  if (query)
    return (
      <ul className="divide-y border-t-4 border-pine">
        {rankGuides(query).map(({ group, guide }) => (
          <li key={guide.id}>
            <a href={`#${guide.id}`} className="group grid gap-x-12 py-4 text-base leading-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
              <span>
                <span className="block font-extrabold underline-offset-4 group-hover:underline">{guide.title}</span>
                <span className="block max-w-[64ch]"><Inline text={guide.when} /></span>
              </span>
              <span className="text-sm leading-6 text-muted-foreground lg:text-right">{group}</span>
            </a>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="gap-x-12 md:columns-2 xl:columns-3">
      {groups.map((g) => (
        <section key={g.title} className="mb-12 break-inside-avoid">
          <h2 className="border-t-4 border-pine pt-3 pb-1 text-base font-extrabold">{g.title}</h2>
          <ul className="divide-y">
            {g.items.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`} className="-mx-2 block rounded-md px-2 py-2.5 text-base leading-6 hover:bg-signal">{item.title}</a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The list beside an open situation. */
function Index({ groups, current }: { groups: typeof GUIDES; current: string }) {
  const here = useRef<HTMLAnchorElement>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    // Keep the open one in view, without moving the page.
    const [a, nav] = [here.current, box.current];
    if (!a || !nav) return;
    const [top, bottom] = [a.offsetTop, a.offsetTop + a.offsetHeight];
    if (top < nav.scrollTop || bottom > nav.scrollTop + nav.clientHeight) nav.scrollTop = top - nav.clientHeight / 3;
  }, [current]);
  return (
    <nav ref={box} aria-label="Situations" className="relative sticky top-0 max-h-dvh self-start overflow-y-auto py-8 pr-4 max-lg:hidden">
      <a href="#" onClick={(e) => { e.preventDefault(); location.hash = ""; }} className="mb-6 flex items-center gap-2 font-extrabold underline-offset-4 hover:underline">
        <ArrowLeftIcon className="size-4" /> Overview
      </a>
      {groups.map((g) => (
        <section key={g.title} className="mb-6">
          <h2 className="mb-1 pl-3 text-sm font-extrabold">{g.title}</h2>
          <ul>
            {g.items.map((item) => (
              <li key={item.id}>
                <a
                  ref={item.id === current ? here : undefined} href={`#${item.id}`} aria-current={item.id === current ? "true" : undefined}
                  className={cn("block rounded-md px-3 py-1.5 text-sm leading-5", item.id === current ? "bg-pine font-extrabold text-background" : "hover:bg-mist")}
                >
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function Step({ step, values }: { step: GuideStep; values: Values }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <p className="max-w-[64ch] text-base leading-6"><Inline text={step.text} /></p>
      {step.cmd && <Command cmd={step.cmd} name={step.text} values={values} />}
    </div>
  );
}

function Situation({ guide, values }: { guide: Guide; values: Values }) {
  const title = useRef<HTMLHeadingElement>(null);
  const group = GUIDES.find((g) => g.items.includes(guide))!;
  const used = [...guide.steps, ...(guide.cases ?? [])].flatMap((s) => fieldsOf(s.cmd ?? ""));

  useEffect(() => {
    const at = title.current!;
    at.focus({ preventScroll: true });
    const { top } = at.getBoundingClientRect();
    if (top < 0 || top > innerHeight / 3) at.closest("article")!.scrollIntoView({ behavior: "instant" });
  }, [guide]);

  return (
    <article className="min-w-0 py-8">
      <a href="#" onClick={(e) => { e.preventDefault(); location.hash = ""; }} className="mb-8 flex h-10 items-center gap-2 self-start font-extrabold underline underline-offset-4 lg:hidden">
        <ArrowLeftIcon className="size-4" /> All situations
      </a>
      <p className="text-sm text-muted-foreground">{group.title}</p>
      <h2 ref={title} tabIndex={-1} className="mt-2 max-w-[20ch] font-heading text-title font-extrabold text-balance outline-none">{guide.title}</h2>
      <p className="mt-4 max-w-[56ch] text-base leading-6"><Inline text={guide.when} /></p>

      {used.length > 0 && (
        <div className="mt-8 border-y py-4">
          <Fields ids={used} values={values} />
        </div>
      )}

      {guide.careful && (
        <p className="mt-8 max-w-[72ch] border-l-8 border-signal pl-4 text-base leading-6"><strong className="font-extrabold">Careful.</strong> <Inline text={guide.careful} /></p>
      )}

      <ol className="mt-8">
        {guide.steps.map((s, i) => (
          <li key={i} className="relative flex gap-4 pb-8 last:pb-0 sm:gap-6">
            {i < guide.steps.length - 1 && <span className="absolute top-8 bottom-0 left-3.5 w-1 bg-border" aria-hidden />}
            <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-pine text-sm font-extrabold text-background tabular-nums" aria-hidden>{i + 1}</span>
            <div className="flex min-w-0 flex-1 pt-1"><Step step={s} values={values} /></div>
          </li>
        ))}
      </ol>

      {guide.worked && (
        <p className="mt-8 bg-mist p-4 text-base leading-6"><strong className="font-extrabold">It worked if:</strong> <Inline text={guide.worked} /></p>
      )}
      {guide.practise && <Link href={guide.practise} className={cn(buttonVariants({ variant: "signal" }), "mt-8")}>Practise this <ArrowRightIcon /></Link>}

      {guide.cases && (
        <section className="mt-16">
          <h3 className="mb-6 border-t-4 border-pine pt-3 text-base font-extrabold">Other cases</h3>
          <ul className="flex flex-col gap-8">
            {guide.cases.map((s, i) => <li key={i} className="flex"><Step step={s} values={values} /></li>)}
          </ul>
        </section>
      )}
    </article>
  );
}

/* ---------- all commands ---------- */

function Row({ cheat, values }: { cheat: Cheat; values: Values }) {
  return (
    <li className="grid items-start gap-x-8 gap-y-2 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="text-base leading-6 xl:py-2">
        <p>{cheat.text}</p>
        {cheat.careful && (
          <p className="mt-1 max-w-[64ch] text-sm leading-5"><span className="bg-signal px-1 font-extrabold">Careful</span> {cheat.careful}</p>
        )}
      </div>
      <Command cmd={cheat.cmd} name={cheat.text} values={values} quiet />
    </li>
  );
}

function CommandList({ groups, values, typed, showAll, setShowAll }: {
  groups: typeof CHEATS; values: Values; typed: FieldId[]; showAll: boolean; setShowAll: (all: boolean) => void;
}) {
  const id = useId();
  /** On small screens the fields are folded away, so the commands come first. */
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => {
    const unfold = () => flushSync(() => setUnfolded(true));
    document.addEventListener("fill-in", unfold, { capture: true });
    return () => document.removeEventListener("fill-in", unfold, { capture: true });
  }, []);
  const labels = typed.map((t) => FIELDS.find((f) => f.id === t)!.label.toLowerCase());

  return (
    <div className="grid gap-x-12 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav aria-label="Kinds of command" className="sticky top-0 max-h-dvh self-start overflow-y-auto py-8 max-lg:hidden">
        <ul>
          {groups.map((g) => (
            <li key={g.title}>
              <button
                type="button" onClick={() => document.getElementById(id + g.title)?.scrollIntoView()}
                className="flex w-full justify-between gap-4 rounded-md px-3 py-1.5 text-left text-sm leading-5 hover:bg-mist"
              >
                {g.title} <span className="text-muted-foreground tabular-nums">{g.items.length}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 py-8">
        <form onSubmit={(e) => e.preventDefault()} className="mb-12 bg-mist p-4 sm:p-6">
          <h2 className="text-base font-extrabold max-lg:hidden">Fill in what you have</h2>
          <Button type="button" variant="outline" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)} className="w-full justify-between lg:hidden">
            {typed.length ? `Your details (${typed.length} filled in)` : "Fill in your branch, file and more"}
            <ChevronDownIcon className={cn(unfolded && "rotate-180")} />
          </Button>
          <Fields ids={FIELDS.map((f) => f.id)} values={values} className={cn("mt-4", !unfolded && "max-lg:hidden")} />
          {typed.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <p className="mr-2 text-sm">{showAll ? "Showing every command." : `Showing commands that use your ${labels.join(", ")}.`}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setShowAll(!showAll)}>{showAll ? "Only ones using my details" : "Show all commands"}</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => saveValues({})}>Clear details</Button>
            </div>
          )}
        </form>
        <div className="flex flex-col gap-12">
          {groups.map((g) => (
            <section key={g.title} id={id + g.title} className="scroll-mt-8">
              <h2 className="border-t-4 border-pine pt-3 pb-1 text-base font-extrabold">{g.title}</h2>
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

/* ---------- the page ---------- */

export function CheatSheet() {
  const { values } = useProgress();
  const hash = useHash();
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  const listing = hash === COMMANDS;
  const guide = guideOf(hash);
  const typed = FIELDS.filter((f) => values[f.id]?.trim()).map((f): FieldId => f.id);
  const searching = query.trim() !== "";
  const guides = searchGuides(query);
  const commands = search(query, showAll || !listing ? [] : typed);
  const count = (groups: { items: unknown[] }[]) => groups.reduce((n, g) => n + g.items.length, 0);
  const [situations, lines] = [count(guides), count(commands)];

  useEffect(() => {
    // A blank in a command was pressed: go to its field.
    const go = (e: Event) => document.getElementById(`field-${(e as CustomEvent<string>).detail}`)?.focus();
    const slash = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      box.current?.focus();
    };
    document.addEventListener("fill-in", go);
    document.addEventListener("keydown", slash);
    return () => {
      document.removeEventListener("fill-in", go);
      document.removeEventListener("keydown", slash);
    };
  }, []);

  // The overview comes back where it was left. The list of commands starts at the top.
  const spot = useRef(0);
  const shown = useRef<string | null>(null);
  const view = listing ? COMMANDS : guide ? "guide" : "overview";
  useEffect(() => {
    if (shown.current !== null && shown.current !== view && view !== "guide") window.scrollTo({ top: view === "overview" ? spot.current : 0, behavior: "instant" });
    shown.current = view;
  }, [view]);

  function type(text: string) {
    setQuery(text);
    spot.current = 0;
    // Results replace an open situation.
    if (guide) replaceHash("");
  }

  const tab = (on: boolean) =>
    cn("flex h-12 items-center gap-2 px-4 text-base font-extrabold sm:px-6", on ? "bg-background text-ink" : "text-background hover:bg-pine-line");

  return (
    <>
      <div className="bg-pine text-background">
        <div className="mx-auto max-w-[90rem] px-4 pt-12 sm:px-8">
          <div className="grid items-end gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div>
              <h1 className="font-heading text-title font-extrabold">Cheat sheet</h1>
              <p className="mt-4 max-w-[44ch] text-base leading-6">Pick what happened and follow the steps. Your own names go straight into the commands.</p>
            </div>
            <label className="relative block">
              <span className="sr-only">Search the cheat sheet</span>
              <SearchIcon className="absolute top-4 left-4 size-6 text-ink" aria-hidden />
              <input
                ref={box} type="search" value={query} onChange={(e) => type(e.target.value)} placeholder="rejected, wrong branch, password"
                className="h-14 w-full rounded-md bg-background pr-4 pl-14 text-base text-ink placeholder:text-muted-foreground focus-visible:outline-4 focus-visible:outline-signal"
              />
            </label>
          </div>
          <nav aria-label="What to show" className="mt-12 -ml-4 flex sm:ml-0">
            <a href="#" onClick={(e) => { e.preventDefault(); location.hash = ""; }} aria-current={!listing ? "page" : undefined} className={tab(!listing)}>
              Situations <span className="font-extralight tabular-nums">{situations}</span>
            </a>
            <a href={`#${COMMANDS}`} aria-current={listing ? "page" : undefined} className={tab(listing)}>
              Commands <span className="font-extralight tabular-nums">{lines}</span>
            </a>
          </nav>
        </div>
      </div>
      <p role="status" className="sr-only">{searching ? `${situations} situations and ${lines} commands match` : ""}</p>

      <div className="mx-auto min-h-[60dvh] max-w-[90rem] px-4 pb-16 sm:px-8">
        {listing ? (
          lines || typed.length ? <CommandList groups={commands} values={values} typed={typed} showAll={showAll} setShowAll={setShowAll} /> : <Nothing />
        ) : guide ? (
          <div className="grid gap-x-12 lg:grid-cols-[18rem_minmax(0,1fr)]">
            <Index groups={guides} current={guide.id} />
            <Situation key={guide.id} guide={guide} values={values} />
          </div>
        ) : situations ? (
          <div className="pt-12" onClickCapture={() => (spot.current = window.scrollY)}><Overview groups={guides} query={query.trim()} /></div>
        ) : <Nothing />}
      </div>
    </>
  );
}

const Nothing = () => <p className="pt-12 text-base">Nothing matches. Try a simpler word, such as undo or branch.</p>;
