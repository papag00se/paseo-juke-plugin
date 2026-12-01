import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const JukeCheckPrefix = "[Juke self-check]";
const marker = /^\[Juke self-check\] ([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\n/i;
export function isCheckRequest(item: { text: string; messageId?: string; clientMessageId?: string }) {
  const id = item.text.match(marker)?.[1];
  return !!id && [item.messageId, item.clientMessageId].includes(`juke-self-check:${id}`);
}
export const checkReplyRow = z.object({ text: z.string(), messageId: z.string().optional(), streaming: z.boolean() });
export const identifyReply = defineRpc({ name: "juke.check.identify", input: z.object({ agentId: z.string(), messageId: z.string().optional(), timestamp: z.number() }), output: z.object({ check: z.boolean() }) });
