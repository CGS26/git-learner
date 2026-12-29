import { TagIcon } from "lucide-react";
import { ancestors, currentBranch, headId, newestFirst, short, subject, visibleTips } from "@/lib/git/repo";
import type { Repo } from "@/lib/git/types";
import { cn } from "@/lib/utils";

const ROW = 40;
const LANE = 24;
const PAD = 20;

function layout(r: Repo, showLost: boolean) {
  const live = ancestors(r, ...visibleTips(r));
  // Commits that only the reflog remembers are drawn faded.
  const everything = showLost ? ancestors(r, ...live, ...r.reflog.map((e) => e.id)) : live;
  const commits = newestFirst(r, everything);
  // Lane 0 belongs to main, so it does not jump around as other branches grow.
  const lanes: (string | null)[] = [r.branches.main ?? null];
  const at = new Map<string, { x: number; y: number }>();
  commits.forEach((c, row) => {
    let lane = lanes.indexOf(c.id);
    if (lane < 0) {
      lane = lanes.findIndex((l, i) => l === null && i > 0);
      if (lane < 0) lane = lanes.push(null) - 1;
      if (!r.branches.main && lanes[0] === null && lane === 1) lane = 0;
    }
    lanes.forEach((l, i) => l === c.id && (lanes[i] = null));
    at.set(c.id, { x: PAD + lane * LANE, y: row * ROW + ROW / 2 });
    lanes[lane] = c.parents[0] ?? null;
    for (const p of c.parents.slice(1))
      if (!lanes.includes(p)) {
        const free = lanes.findIndex((l, i) => l === null && i > 0);
        if (free < 0) lanes.push(p);
        else lanes[free] = p;
      }
  });
  const width = Math.max(0, ...[...at.values()].map((p) => p.x)) + PAD;
  return { commits, at, live, width };
}

function edge(from: { x: number; y: number }, to: { x: number; y: number }, isMerge: boolean) {
  if (from.x === to.x) return `M${from.x} ${from.y}V${to.y}`;
  const bend = ROW * 0.8;
  return isMerge
    ? `M${from.x} ${from.y}C${from.x} ${from.y + bend} ${to.x} ${from.y + ROW - bend} ${to.x} ${from.y + ROW}V${to.y}`
    : `M${from.x} ${from.y}V${to.y - ROW}C${from.x} ${to.y - ROW + bend} ${to.x} ${to.y - bend} ${to.x} ${to.y}`;
}

const label = "inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 font-mono text-xs";

function Labels({ r, id }: { r: Repo; id: string }) {
  const here = currentBranch(r);
  const names = (refs: Record<string, string>) => Object.keys(refs).filter((n) => refs[n] === id);
  return (
    <>
      {here === null && headId(r) === id && <span className={cn(label, "bg-signal font-extrabold text-ink")}>HEAD</span>}
      {names(r.branches)
        .sort((a, b) => Number(b === here) - Number(a === here))
        .map((n) => (
          <span key={n} className={cn(label, n === here ? "bg-signal font-extrabold text-ink" : "bg-pine text-background")}>
            {n === here ? `HEAD → ${n}` : n}
          </span>
        ))}
      {names(r.remoteRefs).map((n) => (
        <span key={n} className={cn(label, "border border-dashed border-pine")}>{n}</span>
      ))}
      {names(r.tags).map((n) => (
        <span key={n} className={cn(label, "border border-pine")}>
          <TagIcon className="size-3" aria-label="tag" />
          {n}
        </span>
      ))}
    </>
  );
}

export function CommitGraph({ repo, showLost = true, className }: { repo: Repo; showLost?: boolean; className?: string }) {
  const { commits, at, live, width } = layout(repo, showLost);
  if (!commits.length)
    return (
      <p className={cn("p-4 text-sm text-muted-foreground", className)}>
        {repo.initialized ? "No commits yet. They will appear here, newest on top." : "Not a repository yet."}
      </p>
    );
  const head = headId(repo);
  return (
    <div className={cn("overflow-auto", className)} tabIndex={0} role="region" aria-label="Commit graph">
      <div className="relative w-max min-w-full" style={{ height: commits.length * ROW }}>
        <svg className="absolute top-0 left-0" width={width} height={commits.length * ROW} aria-hidden>
          {commits.flatMap((c) =>
            c.parents
              .filter((p) => at.has(p))
              .map((p, i) => (
                <path
                  key={c.id + p}
                  d={edge(at.get(c.id)!, at.get(p)!, i > 0)}
                  className="fill-none stroke-pine"
                  strokeWidth={4}
                  strokeDasharray={live.has(c.id) ? undefined : "4 4"}
                  opacity={live.has(c.id) ? 1 : 0.35}
                />
              )),
          )}
          {commits.map((c) => (
            <circle
              key={c.id}
              cx={at.get(c.id)!.x}
              cy={at.get(c.id)!.y}
              r={8}
              strokeWidth={4}
              className={cn("stroke-pine", c.id === head ? "fill-signal" : "fill-background", !live.has(c.id) && "stroke-border")}
            />
          ))}
        </svg>
        <ol>
          {commits.map((c) => (
            <li
              key={c.id}
              className={cn("flex animate-arrive items-center gap-2 pr-4 text-sm whitespace-nowrap", !live.has(c.id) && "text-muted-foreground")}
              style={{ height: ROW, paddingLeft: width }}
            >
              <Labels r={repo} id={c.id} />
              <span className={cn(!live.has(c.id) && "line-through")}>{subject(c)}</span>
              {!live.has(c.id) && <span className="sr-only">(on no branch)</span>}
              <span className="font-mono text-xs text-muted-foreground">{short(c.id)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
