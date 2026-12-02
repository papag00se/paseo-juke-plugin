import type { PluginServerContext, PluginHookContext, PluginLifecycleEvents } from "@getpaseo/plugin/server";
import { getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { randomUUID } from "node:crypto";
import { childEvidence, delegationIsCurrent, descendantSnapshot, genuinelyIdle, hasLaterReport, idleDelegation, timelineEntries } from "./server/delegation";
import { backgroundEvidence } from "./server/background";
import { AskLedgers, mergeLedger } from "./server/ask-ledgers";
import { profileFor } from "./server/profiles";
import { awaitFinishNotification, type FinishNotificationTiming } from "./server/finish-notifications";
import { isRoleOrchestrated, isRoleOrchestratorHelper } from "./server/ownership";
import { identifyReply, isCheckRequest } from "./shared/check";
import { enabledJukes, preferences } from "./shared/settings";
import { JukeIds, type JukeId } from "./shared/jukes";
import { cancelNudge, pauseAgent, resumeAgent, sendNudgeNow, type NudgeRow, type PauseRow } from "./shared/nudge";
import { NudgeQueue, PauseBook } from "./server/nudges";
import { consecutiveFollowUps, JukeCheckPrefix, JukeFollowUpPrefix, JukeJudgeLabel, judgeInstructions, MaxConsecutiveFollowUps, parseVerdict, permitsJudgeSelection, selfCheckMessage, UnfinishedAsk } from "./server/judge";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  let epoch = 0;
  const unsubscribe = settings.subscribe(() => { epoch++; });
  const stop = originalAutomaticContribution(server, async () => {
    const start = epoch, state = await settings.read();
    if (state.status !== "ready") throw new Error(`Juke settings unavailable: ${state.error}`);
    const v = state.values;
    return { enabled: v.enabled, checkSubagents: v.checkSubagents, jukes: enabledJukes(v), prompt: v.judgePrompt, revision: `${start}:${state.revision}`, nudgeDelaySeconds: v.nudgeDelaySeconds, autoResume: { enabled: v.pauseAutoResume, minutes: v.pauseAutoResumeMinutes } };
  });
  return () => { unsubscribe(); stop(); };
}

type Settings = { enabled: boolean; checkSubagents?: boolean; jukes: readonly JukeId[]; prompt?: string; revision: string; nudgeDelaySeconds: number; autoResume: { enabled: boolean; minutes: number } };
type Context = Pick<PluginHookContext, "paseo">;
type End = PluginLifecycleEvents["agent.turn_ended"];
type Delegation = { evidence: string; current: () => Promise<boolean> };
type Upstream = { parent: string | null; child: string };
type Check = { upstream: Upstream; id: string; settings: Settings; allowed: readonly string[]; generation: number; strict: boolean; delegation?: Delegation };
const defaults: Settings = { enabled: true, jukes: JukeIds, revision: "default", nudgeDelaySeconds: 15, autoResume: { enabled: true, minutes: 5 } };

export function originalAutomaticContribution(server: PluginServerContext, readSettings = async (): Promise<Settings> => defaults, options: { notificationTiming?: Partial<FinishNotificationTiming> } = {}) {
  let stopped = false;
  const ledgers = new AskLedgers(), pauses = new PauseBook();
  const nudges = new NudgeQueue({ log: (message, detail) => console.error(message, detail) });
  const generation = new Map<string, number>(), activity = new Map<string, number>();
  const pending = new Map<string, Check>(), lastEnd = new Map<string, { turnId: string | null; at: number }>();
  const bump = (map: Map<string, number>, id: string) => { const n = (map.get(id) ?? 0) + 1; map.set(id, n); return n; };
  const tick = (id: string) => generation.get(id) ?? 0;
  const waiting = new Map<string, () => void>();
  function quietUntil(id: string, deadline: number) {
    waiting.get(id)?.();
    const remaining = deadline - Date.now();
    if (remaining <= 0) return true;
    return new Promise<boolean>(resolve => {
      const finish = (quiet: boolean) => { clearTimeout(timer); waiting.delete(id); resolve(quiet); };
      const timer = setTimeout(() => finish(true), remaining);
      waiting.set(id, () => finish(false));
    });
  }
  const append = (ctx: Context, id: string, kind: "pause" | "nudge", rowId: string, data: PauseRow | NudgeRow) => ctx.paseo.agents.ref(id).timeline.append({ type: "plugin", id: rowId, kind, version: 1, data }).then(() => undefined);
  const log = (error: unknown) => console.error("[juke] same-session check failed", error);

  const reading = new Map<string, ReturnType<typeof timelineEntries>>();
  server.handle(identifyReply, async ({ agentId, messageId, timestamp }, ctx) => {
    // Several historical rows can mount together. Share the read, not a stale snapshot.
    const read = reading.get(agentId) ?? timelineEntries(ctx.paseo, agentId).finally(() => reading.delete(agentId));
    reading.set(agentId, read);
    const entries = await read;
    const matches = entries.flatMap(({ item, timestamp: at }, i) => item.type === "assistant_message" && (messageId ? item.messageId === messageId : Date.parse(at) === timestamp) ? [i] : []);
    // A human steer splits streamed assistant text into multiple rows with the SAME provider message ID.
    // Attribute those fragments to the request preceding the first, never the human message between them.
    const first = matches[0];
    const index = matches.length === 1 || (messageId && entries[first]?.turnId && matches.every(i => entries[i].turnId === entries[first].turnId)) ? first : -1;
    const request = index < 0 ? undefined : entries.slice(0, index).findLast(e => e.item.type === "user_message");
    return { check: !!request && request.turnId === entries[index].turnId && request.item.type === "user_message" && isCheckRequest(request.item) };
  });
  server.handle(cancelNudge, async ({ agentId }) => ({ canceled: await nudges.withdraw(agentId, "canceled") }));
  server.handle(sendNudgeNow, async ({ agentId }) => ({ sent: await nudges.sendNow(agentId) }));
  server.handle(pauseAgent, async ({ agentId }, ctx) => {
    pauses.pause(agentId); bump(generation, agentId); waiting.get(agentId)?.(); pending.delete(agentId);
    await nudges.withdraw(agentId, "paused");
    const { autoResume } = await readSettings();
    await append(ctx, agentId, "pause", randomUUID(), { paused: true, autoResumeMinutes: autoResume.enabled ? autoResume.minutes : null }); return {};
  });
  server.handle(resumeAgent, async ({ agentId }, ctx) => {
    const wasPaused = pauses.resume(agentId); await append(ctx, agentId, "pause", randomUUID(), { paused: false, autoResumeMinutes: null }); return { wasPaused };
  });

  async function ancestors(parent: string | null, ctx: Context, fn: (id: string) => void) {
    const seen = new Set<string>();
    while (parent && !seen.has(parent) && !stopped) {
      seen.add(parent); fn(parent);
      parent = getParentAgentIdFromLabels((await ctx.paseo.agents.ref(parent).refresh())?.agent?.labels) ?? null;
    }
  }
  const started = server.on("agent.turn_started", ({ agent }, ctx) => {
    bump(generation, agent.id); waiting.get(agent.id)?.();
    void nudges.withdraw(agent.id, "superseded").catch(log);
    const at = Date.now();
    void readSettings().then(async s => {
      pauses.noteTurnStart(agent.id, s.autoResume, at);
      await ancestors(agent.parentAgentId, ctx, id => { bump(activity, id); pauses.noteTurnStart(id, s.autoResume, at); });
    }).catch(log);
  });

  async function eligible(id: string, ctx: Context, s: Settings, strict: boolean, epoch: number, delegation?: Delegation) {
    const latest = await readSettings();
    if (latest.revision !== s.revision || !latest.enabled || pauses.isPaused(id, latest.autoResume)) return false;
    const agent = (await ctx.paseo.agents.ref(id).refresh())?.agent;
    if (!genuinelyIdle(agent) || !agent?.workspaceId || agent.labels?.[JukeJudgeLabel] || isRoleOrchestratorHelper(agent.labels)) return false;
    if (((await profileFor(agent.labels))?.profile === "strict") !== strict) return false;
    if (!strict && ((!s.checkSubagents && getParentAgentIdFromLabels(agent.labels)) || await isRoleOrchestrated(ctx.paseo, agent))) return false;
    if (delegation && !await delegation.current()) return false;
    const final = await readSettings();
    return !stopped && final.enabled && final.revision === s.revision && !pauses.isPaused(id, final.autoResume) && tick(id) === epoch;
  }

  async function assess(id: string, ctx: Context, timeline: AgentTimelineItem[], epoch: number, at: number, upstream: Upstream, delegation?: Delegation) {
    const s = await readSettings();
    if (!s.enabled || stopped || pending.has(id) || consecutiveFollowUps(timeline) >= MaxConsecutiveFollowUps) return;
    const agent = (await ctx.paseo.agents.ref(id).refresh())?.agent;
    if (!agent || !genuinelyIdle(agent)) return;
    const strict = (await profileFor(agent.labels))?.profile === "strict";
    const checks = delegation && !strict ? s.jukes.filter(j => j === "abandoned-after-delegation") : s.jukes;
    if (!strict && !checks.length) return;
    const model = agent.runtimeInfo?.model ?? agent.model;
    if (!model || !permitsJudgeSelection(`${agent.provider}/${model}`, model)) return;
    if (!await eligible(id, ctx, s, strict, epoch, delegation)) return;
    if (!await quietUntil(id, Math.max(at, lastEnd.get(id)?.at ?? 0) + s.nudgeDelaySeconds * 1000) || tick(id) !== epoch || stopped) return "superseded";
    const descendants = await descendantSnapshot(ctx.paseo, id, new Set()).catch(() => null);
    const background = await backgroundEvidence([id, ...(descendants ?? []).map(d => d.id)], at);
    await ledgers.load();
    const check: Check = { upstream, id: randomUUID(), settings: s, generation: epoch, strict, allowed: strict ? [...checks, UnfinishedAsk] : checks, delegation };
    const instructions = judgeInstructions(checks, s.prompt, s.jukes, strict ? "strict" : "default");
    const message = selfCheckMessage(check.id, instructions, timeline, ledgers.get(id), delegation?.evidence, `Live descendants (status is not proof of coverage): ${JSON.stringify(descendants ?? "unavailable")}${background ? `\n${background}` : ""}`);
    if (!await eligible(id, ctx, s, strict, epoch, delegation) || pending.has(id)) return;
    pending.set(id, check); // Register before send: the turn can start before the RPC returns.
    try { await ctx.paseo.agents.ref(id).send(message, { messageId: `juke-self-check:${check.id}` }); return true; }
    catch (error) { if (pending.get(id) === check) pending.delete(id); throw error; }
  }

  async function verdict(id: string, ctx: Context, timeline: AgentTimelineItem[], index: number, epoch: number) {
    const check = pending.get(id), request = timeline[index];
    // An orphan check (reload), a stale reply, or someone pasting a verdict never authorizes a nudge.
    if (!check || request.type !== "user_message" || !request.text.startsWith(`${JukeCheckPrefix} ${check.id}\n`)) return;
    pending.delete(id);
    const current = () => eligible(id, ctx, check.settings, check.strict, epoch, check.delegation);
    if (epoch !== check.generation + 1 || !await current()) return;
    const tail = timeline.slice(index + 1);
    const reply = tail.findLast(item => item.type === "assistant_message");
    const result = reply?.type === "assistant_message" && !tail.some(item => item.type === "tool_call") ? parseVerdict(reply.text, true) : null;
    if (!result) { console.warn("[juke] completion unconfirmed: no usable verdict; no continuation sent", { agentId: id }); return; }
    const ledger = mergeLedger(ledgers.get(id), result.asks);
    await ledgers.put(id, ledger);
    console.log("[juke] same-session verdict", { agentId: id, decision: result.decision, pattern: result.pattern });
    if (result.decision !== "continue" || !result.followUp || !check.allowed.includes(result.pattern) || !await current()) return;
    const followUp = result.followUp, rowId = randomUUID();
    const open = ledger.filter(a => a.status === "open").slice(0, 20).map(a => `- ${a.item}`).join("\n");
    await nudges.enqueue({ agentId: id, pattern: result.pattern, followUp, delayMs: check.settings.nudgeDelaySeconds * 1000,
      publish: data => append(ctx, id, "nudge", rowId, data), stillCurrent: current,
      deliver: () => ctx.paseo.agents.ref(id).send(`${JukeFollowUpPrefix} ${followUp}${open ? `\n\nOpen items:\n${open}` : ""}\n\nContinue only work the user authorized. If truly blocked, ask one specific question.`),
    });
  }

  async function reviewParent(id: string, child: string, ctx: Context, at: number, upstream: Upstream) {
    const version = bump(activity, id), epoch = tick(id);
    const tree = await idleDelegation(ctx.paseo, id);
    if (!tree) return;
    const stale = () => stopped || activity.get(id) !== version;
    if (!await awaitFinishNotification({ callerId: id, childIds: () => tree.children.map(c => c.id), superseded: () => stale() || tick(id) !== epoch, timing: options.notificationTiming })) return;
    const branch = tree.children.find(c => c.id === child);
    const history = await timelineEntries(ctx.paseo, id);
    if (!branch || !delegationIsCurrent(history, branch)) return "unrelated"; // Do not forward an unrelated completion to the grandparent either.
    const evidence = await childEvidence(ctx.paseo, tree.children, child);
    return assess(id, ctx, history.map(e => e.item), epoch, at, upstream, { evidence, current: async () => {
      if (stale()) return false;
      const now = await idleDelegation(ctx.paseo, id);
      return !!now && now.children.length === tree.children.length && now.children.every(c => tree.children.some(old => old.id === c.id));
    } });
  }

  // Walk upward only after a child's own self-check settles: that visible turn makes
  // the child temporarily busy. Concurrent reviews otherwise lose the grandparent.
  async function reviewAncestors({ parent, child }: Upstream, ctx: Context, at: number) {
    const seen = new Set<string>([child]);
    while (parent && !stopped && !seen.has(parent)) {
      seen.add(parent);
      const next = getParentAgentIdFromLabels((await ctx.paseo.agents.ref(parent).refresh())?.agent?.labels) ?? null;
      if (await reviewParent(parent, child, ctx, at, { parent: next, child: parent })) return;
      child = parent; parent = next;
    }
  }

  async function onEnd(event: End, ctx: Context, epoch: number, at: number) {
    const { id, parentAgentId } = event.agent;
    const check = pending.get(id);
    if (event.outcome.kind === "canceled") { pending.delete(id); return; }
    if (!(await readSettings()).enabled || stopped) { pending.delete(id); return; }
    const subject = (await ctx.paseo.agents.ref(id).refresh())?.agent;
    if (!subject || subject.labels?.[JukeJudgeLabel] || isRoleOrchestratorHelper(subject.labels)) return;
    const entries = await timelineEntries(ctx.paseo, id);
    const timeline = entries.map(e => e.item);
    if (stopped || epoch !== tick(id)) return;
    const index = timeline.findLastIndex(item => item.type === "user_message"), request = timeline[index];
    if (request?.type === "user_message" && request.text.startsWith(JukeCheckPrefix) && !hasLaterReport(entries, index, event.turnId)) {
      if (event.outcome.kind === "completed") {
        await verdict(id, ctx, timeline, index, epoch);
        if (check && request.text.startsWith(`${JukeCheckPrefix} ${check.id}\n`) && epoch === check.generation + 1) await reviewAncestors(check.upstream, ctx, at);
      } else pending.delete(id);
      return; // Including after reload: never assess an assessment or wake a parent for it.
    }
    if (check && pending.get(id) === check) {
      // A delayed duplicate completion can arrive before the check has started.
      if (epoch === check.generation) return;
      pending.delete(id);
      // A steer can share the check's turn ID. Discard its verdict; only assess a distinct answer to the new direction, never the second half of the same streamed verdict.
      if (epoch === check.generation + 1) {
        const ownedIndex = entries.findLastIndex(e => e.turnId === event.turnId && e.item.type === "user_message" && isCheckRequest(e.item) && e.item.text.startsWith(`${JukeCheckPrefix} ${check.id}\n`));
        const last = entries.slice(index + 1).findLast(e => e.turnId === event.turnId && e.item.type === "assistant_message")?.item;
        if (!event.turnId || ownedIndex < 0 || index <= ownedIndex || last?.type !== "assistant_message" || !last.messageId || entries.slice(ownedIndex + 1, index).some(e => e.item.type === "assistant_message" && e.item.messageId === last.messageId)) return;
      }
    }
    const upstream = { parent: parentAgentId, child: id };
    if (event.outcome.kind === "completed" && await assess(id, ctx, timeline, epoch, at, upstream)) return;
    await reviewAncestors(upstream, ctx, at);
  }
  const ended = server.on("agent.turn_ended", (event, ctx) => {
    const id = event.agent.id;
    pauses.noteTurnEnd(id);
    if (event.agent.parentAgentId) void ancestors(event.agent.parentAgentId, ctx, parent => pauses.noteTurnEnd(parent)).catch(log);
    if (event.turnId && lastEnd.get(id)?.turnId === event.turnId) return;
    const at = Date.now();
    lastEnd.set(id, { turnId: event.turnId, at });
    void onEnd(event, ctx, tick(id), at).catch(log);
  });
  const closed = server.on("agent.closed", ({ agent }) => { bump(generation, agent.id); waiting.get(agent.id)?.(); pending.delete(agent.id); void nudges.withdraw(agent.id, "superseded").catch(log); });
  return () => { stopped = true; for (const cancel of waiting.values()) cancel(); pending.clear(); void nudges.clear(); started(); ended(); closed(); };
}
