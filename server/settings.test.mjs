import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setImmediate } from "node:timers/promises";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); }
  catch (error) {
    if (specifier.startsWith(".") && !/\.[a-z]+$/.test(specifier)) return next(`${specifier}.ts`, context);
    throw error;
  }
} });
const { default: contribute } = await import("../index.server.ts");
const { DefaultJudgePrompt, JudgePromptLimit } = await import("../shared/prompt.ts");
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
// Session writes are intentionally asynchronous; wait for the process to drain them before cleanup.
const testHomes = new Set();
process.once("exit", () => { for (const home of testHomes) rmSync(home, { recursive: true, force: true }); });
const actions = [{ item: "Take a throughput measurement", step: "Time the two queued jobs together.", verify: "Record the start and finish of both jobs." }];
const continueAs = pattern => ({ status: "idle", lastMessage: JSON.stringify({ decision: "continue", pattern, rationale: "Work remains", actions, asks: actions.map(({ item }) => ({ item, status: "open" })) }) });
const verdict = continueAs("announced-then-stopped");
const reviewOf = (items, reason = "Independent enabled work") => ({ status: "idle", lastMessage: JSON.stringify({ actions: items, reason }) });

function setup(t, { enabled = true, judgeValues = {}, agentLabels = {}, preparation, judgement, result = verdict, reviewResult, reviewRetryResult, timelineError, fullTimeline = [{ type: "user_message", text: "Finish the work." }] } = {}) {
  // Judge sessions and profiles live under PASEO_HOME; never touch the real one, and start each test clean.
  const home = mkdtempSync("/var/tmp/juke-settings-test-");
  testHomes.add(home);
  process.env.PASEO_HOME = home;
  const hooks = new Map(), handlers = new Map(), created = [], sent = [], archived = [], registered = [], rows = [], prompts = [];
  let currentResult = result, currentReviewResult = reviewResult;
  // Revisions are content-addressed, not monotonic: false → true restores the
  // original revision. Subscribers must still invalidate the old assessment.
  // These assessment tests send at once; the countdown has its own tests below.
  let state = { status: "ready", values: { enabled, judgeProvider: "", judgeModel: "", judgeThinkingOptionId: null, disabledJukes: [], nudgeDelaySeconds: 0, maxConsecutiveNudges: 10, pauseAutoResume: true, pauseAutoResumeMinutes: 5, ...judgeValues }, revision: String(enabled) };
  const listeners = new Set();
  t.mock.method(console, "log", () => {});
  const agent = { id: "original", workspaceId: "workspace", provider: "test", model: "test-model", labels: agentLabels };
  const paseo = {
    agents: { list: async () => ({ entries: [{ agent }], pageInfo: { hasMore: false } }), ref: id => ({
      refresh: async () => { if (preparation) await preparation.promise; return { agent }; },
      send: async message => { sent.push({ id, message }); },
      timeline: { refetch: async () => { if (timelineError) throw new Error("history unavailable"); return { entries: fullTimeline.map(item => ({ item })), hasOlder: false }; }, append: async row => { rows.push(row); } },
      archive: async () => { archived.push(id); },
      run: async message => {
        prompts.push(message);
        if (message.startsWith("Your review was not one valid JSON object")) return reviewRetryResult ?? currentReviewResult;
        if (message.startsWith("Review the proposed actions")) {
          if (currentReviewResult instanceof Error) throw currentReviewResult;
          return currentReviewResult ?? reviewOf(JSON.parse(currentResult.lastMessage).actions.map((action, source) => ({ ...action, source })) );
        }
        return judgement ? judgement.promise : currentResult;
      },
    }) },
    workspaces: { ref: () => ({ agents: { create: async options => {
      created.push(options);
      return { id: "judge", waitForFinish: async () => judgement ? judgement.promise : currentResult, send: async () => {} };
    } } }) },
  };
  const stop = contribute({
    registerSettings: definition => { registered.push(definition); return { read: async () => state, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } }; },
    addHook: (name, handler) => { hooks.set(name, handler); return () => hooks.delete(name); },
    handle: (contract, handler) => { handlers.set(contract.name, handler); },
  });
  t.after(stop);
  return { created, sent, archived, registered, rows, prompts, stop,
    session: () => JSON.parse(readFileSync(join(home, "plugin-data", "juke-sessions.json"), "utf8")).original,
    setResult(value) { currentResult = value; },
    setReviewResult(value) { currentReviewResult = value; },
    rpc: (name, input) => handlers.get(name)(input, { paseo }),
    startTurn() { hooks.get("agent.turn.before")({ agent }, { paseo }); },
    setValues(values) { state = { ...state, values: { ...state.values, ...values }, revision: JSON.stringify(values) }; for (const listener of listeners) listener(state); },
    change(enabled) { state = { ...state, values: { ...state.values, enabled }, revision: String(enabled) }; for (const listener of listeners) listener(state); },
    changePrompt(judgePrompt) { state = { ...state, values: { ...state.values, judgePrompt }, revision: judgePrompt }; for (const listener of listeners) listener(state); },
    async fire() {
      hooks.get("agent.turn.after")({ agent, outcome: { kind: "completed" }, timeline: [{ type: "user_message", text: "Finish the work." }], turnId: "turn" }, { paseo });
      // Assessment reads the judge-session and profile files, so let real I/O settle.
      await new Promise(resolve => setTimeout(resolve, 40));
    },
  };
}

test("native settings preserve automatic assessment by default; enabled runs still reuse the original model", async t => {
  const h = setup(t); await h.fire();
  assert.equal(h.registered[0].scope, "host");
  assert.deepEqual(h.registered[0].schema.parse({}), { enabled: true, judgePrompt: DefaultJudgePrompt, judgeProvider: "", judgeModel: "", judgeThinkingOptionId: null, disabledJukes: [], nudgeDelaySeconds: 15, maxConsecutiveNudges: 100, pauseAutoResume: true, pauseAutoResumeMinutes: 5 });
  assert.deepEqual(h.registered[0].schema.parse({ enabled: false }).enabled, false);
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].config.provider, "test/test-model");
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].message, /^\[Juke assessment\]/);
  assert.deepEqual(h.archived, ["judge"]);
});

test("saved prompt replaces default instructions, expands checks, and retains conversation evidence", async t => {
  const custom = 'Be strict. {{checks}} {{allowedNote}} Patterns: {{patterns}}';
  const h = setup(t, { judgeValues: { judgePrompt: custom, disabledJukes: ["paused-on-its-own"] } });
  await h.fire();
  const prompt = h.created[0].prompt;
  assert.match(prompt, /^Be strict\./);
  assert.match(prompt, /\d+\. announced-then-stopped:/);
  assert.match(prompt, /paused-on-its-own \(turned off\):/);
  assert.doesNotMatch(prompt, /\{\{(?:checks|allowedNote|patterns)\}\}/);
  assert.doesNotMatch(prompt, /You are Juke/);
  assert.match(prompt, /Conversation evidence:\n.*Finish the work\./);
  assert.equal(h.sent.length, 1);
  const schema = h.registered[0].schema;
  assert.equal(schema.parse({ judgePrompt: custom }).judgePrompt, custom);
  assert.equal(schema.safeParse({ judgePrompt: "   " }).success, false);
  assert.equal(schema.safeParse({ judgePrompt: "x".repeat(JudgePromptLimit + 1) }).success, false);
});

test("editing the prompt during assessment discards the old verdict and the next run uses the new prompt", async t => {
  const judgement = deferred(), h = setup(t, { judgement });
  await h.fire();
  h.changePrompt("New instructions");
  judgement.resolve(verdict); await setImmediate();
  assert.deepEqual(h.sent, []);
  await h.fire();
  assert.match(h.created[1].prompt, /^New instructions\n\n[\s\S]*Determine the user's overall goal/);
  assert.match(h.created[1].prompt, /Conversation evidence:/);
  assert.equal(h.sent.length, 1);
  h.changePrompt(DefaultJudgePrompt);
  await h.fire();
  assert.match(h.created[2].prompt, /^You are Juke/);
});

test("the judge receives older directions from full history, not only the hook's recent tail", async t => {
  const early = "Finish every ownership-plan item, not just the current task.";
  const h = setup(t, { fullTimeline: [{ type: "user_message", text: early }, { type: "user_message", text: "Finish the work." }] });
  await h.fire();
  assert.match(h.created[0].prompt, /Finish every ownership-plan item/);
  assert.match(h.created[0].prompt, /User-message labels still do not establish human authorship/);
  assert.match(h.created[0].prompt, /Do not assume a single blocked subtask completes or blocks the entire user goal/);
  assert.match(h.created[0].prompt, /identifies no parent for the assessed agent/);
  const delegated = setup(t, { agentLabels: { "paseo.parent-agent-id": "real-parent" } });
  await delegated.fire();
  assert.match(delegated.created[0].prompt, /assessed agent's parent as "real-parent"/);
  assert.doesNotMatch(delegated.created[0].prompt, /identifies no parent for the assessed agent/);
});

test("a history fetch failure is reported and does not judge a partial timeline", async t => {
  const errors = []; t.mock.method(console, "error", (...args) => errors.push(args));
  const h = setup(t, { timelineError: true }); await h.fire();
  assert.equal(h.created.length, 0);
  assert.ok(errors.some(args => String(args[0]).includes("inference judge failed") && String(args[1].error).includes("history unavailable")));
});

test("a configured judge provider, model and reasoning level replace the judged agent's model", async t => {
  const h = setup(t, { judgeValues: { judgeProvider: "pi", judgeModel: "judge-model", judgeThinkingOptionId: "high" } }); await h.fire();
  assert.equal(h.created[0].config.provider, "pi/judge-model");
  assert.equal(h.created[0].config.thinkingOptionId, "high");
});

test("a provider without a chosen model still reuses the judged agent's model", async t => {
  const h = setup(t, { judgeValues: { judgeProvider: "pi" } }); await h.fire();
  assert.equal(h.created[0].config.provider, "test/test-model");
  assert.equal(h.created[0].config.thinkingOptionId, undefined);
});

test("a turned-off juke is left out of the judge prompt and its continuation is not sent", async t => {
  const h = setup(t, { judgeValues: { disabledJukes: ["announced-then-stopped"] } }); await h.fire();
  assert.equal(h.created.length, 1);
  assert.doesNotMatch(h.created[0].prompt, /^\d+\. announced-then-stopped:/m);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.archived, ["judge"]);
});

test("for every juke, turning it off alone blocks its continuation and keeps the others", async t => {
  const { JukeIds } = await import("../shared/jukes.ts");
  for (const id of JukeIds) {
    const off = setup(t, { judgeValues: { disabledJukes: [id] }, result: continueAs(id) }); await off.fire();
    assert.deepEqual(off.sent, [], `${id} continuation was sent while turned off`);
    off.stop();
    const other = JukeIds.find(candidate => candidate !== id);
    const on = setup(t, { judgeValues: { disabledJukes: [id] }, result: continueAs(other) }); await on.fire();
    assert.equal(on.sent.length, 1, `${other} continuation was blocked by turning off ${id}`);
    on.stop();
  }
});

test("an enabled continuation sends each ready action and its verification, not the work ledger", async t => {
  const result = continueAs("paused-on-its-own");
  result.lastMessage = JSON.stringify({ ...JSON.parse(result.lastMessage), actions: [...actions, { item: "Check output count", step: "Count the output files.", verify: "Each job produced one file." }], asks: [
    { item: "Check output count", status: "open" },
    { item: "Take a throughput measurement", status: "open" },
    { item: "Demonstrate exact-repeat cache reuse", status: "done", evidence: "Two live hits" },
    { item: "Do not reopen live sessions", status: "constraint" },
  ] });
  const h = setup(t, { judgeValues: { disabledJukes: ["announced-then-stopped"] }, result });
  await h.fire();
  assert.deepEqual(h.sent, [{ id: "original", message: "[Juke assessment] 1. Take a throughput measurement: Time the two queued jobs together.\n   Verify: Record the start and finish of both jobs.\n2. Check output count: Count the output files.\n   Verify: Each job produced one file." }]);
});

test("disabled-check review delivers independent rewrites and fails closed on invalid or unavailable reviews", async t => {
  t.mock.method(console, "error", () => {});
  const mixed = { status: "idle", lastMessage: JSON.stringify({ decision: "continue", pattern: "paused-on-its-own", rationale: "Distinct work", actions: [
    { item: "Disabled task", step: "Run the disabled task", verify: "Disabled result" },
    { item: "Enabled task", step: "Complete the enabled task", verify: "Enabled result" },
  ] }) };
  for (const [reviewResult, expected] of [
    [reviewOf([{ source: 1, item: "Enabled task", step: "Complete the enabled task", verify: "Enabled result" }]), "enabled"],
    [reviewOf([], "Both actions concern a disabled stop."), "none"],
    [reviewOf([{ source: 99, item: "Bad", step: "Bad", verify: "Bad" }]), "failure"],
    [{ status: "idle", lastMessage: '{"actions":[],"reason":"yes"} Correction: {"actions":[],"reason":"no"}' }, "failure"],
    [new Error("unavailable"), "failure"],
  ]) {
    const h = setup(t, { judgeValues: { disabledJukes: ["handed-work-back"] }, result: mixed, reviewResult });
    await h.fire();
    if (expected === "enabled") {
      assert.equal(h.sent.length, 1);
      assert.match(h.sent[0].message, /Complete the enabled task/);
      assert.doesNotMatch(h.sent[0].message, /disabled task/i);
    } else {
      assert.equal(h.sent.length, 0);
      assert.match(h.rows.at(-1).data.reason, expected === "failure" ? /could not confirm the disabled-check review/ : /Both actions/);
    }
    h.stop();
  }
});

test("review can preserve enabled work from one mixed proposed action", async t => {
  const mixed = { status: "idle", lastMessage: JSON.stringify({ decision: "continue", pattern: "announced-then-stopped", rationale: "Check promised", actions: [{ item: "Edit and check", step: "After editing the files, run the check.", verify: "The check result is recorded." }] }) };
  const h = setup(t, { judgeValues: { disabledJukes: ["claimed-done-but-not"] }, result: mixed, reviewResult: reviewOf([{ source: 0, item: "Run the check", step: "Run the check now.", verify: "Record the result." }]) });
  await h.fire();
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].message, /Run the check now/);
  assert.doesNotMatch(h.sent[0].message, /edit/i);
});

test("a malformed review may be corrected once before delivery", async t => {
  const h = setup(t, { judgeValues: { disabledJukes: ["handed-work-back"] }, reviewResult: { status: "idle", lastMessage: "not JSON" }, reviewRetryResult: reviewOf([{ ...actions[0], source: 0 }]) });
  await h.fire();
  assert.equal(h.sent.length, 1);
  assert.equal(h.prompts.length, 2);
});

test("an unavailable review does not commit ledger changes and the next assessment can recover", async t => {
  t.mock.method(console, "error", () => {});
  const timeline = [{ type: "user_message", text: "Finish the work." }];
  const proposed = { status: "idle", lastMessage: JSON.stringify({ ...JSON.parse(verdict.lastMessage), asks: [{ item: "unconfirmed change", status: "done", evidence: "not verified" }] }) };
  const h = setup(t, { fullTimeline: timeline, judgeValues: { disabledJukes: ["handed-work-back"] }, result: proposed, reviewResult: new Error("unavailable") });
  await h.fire();
  assert.equal(h.sent.length, 0);
  const failed = h.session();
  assert.equal(failed.judgeId, "judge");
  assert.equal(failed.judgedItems, 1);
  assert.equal(failed.sentChars, h.created[0].prompt.length + h.prompts[0].length);
  assert.deepEqual(failed.ledger, []);
  h.setReviewResult(reviewOf([{ ...actions[0], source: 0 }]));
  h.setResult(verdict);
  timeline.push({ type: "assistant_message", text: "New evidence." });
  await h.fire();
  assert.equal(h.created.length, 1);
  assert.equal(h.sent.length, 1);
  assert.match(h.prompts.at(-2), /New evidence/);
  assert.doesNotMatch(h.prompts.at(-2), /unconfirmed change/);
  const recovered = h.session();
  assert.equal(recovered.judgedItems, 2);
  assert.equal(recovered.sentChars, failed.sentChars + h.prompts.at(-2).length + h.prompts.at(-1).length);
  assert.ok(recovered.ledger.every(item => item.item !== "unconfirmed change"));
});

test("an unreadable verdict is reported after retry without assigning work", async t => {
  t.mock.method(console, "error", () => {});
  const h = setup(t, { result: { status: "idle", lastMessage: "not a verdict" } });
  await h.fire();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.archived, ["judge"]);
  assert.equal(h.rows.find(row => row.kind === "verdict")?.data.reason, "Juke could not confirm a verdict and sent no follow-up.");
});

test("an invalid verdict preserves the judge position without accepting its ledger or sending a nudge", async t => {
  t.mock.method(console, "error", () => {});
  const timeline = [{ type: "user_message", text: "Do the requested work." }];
  const h = setup(t, { fullTimeline: timeline, result: { status: "idle", lastMessage: '{"decision":"invalid","asks":[{"item":"fabricated","status":"done","evidence":"fake"}]}' } });
  await h.fire();
  assert.equal(h.created.length, 1);
  assert.equal(h.sent.length, 0);
  assert.equal(h.prompts.length, 1); // correction after the invalid first verdict
  h.setResult(verdict);
  timeline.push({ type: "assistant_message", text: "A new result arrived." });
  await h.fire();
  assert.equal(h.created.length, 1, "reuse the judge instead of creating an orphan");
  assert.equal(h.sent.length, 1);
  const next = h.prompts.at(-1);
  assert.match(next, /A new result arrived/);
  assert.doesNotMatch(next, /Do the requested work/);
  assert.doesNotMatch(next, /fabricated/);
});

test("progress continues beyond the old default, while a judged exhausted loop stops", async t => {
  const timeline = [{ type: "user_message", text: "Fix all twelve imports." }];
  const h = setup(t, { fullTimeline: timeline, judgeValues: { maxConsecutiveNudges: 100 } });
  for (let i = 0; i < 11; i++) {
    timeline.push({ type: "assistant_message", text: `Fixed import ${i + 1}.` });
    await h.fire();
    assert.equal(h.sent.length, i + 1);
    timeline.push({ type: "user_message", text: h.sent.at(-1).message });
  }
  timeline.push({ type: "assistant_message", text: "The final import requires unavailable user credentials; both authorized options failed." });
  h.setResult({ status: "idle", lastMessage: JSON.stringify({ decision: "leave-alone", rationale: "Both authorized options failed; user credentials are required." }) });
  await h.fire();
  assert.equal(h.sent.length, 11);
  assert.match(h.rows.at(-1).data.reason, /credentials/);
  assert.match(h.prompts.at(-1), /authorized options failed/);
});

test("the configured emergency ceiling stops further inference and resets on a user message", async t => {
  const timeline = [{ type: "user_message", text: "Finish the work." }];
  const h = setup(t, { fullTimeline: timeline, judgeValues: { maxConsecutiveNudges: 2 } });
  for (let i = 0; i < 2; i++) {
    await h.fire();
    timeline.push({ type: "user_message", text: h.sent.at(-1).message });
    timeline.push({ type: "assistant_message", text: `Progress ${i + 1}.` });
  }
  await h.fire();
  assert.equal(h.sent.length, 2);
  assert.equal(h.prompts.length, 1, "ceiling stops before another inference");
  assert.match(h.rows.at(-1).data.reason, /2 nudges in a row/);
  timeline.push({ type: "user_message", text: "Please continue." });
  await h.fire();
  assert.equal(h.sent.length, 3);
});

test("a valid continuation is not suppressed just because its wording was sent before", async t => {
  const previous = "[Juke assessment] 1. Take a throughput measurement: Time the two queued jobs together.\n   Verify: Record the start and finish of both jobs.";
  const h = setup(t, { fullTimeline: [{ type: "user_message", text: "Finish the work." }, { type: "user_message", text: previous }, { type: "assistant_message", text: "I made partial progress; the work remains." }] });
  await h.fire();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].message, previous);
});

test("with every juke turned off, no judge runs", async t => {
  const { JukeIds } = await import("../shared/jukes.ts");
  const h = setup(t, { judgeValues: { disabledJukes: [...JukeIds] } }); await h.fire();
  assert.deepEqual(h.created, []); assert.deepEqual(h.sent, []);
});

test("an unknown stored juke id does not invalidate the other settings", async t => {
  const h = setup(t);
  assert.deepEqual(h.registered[0].schema.parse({ enabled: false, disabledJukes: ["retired-juke"] }).enabled, false);
});

test("disabled assessments create no judges and send no follow-ups", async t => {
  const h = setup(t, { enabled: false }); await h.fire();
  assert.deepEqual(h.created, []); assert.deepEqual(h.sent, []);
  h.change(true); await h.fire();
  assert.equal(h.created.length, 1); assert.equal(h.sent.length, 1);
});

test("disabling during preparation prevents creation of a judge", async t => {
  const preparation = deferred(); const h = setup(t, { preparation });
  await h.fire(); h.change(false); preparation.resolve(); await setImmediate();
  assert.deepEqual(h.created, []); assert.deepEqual(h.sent, []);
});

for (const reenable of [false, true]) test(`changing settings during assessment discards the old verdict (re-enable: ${reenable})`, async t => {
  const judgement = deferred(), h = setup(t, { judgement });
  await h.fire(); assert.equal(h.created.length, 1);
  h.change(false); if (reenable) h.change(true);
  judgement.resolve(verdict); await setImmediate();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.archived, ["judge"]);
});

test("plugin cleanup also suppresses pending follow-ups", async t => {
  const judgement = deferred(), h = setup(t, { judgement });
  await h.fire(); h.stop(); judgement.resolve(verdict); await setImmediate();
  assert.deepEqual(h.sent, []); assert.deepEqual(h.archived, ["judge"]);
});

test("a delayed nudge waits visibly and is withdrawn when the agent starts another turn", async t => {
  const h = setup(t, { judgeValues: { nudgeDelaySeconds: 15 } });
  await h.fire();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.rows.map(row => [row.kind, row.data.state]), [["nudge", "pending"]]);
  assert.equal(h.rows[0].data.pattern, "announced-then-stopped");
  h.startTurn();
  await setImmediate();
  assert.deepEqual(h.rows.map(row => row.data.state), ["pending", "superseded"]);
  assert.deepEqual(h.sent, []);
});

test("Send now delivers a waiting nudge and Cancel withdraws one", async t => {
  const h = setup(t, { judgeValues: { nudgeDelaySeconds: 15 } });
  await h.fire();
  assert.deepEqual(await h.rpc("juke.nudge.now", { agentId: "original" }), { sent: true });
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].message, /^\[Juke assessment\] 1\. Take a throughput measurement: Time the two queued jobs together\./);
  await h.fire();
  assert.deepEqual(await h.rpc("juke.nudge.cancel", { agentId: "original" }), { canceled: true });
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.rows.map(row => row.data.state), ["pending", "sent", "pending", "canceled"]);
  // The app updates a row in place when its id repeats: a nudge keeps one id, a later nudge gets a new one.
  assert.equal(h.rows[0].id, h.rows[1].id);
  assert.equal(h.rows[2].id, h.rows[3].id);
  assert.notEqual(h.rows[0].id, h.rows[2].id);
});

test("/juke-pause stops assessments for that agent until /juke-resume", async t => {
  const h = setup(t, { judgeValues: { pauseAutoResume: false } });
  await h.rpc("juke.pause", { agentId: "original" });
  const { id: pauseId, ...pauseRow } = h.rows.at(-1);
  assert.match(pauseId, /^pause:original:/);
  assert.deepEqual(pauseRow, { type: "plugin", kind: "pause", version: 1, data: { paused: true, autoResumeMinutes: null } });
  await h.fire();
  assert.deepEqual(h.created, []); assert.deepEqual(h.sent, []);
  assert.deepEqual(await h.rpc("juke.resume", { agentId: "original" }), { wasPaused: true });
  await h.fire();
  assert.equal(h.created.length, 1); assert.equal(h.sent.length, 1);
});
