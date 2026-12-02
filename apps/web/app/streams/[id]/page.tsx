import { notFound } from "next/navigation";
import { getEntries, getStatus } from "../../../lib/api";
import { describeValue, NOT_UNLOCKED_NOTICE, shortHash } from "../../../lib/view";
import { Badge } from "../../badge";
import { approve } from "./actions";

export const dynamic = "force-dynamic";

const TOKEN = {
  nonfinite: "rounded bg-fuchsia-100 px-1 font-semibold text-fuchsia-900 dark:bg-fuchsia-900/40 dark:text-fuchsia-200",
  string: "text-sky-800 dark:text-sky-300",
  int: "text-zinc-900 dark:text-zinc-100",
  plain: "text-zinc-700 dark:text-zinc-300",
} as const;

export default async function StreamPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ after?: string; approval?: string }>;
}) {
  const { id } = await params;
  const { after = "-1", approval } = await searchParams;
  const [status, page] = await Promise.all([getStatus(id), getEntries(id, /^-?\d{1,19}$/.test(after) ? after : "-1")]);
  if (status === null || page === null) notFound();
  const tripped = status.breakerState === "TRIPPED";
  return (
    <main className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="font-mono text-xl font-semibold">{status.streamId}</h1>
        <div>Breaker <Badge value={status.breakerState} large /></div>
        <div>Integrity <Badge value={status.integrity} large /></div>
        <div className="text-sm text-zinc-500">head seq {status.headSeqId} · {shortHash(status.headHash)}
          {status.parentStreamId ? ` · parent ${status.parentStreamId}` : ""}
          {status.lastVerifiedAt ? ` · verified ${status.lastVerifiedAt}` : " · not verified yet"}</div>
      </div>

      <section aria-labelledby="ledger" className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
        <p id="ledger-notice" role="note" className="mb-3 font-semibold text-amber-900 dark:text-amber-200">{NOT_UNLOCKED_NOTICE}</p>
        <h2 id="ledger" className="mb-2 font-semibold">Recovery approval</h2>
        {approval ? <p className="mb-2 text-sm">Last request: {approval}</p> : null}
        <form action={approve.bind(null, status.streamId)} className="flex flex-wrap gap-2">
          <input name="operatorId" required maxLength={200} placeholder="operator" disabled={!tripped} className="rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700" />
          <input name="reason" required maxLength={2000} placeholder="reason" disabled={!tripped} className="min-w-64 flex-1 rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700" />
          <button type="submit" disabled={!tripped} className="rounded bg-zinc-900 px-3 py-1 text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900">Record approval</button>
        </form>
        {!tripped ? <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Enabled only when the breaker is TRIPPED.</p> : null}
        {status.approvals.length > 0 ? (
          <ul className="mt-3 space-y-1 text-sm">
            {status.approvals.map((a) => <li key={a.id} className="font-mono">{a.approvedAt} · {a.operatorId} · seq {a.trippedSeqId} · {a.reason}</li>)}
          </ul>
        ) : null}
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Events</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-zinc-500"><tr><th className="py-2">seq</th><th>kind</th><th>entry_hash</th><th>wall_utc</th><th>event</th></tr></thead>
          <tbody>
            {page.entries.map((e) => (
              <tr key={e.seqId} className="border-t border-zinc-200 align-top dark:border-zinc-800">
                <td className="py-1.5 font-mono">{e.seqId}</td>
                <td className="font-mono">{e.eventKind ?? "—"}</td>
                <td className="font-mono">{shortHash(e.entryHash)}</td>
                <td className="font-mono text-xs">{e.wallUtc ?? "—"}</td>
                <td className="font-mono text-xs">
                  {describeValue(e.event).filter((t) => t.path !== "kind").map((t, i) => (
                    <span key={i} className="mr-2 inline-block">
                      {t.path ? <span className="text-zinc-500">{t.path}=</span> : null}
                      <span data-token={t.kind} className={TOKEN[t.kind]}>{t.kind === "nonfinite" ? `$nf:${t.text}` : t.text}</span>
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {page.nextAfterSeq ? <a className="mt-3 inline-block underline" href={`?after=${page.nextAfterSeq}`}>Next page</a> : null}
      </section>
    </main>
  );
}
