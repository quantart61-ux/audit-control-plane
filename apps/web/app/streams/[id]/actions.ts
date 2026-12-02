"use server";
import { redirect } from "next/navigation";
import { postApproval } from "../../../lib/api";

export async function approve(streamId: string, form: FormData): Promise<void> {
  const r = await postApproval(streamId, String(form.get("operatorId") ?? ""), String(form.get("reason") ?? ""));
  const msg = r.status === 201 ? "recorded" : `refused-${r.status}`;
  redirect(`/streams/${encodeURIComponent(streamId)}?approval=${msg}`);
}
