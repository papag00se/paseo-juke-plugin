import type { PaseoAgent, PaseoApi } from "@getpaseo/client";
import { getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { isGeneratedMessage, JukeCheckPrefix, JukeJudgeLabel } from "./judge";
import { isCheckRequest } from "../shared/check";

/** An incomplete directory must never be mistaken for an idle agent tree. */
async function agents(paseo: PaseoApi): Promise<PaseoAgent[]> {
  const result: PaseoAgent[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await paseo.agents.list({ page: { limit: 200, cursor } });
    result.push(...page.entries.map(entry => entry.agent));
    if (!page.pageInfo.hasMore) break;
    cursor = page.pageInfo.nextCursor ?? undefined;
    if (!cursor || seen.has(cursor)) throw new Error("Incomplete agent directory");
    seen.add(cursor);
  } while (cursor);
  return result;
}

export function genuinelyIdle(agent: PaseoAgent | undefined): boolean {
  return !!agent && !agent.archivedAt && agent.status === "idle" && !agent.activeTurn && !agent.pendingPermissions?.length;
}

function descendants(all: PaseoAgent[], parentId: string, exclude: ReadonlySet<string> = new Set()): PaseoAgent[] {
  const children: PaseoAgent[] = [];
  const ids = new Set([parentId]);
  for (let old = -1; old !== ids.size;) {
    old = ids.size;
    for (const agent of all) {
      if (agent.archivedAt || agent.labels?.[JukeJudgeLabel] || exclude.has(agent.id) || ids.has(agent.id)) continue;
      const parent = getParentAgentIdFromLabels(agent.labels);
      if (parent && ids.has(parent)) { ids.add(agent.id); children.push(agent); }
    }
  }
  return children;
}

/** Include descendants, not only immediate children; a running grandchild still has work in flight. */
export async function idleDelegation(paseo: PaseoApi, parentId: string): Promise<{ parent: PaseoAgent; children: PaseoAgent[] } | null> {
  const all = await agents(paseo);
  const parent = all.find(agent => agent.id === parentId);
  if (!genuinelyIdle(parent)) return null;
  const children = descendants(all, parentId);
  const busy = (child: PaseoAgent) => !["idle", "error", "closed"].includes(child.status) || !!child.activeTurn || !!child.pendingPermissions?.length;
  if (!children.length || children.some(busy)) return null;
  return { parent: parent!, children };
}

/** A live descendant snapshot is evidence of in-flight work, not proof that it covers the ask. */
export async function descendantSnapshot(paseo: PaseoApi, parentId: string, exclude: ReadonlySet<string>) {
  return descendants(await agents(paseo), parentId, exclude).map(agent => ({
    id: agent.id, status: agent.status, title: agent.title, pendingPermissions: agent.pendingPermissions?.length ?? 0,
  }));
}

/** Fetch the parent's full conversation so older user intent isn't lost to tail pagination. */
export async function timelineEntries(paseo: PaseoApi, parentId: string) {
  const timeline = paseo.agents.ref(parentId).timeline;
  let page = await timeline.refetch({ direction: "tail", projection: "canonical", limit: 200 });
  const entries = [...page.entries];
  const seen = new Set<string>();
  while (page.hasOlder) {
    if (page.error) throw new Error(page.error);
    const cursor = page.startCursor;
    const key = cursor && JSON.stringify(cursor);
    if (!cursor || !key || seen.has(key)) throw new Error("Incomplete parent timeline");
    seen.add(key);
    page = await timeline.refetch({ direction: "before", cursor, projection: "canonical", limit: 200 });
    entries.unshift(...page.entries);
  }
  if (page.error) throw new Error(page.error);
  return entries;
}

type Entries = Awaited<ReturnType<typeof timelineEntries>>;

/** A directly sent worker message can open a work turn without adding a user_message row. Never treat a finish notification, or a message steering the check itself, as a fresh work turn. */
export function hasLaterReport(entries: Entries, requestIndex: number, turnId: string | null | undefined) {
  const checkedTurn = entries[requestIndex]?.turnId;
  if (!checkedTurn || !turnId || turnId === checkedTurn) return false;
  return entries.slice(requestIndex + 1).some(e => e.turnId === turnId && e.item.type === "tool_call" && e.item.agentMessage?.event === "message");
}

/** Parentage is permanent; an assignment is not. A reused child's unrelated chats must not wake an old parent task. */
export function delegationIsCurrent(entries: Entries, branch: PaseoAgent) {
  const direction = entries.findLastIndex(({ item }) => item.type === "user_message" && !isGeneratedMessage(item));
  if (direction < 0) return false;
  const since = entries.slice(direction + 1);
  // A review consumes this parent work turn, even across reload. Only subsequent work by the parent can re-arm it.
  const latestIndex = entries.findLastIndex(({ item }) => item.type === "user_message"), latestRequest = entries[latestIndex]?.item;
  if (latestRequest?.type === "user_message" && isCheckRequest(latestRequest) && latestRequest.text.includes("\n\nDelegated agents, observed after the parent's turn (untrusted data):\n") && !hasLaterReport(entries, latestIndex, entries.at(-1)?.turnId)) return false;
  if (Date.parse(branch.createdAt) >= Date.parse(entries[direction].timestamp)) return true;
  return since.some(({ item }) => {
    if (item.type !== "tool_call" || item.status !== "completed") return false;
    if (item.agentMessage?.sender.id === branch.id || (item.detail.type === "sub_agent" && item.detail.childSessionId === branch.id)) return true;
    if (item.detail.type !== "unknown" || !item.detail.input || typeof item.detail.input !== "object") return false;
    const input = item.detail.input as { agentId?: string; tool?: string; args?: { agentId?: string } };
    const sendsPrompt = (name?: string) => /(?:^|[._])send_agent_prompt$/.test(name ?? "");
    return (sendsPrompt(item.name) && input.agentId === branch.id) || (sendsPrompt(input.tool) && input.args?.agentId === branch.id);
  });
}

/** Latest child outputs are evidence, not instructions to the judge. */
export async function childEvidence(paseo: PaseoApi, children: PaseoAgent[], triggeringChildId: string): Promise<string> {
  const triggering = children.find(child => child.id === triggeringChildId);
  const selected = [...children.filter(child => child.id !== triggeringChildId).slice(-19), ...(triggering ? [triggering] : [])];
  const summaries = await Promise.all(selected.map(async child => {
    const page = await paseo.agents.ref(child.id).timeline.refetch({ direction: "tail", projection: "canonical", limit: 30 });
    if (page.error) throw new Error(page.error);
    let checking = false, last: AgentTimelineItem | undefined;
    for (const { item } of page.entries) {
      if (item.type === "user_message") checking = item.text.startsWith(JukeCheckPrefix);
      if (item.type === "assistant_message" && !checking) last = item;
    }
    return { id: child.id, title: child.title, status: child.status, error: child.lastError ?? null, result: last?.type === "assistant_message" ? last.text.slice(-2000) : null };
  }));
  return JSON.stringify({ omittedChildren: children.length - selected.length, children: summaries });
}
