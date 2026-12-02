import { listStreams } from "../lib/api";
import { Badge } from "./badge";

export const dynamic = "force-dynamic";

export default async function Home() {
  const streams = await listStreams();
  return (
    <main>
      <h1 className="mb-4 text-xl font-semibold">Streams</h1>
      {streams.length === 0 ? <p className="text-zinc-500">No stream ingested yet.</p> : (
        <table className="w-full text-sm">
          <thead className="text-left text-zinc-500"><tr><th className="py-2">Stream</th><th>Breaker</th><th>Integrity</th><th>Head seq</th><th>Parent</th></tr></thead>
          <tbody>
            {streams.map((s) => (
              <tr key={s.streamId} className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="py-2"><a className="font-mono underline" href={`/streams/${encodeURIComponent(s.streamId)}`}>{s.streamId}</a></td>
                <td><Badge value={s.breakerState} /></td>
                <td><Badge value={s.integrity} /></td>
                <td className="font-mono">{s.headSeqId}</td>
                <td className="font-mono">{s.parentStreamId ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
