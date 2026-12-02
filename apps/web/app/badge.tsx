import { stateTone } from "../lib/view";

const TONE = {
  ok: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  bad: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200",
  muted: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
} as const;

export function Badge({ value, large = false }: { value: string; large?: boolean }) {
  return (
    <span data-state={value} className={`inline-block rounded-md font-mono font-semibold ${large ? "px-3 py-1.5 text-lg" : "px-2 py-0.5 text-xs"} ${TONE[stateTone(value)]}`}>
      {value}
    </span>
  );
}
