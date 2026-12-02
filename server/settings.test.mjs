import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); }
  catch (error) { if (specifier.startsWith(".") && !/\.[a-z]+$/.test(specifier)) return next(`${specifier}.ts`, context); throw error; }
} });
const { default: contribute } = await import("../index.server.ts");
const { DefaultJudgePrompt, JudgePromptLimit } = await import("../shared/prompt.ts");
const { JukeIds } = await import("../shared/jukes.ts");
const wait = () => new Promise(resolve => setTimeout(resolve, 25));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const continuation = (pattern = "announced-then-stopped", extra = {}) => ({ decision: "continue", pattern, rationale: "Work remains", followUp: "Finish the requested work.", ...extra });

function setup(t, overrides = {}, { preparation, timelineError, parent, labels, model } = {}) {
  const home = process.env.PASEO_HOME = mkdtempSync(join(tmpdir(), "juke-self-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const hooks = new Map(), handlers = new Map(), checks = [], nudges = [], rows = [], errors = [], timeline = [];
  const agent = { id: "subject", workspaceId: "w", provider: "test", model: model ?? "model", status: "idle", labels: { ...(parent ? { "paseo.parent-agent-id": parent } : {}), ...labels } };
  if (labels) { mkdirSync(join(home, "plugin-data")); writeFileSync(join(home, "plugin-data/juke-profiles.json"), JSON.stringify({ labels: { "paseo-role-orchestrator.role-id": { selected: "same-session:strict" } } })); }
  let state, schema, sequence = 0, turnId, listener;
  t.mock.method(console, "log", () => {}); t.mock.method(console, "error", (...args) => errors.push(args));
  const handle = { refresh: async () => { if (preparation) await preparation.promise; return { agent }; },
    send: async (text, options) => {
      if (!text.startsWith("[Juke self-check]")) { nudges.push(text); return; }
      checks.push(text); timeline.push({ type: "user_message", text, messageId: options.messageId }); start();
    }, timeline: { refetch: async () => { if (timelineError) throw Error("history unavailable"); return { entries: timeline.map(item => ({ item })), hasOlder: false }; }, append: async row => { rows.push(row); } } };
  // No workspace-agent creation, judge run, archive or permission mock: none is needed.
  const ctx = { paseo: { agents: { ref: id => { assert.equal(id, agent.id); return handle; }, list: async () => ({ entries: [{ agent }], pageInfo: { hasMore: false } }) } } };
  const server = { registerSettings(def) { schema = def.schema; assert.equal(def.scope, "host"); state = { status: "ready", values: schema.parse({ nudgeDelaySeconds: 0, ...overrides }), revision: "initial" }; return { read: async () => state, subscribe: cb => { listener = cb; return () => {}; } }; },
    on(name, callback) { hooks.set(name, callback); return () => hooks.delete(name); }, handle(contract, cb) { handlers.set(contract.name, cb); } };
  const stop = contribute(server); t.after(stop);
  function start() { agent.status = "running"; turnId = String(++sequence); hooks.get("agent.turn_started")?.({ agent, turnId }, ctx); }
  async function end() { agent.status = "idle"; hooks.get("agent.turn_ended")?.({ agent, turnId, outcome: { kind: "completed" }, timeline: [] }, ctx); await wait(); }
  return { agent, schema, checks, nudges, rows, errors, stop, timeline, home, end,
    set(patch) { state = { ...state, values: { ...state.values, ...patch }, revision: JSON.stringify(patch) }; listener(state); },
    rpc(name) { return handlers.get(name)({ agentId: agent.id }, ctx); },
    async work(text = "Finish the work.") { start(); timeline.push({ type: "user_message", text }, { type: "assistant_message", text: "I will finish." }); await end(); },
    async reply(result = continuation()) { timeline.push({ type: "assistant_message", text: typeof result === "string" ? result : JSON.stringify(result) }); await end(); },
    async followUp() { start(); timeline.push({ type: "user_message", text: nudges.at(-1) }, { type: "assistant_message", text: "I'll do it." }); await end(); } };
}

test("a completed turn gets exactly one visible verdict request, not another judge, and only an allowed verdict gets a nudge", async t => {
  const h = setup(t, { judgeProvider: "old", judgeModel: "unused" });
  assert.deepEqual(h.schema.parse({}), { enabled: true, judgePrompt: DefaultJudgePrompt, checkSubagents: false, disabledJukes: [], nudgeDelaySeconds: 15, pauseAutoResume: true, pauseAutoResumeMinutes: 5 });
  await h.work(); assert.equal(h.checks.length, 1); assert.equal(h.nudges.length, 0);
  await h.reply(); await h.end(); assert.equal(h.checks.length, 1); assert.equal(h.nudges.length, 1); assert.match(h.nudges[0], /^\[Juke assessment\] Finish the requested work/);
  for (let n = 0; n < 2; n++) { await h.followUp(); await h.reply(); }
  await h.followUp(); assert.equal(h.checks.length, 3); assert.equal(h.nudges.length, 3);
  await h.work("new request"); await h.reply({ decision: "leave-alone" }); assert.equal(h.checks.length, 4); assert.equal(h.nudges.length, 3);
});

test("every disabled finding is blocked; enabled findings still work; disabling all skips the check", async t => {
  const h = setup(t);
  for (const id of JukeIds) {
    h.set({ disabledJukes: [id] }); await h.work(); const count = h.nudges.length;
    assert.doesNotMatch(h.checks.at(-1), new RegExp(`^\\d+\\. ${id}:`, "m"));
    assert.ok(h.checks.at(-1).includes(`${id} (turned off)`)); await h.reply(continuation(id)); assert.equal(h.nudges.length, count);
    await h.work(); await h.reply(continuation(JukeIds.find(j => j !== id))); assert.equal(h.nudges.length, count + 1);
  }
  const count = h.checks.length; h.set({ disabledJukes: JukeIds }); await h.work(); assert.equal(h.checks.length, count);
  assert.ok(h.schema.safeParse({ disabledJukes: ["retired-check"] }).success);
});

test("saved prompt and older requests survive; a settings change invalidates in-flight checks even if toggled back", async t => {
  const h = setup(t, { judgePrompt: "Custom {{checks}} {{allowedNote}} {{patterns}}" });
  h.timeline.push({ type: "user_message", text: "Never publish this project." }); await h.work();
  const text = h.checks[0]; assert.match(text, /Custom 1\./); assert.match(text, /Never publish/); assert.doesNotMatch(text, /\{\{checks\}\}/);
  assert.ok(!h.schema.safeParse({ judgePrompt: " " }).success); assert.ok(!h.schema.safeParse({ judgePrompt: "x".repeat(JudgePromptLimit + 1) }).success);
  h.set({ judgePrompt: "Changed" }); await h.reply(); assert.equal(h.nudges.length, 0);
  await h.work(); assert.match(h.checks[1], /Changed/); h.set({ enabled: false }); h.set({ enabled: true }); await h.reply(); assert.equal(h.nudges.length, 0);
  h.set({ enabled: false }); await h.work(); assert.equal(h.checks.length, 2);
});

test("a concurrent human turn supersedes the check; neither unrelated JSON nor an orphan check can nudge", async t => {
  const h = setup(t); await h.work(); await h.work("Actually, hold off."); assert.equal(h.checks.length, 2);
  h.timeline.push({ type: "user_message", text: h.checks[0] }); await h.reply(); assert.equal(h.nudges.length, 0); assert.equal(h.checks.length, 2);
  h.stop(); await h.reply(); assert.equal(h.nudges.length, 0);
});

test("no action on a tool-using or malformed verdict", async t => {
  const h = setup(t); await h.work(); h.timeline.push({ type: "tool_call", name: "read" }); await h.reply(); await h.work(); await h.reply(`Here is an example, not my decision: ${JSON.stringify(continuation())}`);
  assert.deepEqual(h.nudges, []); assert.equal(h.checks.length, 2);
});

test("pausing, Send now, Cancel and later user activity suppress or deliver the exact delayed nudge", async t => {
  const h = setup(t, { pauseAutoResume: false, nudgeDelaySeconds: 1 });
  const work = async () => { await h.work(); await new Promise(resolve => setTimeout(resolve, 1050)); };
  await h.work("superseded"); assert.equal(h.checks.length, 0); await work(); assert.equal(h.checks.length, 1); await h.reply(); assert.deepEqual(h.rows.map(r => r.data.state), ["pending"]);
  assert.deepEqual(await h.rpc("juke.nudge.now"), { sent: true }); assert.equal(h.nudges.length, 1);
  await work(); await h.reply(); assert.deepEqual(await h.rpc("juke.nudge.cancel"), { canceled: true });
  await work(); await h.reply(); await h.work(); assert.equal(h.rows.at(-1).data.state, "superseded");
  await h.rpc("juke.pause"); await h.rpc("juke.resume"); await h.reply(); assert.equal(h.nudges.length, 1);
  await h.rpc("juke.pause"); const count = h.checks.length; await h.work(); assert.equal(h.checks.length, count); await h.rpc("juke.resume"); await work(); assert.equal(h.checks.length, count + 1);
});

test("a role's opt-in profile checks the whole ask and carries its ledger even with the ten checks off", async t => {
  const h = setup(t, { disabledJukes: JukeIds }, { labels: { "paseo-role-orchestrator.role-id": "selected" } }); await h.work();
  assert.match(h.checks[0], /unfinished-ask/); await h.reply(continuation("unfinished-ask", { asks: [{ item: "Verify release", status: "open" }] })); assert.match(h.nudges[0], /Verify release/);
  h.timeline.length = 0; await h.work("Continue after compaction"); assert.match(h.checks[1], /Verify release/);
});

test("failed history or disabled-during-preparation never dispatches a check", async t => {
  const failed = setup(t, {}, { timelineError: true }); await failed.work(); assert.equal(failed.checks.length, 0); assert.match(String(failed.errors[0]), /history unavailable/);
  const preparation = deferred(), h = setup(t, {}, { preparation }); await h.work(); h.set({ enabled: false }); preparation.resolve(); await wait(); assert.equal(h.checks.length, 0);
});
