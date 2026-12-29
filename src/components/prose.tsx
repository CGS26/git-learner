import { cn } from "@/lib/utils";

/** Course text: blank lines split paragraphs, backticks mark code. */
export function Prose({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-4 text-base leading-6", className)}>
      {text.split("\n\n").map((paragraph, i) => (
        <p key={i}>
          <Inline text={paragraph} />
        </p>
      ))}
    </div>
  );
}

export function Inline({ text }: { text: string }) {
  return text.split("`").map((part, i) =>
    i % 2 ? (
      <code key={i} className="rounded-sm bg-mist px-1 py-0.5 font-mono text-sm text-ink [overflow-wrap:anywhere]">
        {part}
      </code>
    ) : (
      part
    ),
  );
}
