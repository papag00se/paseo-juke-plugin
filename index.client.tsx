import type { PluginClientContext } from "@getpaseo/plugin/client";
import { CheckReply, checkCandidate } from "./client/check";
import { checkReplyRow, isCheckRequest } from "./shared/check";
import { NudgeItem, PauseItem } from "./client/nudge";
import { JukeSettings } from "./client/settings";
import { nudgeRowSchema, pauseAgent, pauseRowSchema, resumeAgent } from "./shared/nudge";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({ id: "settings", title: "Settings", icon: "Settings", Component: JukeSettings });
  client.addCommandCenterItem({ id: "settings", title: "Juke settings", icon: "Settings", context: "global", onSelect: ({ openSettings }) => openSettings("settings") });
  client.addTimelineTransformer({ id: "check-request", query: { itemType: "user_message" }, transform: ({ item }) => isCheckRequest(item) ? { items: [] } : undefined });
  const verdictIds = new Set<string>(); // Keep later fragments of the same streaming reply out of normal chat.
  client.addTimelineTransformer({ id: "check-reply", query: { itemType: "assistant_message" }, transform: ({ item, phase }) => {
    if (!(item.messageId && verdictIds.has(item.messageId)) && !checkCandidate(item.text, phase === "streaming")) return;
    if (item.messageId) {
      verdictIds.add(item.messageId);
      if (verdictIds.size > 512) verdictIds.delete(verdictIds.values().next().value!);
    }
    return { items: [{ type: "plugin", kind: "check-reply", version: 1, data: { text: item.text, ...(item.messageId ? { messageId: item.messageId } : {}), streaming: phase === "streaming" } }] };
  } });
  client.addTimelineRenderer({ kind: "check-reply", version: 1, schema: checkReplyRow, Component: CheckReply });
  client.addTimelineRenderer({ kind: "nudge", version: 1, schema: nudgeRowSchema, Component: NudgeItem });
  client.addTimelineRenderer({ kind: "pause", version: 1, schema: pauseRowSchema, Component: PauseItem });
  client.addSlashCommand({
    name: "juke-pause", description: "Stop Juke from nudging this agent", argumentHint: "", context: "agent",
    async onSubmit({ agent, rpc }) { await rpc(pauseAgent, { agentId: agent.id }); },
  });
  client.addSlashCommand({
    name: "juke-resume", description: "Let Juke nudge this agent again", argumentHint: "", context: "agent",
    async onSubmit({ agent, rpc }) { await rpc(resumeAgent, { agentId: agent.id }); },
  });
  return () => {};
}
