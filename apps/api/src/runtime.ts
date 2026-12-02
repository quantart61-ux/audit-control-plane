// Production adapters shared by the API and the worker.
import type { Alert, AlertBus, Clock, IdGenerator } from "@acp/application";
import type { Sha256HexFn } from "@acp/domain";
import { createHash, randomUUID } from "node:crypto";

export const nodeSha256: Sha256HexFn = (chunks) => {
  const h = createHash("sha256");
  for (const c of chunks) h.update(c);
  return h.digest("hex");
};
export const systemClock: Clock = { now: () => new Date().toISOString() };
export const uuidIds: IdGenerator = { newId: () => randomUUID() };

/** Alerts as one structured JSON line on stderr (collected by the container runtime). */
export const logAlerts: AlertBus = {
  publish: async (a: Alert) => {
    process.stderr.write(JSON.stringify({ level: "alert", ...a, seqId: a.seqId?.toString() ?? null, at: new Date().toISOString() }) + "\n");
  },
};

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`${name} is required`);
  return v;
}
