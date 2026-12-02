// Server-side calls to apps/api over HTTP (the web app never imports the API or the database).
const API = process.env["API_URL"] ?? "http://127.0.0.1:3000";

export interface StreamSummary { streamId: string; breakerState: string; integrity: string; headSeqId: string; parentStreamId: string | null }
export interface Approval { id: string; trippedSeqId: string; operatorId: string; reason: string; approvedAt: string }
export interface Status extends StreamSummary { headHash: string; trippedSeqId: string | null; lastVerifiedAt: string | null; approvals: Approval[] }
export interface Entry { seqId: string; eventKind: string | null; entryHash: string; wallUtc: string | null; event: unknown }

async function get<T>(path: string): Promise<T | null> {
  const r = await fetch(`${API}${path}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`API ${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

export const listStreams = async () => (await get<{ streams: StreamSummary[] }>("/v1/streams"))?.streams ?? [];
export const getStatus = (id: string) => get<Status>(`/v1/streams/${encodeURIComponent(id)}/status`);
export const getEntries = (id: string, afterSeq: string) =>
  get<{ entries: Entry[]; nextAfterSeq: string | null }>(`/v1/streams/${encodeURIComponent(id)}/entries?afterSeq=${afterSeq}&limit=50`);

export async function postApproval(id: string, operatorId: string, reason: string): Promise<{ status: number; body: unknown }> {
  const r = await fetch(`${API}/v1/streams/${encodeURIComponent(id)}/approvals`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operatorId, reason }), cache: "no-store",
  });
  return { status: r.status, body: await r.json() };
}
