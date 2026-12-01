import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRpc, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { z } from "zod";
import { checkReplyRow, identifyReply } from "../shared/check";

/** Match the new streaming envelope and older, unmarked completed verdicts. An ordinary JSON reply isn't a verdict just because it has a decision field. */
function readDecision(text: string): unknown {
  try { return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")).decision; } catch { return undefined; }
}
export function checkCandidate(text: string, streaming: boolean) {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "");
  if (/^\{\s*"jukeCheckId"\s*:/.test(body)) return true;
  if (streaming || !body.startsWith("{")) return false;
  const decision = readDecision(body);
  return decision === "continue" || decision === "leave-alone";
}

export function CheckReply({ agentId, timestamp, item, theme }: PluginTimelineItemProps<z.infer<typeof checkReplyRow>>) {
  const identify = useRpc(identifyReply);
  const { text, messageId, streaming } = item.data;
  const at = timestamp.getTime(), key = `${agentId}/${messageId ?? at}`;
  const [confirmed, setConfirmed] = useState<{ key: string; check: boolean }>();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (streaming) return;
    let current = true;
    identify({ agentId, messageId, timestamp: at }).then(({ check }) => { if (current) setConfirmed({ key, check }); }, () => { if (current) setConfirmed({ key, check: false }); });
    return () => { current = false; };
  }, [identify, agentId, messageId, at, key, streaming]);
  const muted = { color: theme.colors.foregroundMuted };
  if (streaming || confirmed?.key !== key) return <Text style={muted}>{streaming ? "Juke is checking…" : "Loading reply…"}</Text>;
  const original = <Text selectable style={{ color: theme.colors.foreground }}>{text}</Text>;
  if (!confirmed.check) return original;
  const decision = readDecision(text);
  const summary = decision === "leave-alone" ? "Juke checked · no follow-up requested" : decision === "continue" ? "Juke checked · follow-up requested" : "Juke check";
  return <View><Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(v => !v)}><Text style={muted}>{summary} · {expanded ? "Hide details" : "Details"}</Text></Pressable>{expanded ? original : null}</View>;
}
