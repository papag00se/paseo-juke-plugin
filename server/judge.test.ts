import { describe, expect, it } from "vitest";
import { isDelegatedAgent } from "@getpaseo/protocol/agent-labels";
import { evidence, isJukeFollowUp, JukeFollowUpPrefix, judgeLabels, judgePrompt, parseVerdict, type Ask } from "./judge";
import { mergeLedger } from "./judge-sessions";
import { JukeIds, Jukes } from "../shared/jukes";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";

describe("parseVerdict", () => {
  it("accepts a bare verdict object", () => {
    expect(parseVerdict('{"decision":"leave-alone","rationale":"nothing to do"}')).toEqual({
      decision: "leave-alone",
      rationale: "nothing to do",
    });
  });

  it("accepts a fenced verdict", () => {
    const text = '```json\n{"decision":"continue","pattern":"handed-work-back","rationale":"r","actions":[{"item":"a","step":"b","verify":"c"}]}\n```';
    expect(parseVerdict(text)?.actions?.[0].verify).toBe("c");
  });

  // Judges routinely narrate around the verdict; discarding those replies silently dropped
  // roughly half of all verdicts before the balanced-brace scan existed.
  it("recovers a verdict wrapped in prose", () => {
    const text = 'Here is my verdict:\n{"decision":"continue","pattern":"handed-work-back","rationale":"r","actions":[{"item":"a","step":"b","verify":"c"}]}\nHope that helps.';
    expect(parseVerdict(text)?.decision).toBe("continue");
  });

  it("recovers a verdict followed by a trailing sentence", () => {
    expect(parseVerdict('{"decision":"leave-alone","rationale":"done"} — no action needed.')).not.toBeNull();
  });

  it("handles braces and escaped quotes inside strings", () => {
    const text = 'noise {"decision":"leave-alone","rationale":"literal \\" and } inside"} tail';
    expect(parseVerdict(text)?.rationale).toBe('literal " and } inside');
  });

  it("rejects prose with no verdict", () => {
    expect(parseVerdict("The agent finished its work, no action needed.")).toBeNull();
  });

  it("rejects an unknown decision", () => {
    expect(parseVerdict('{"decision":"maybe","rationale":"r"}')).toBeNull();
  });

  it("keeps the judge's pattern classification", () => {
    for (const pattern of JukeIds) {
      const text = `{"decision":"continue","pattern":"${pattern}","rationale":"r","actions":[{"item":"a","step":"b","verify":"c"}]}`;
      expect(parseVerdict(text)?.pattern).toBe(pattern);
    }
  });

  // The judge can only report a juke it was told about; a label missing from the prompt is never logged.
  it("describes every juke in the judge prompt", () => {
    const prompt = judgePrompt([]);
    for (const pattern of JukeIds) expect(prompt).toContain(`${pattern}:`);
  });

  // A juke the user turned off must not be judged, and the judge must know that behavior is acceptable,
  // or it would file the same stop under a neighboring juke.
  it("judges only enabled jukes and names the turned-off ones as acceptable", () => {
    const prompt = judgePrompt([], JukeIds.filter((id) => id !== "paused-on-its-own"));
    expect(prompt).not.toContain("paused-on-its-own:");
    // Described in full, not just named, so the judge recognizes the behavior it must accept.
    expect(prompt).toContain(`- paused-on-its-own (turned off): ${Jukes.find((juke) => juke.id === "paused-on-its-own")!.rule}`);
    expect(prompt).not.toMatch(/"pattern":[^\n]*paused-on-its-own/);
  });

  // The pattern decides whether the user's toggles allow a continuation, so a continue must carry a known one.
  it("rejects a continue without a known pattern", () => {
    expect(parseVerdict('{"decision":"continue","rationale":"r","followUp":"f"}')).toBeNull();
    expect(parseVerdict('{"decision":"continue","pattern":"other","rationale":"r","followUp":"f"}')).toBeNull();
  });

  // Seen in the live eval: judges write unused fields as null, which used to make the verdict unreadable.
  it("accepts a leave-alone that spells out unused fields as null", () => {
    expect(parseVerdict('{"decision":"leave-alone","rationale":"r","pattern":null,"followUp":null}')?.decision).toBe("leave-alone");
    expect(parseVerdict('{"decision":"leave-alone","rationale":null}')?.decision).toBe("leave-alone");
  });

  // Every juke can be turned off on its own: it leaves the list of checks and is described as accepted.
  it.each(JukeIds)("turning off %s alone moves it from the checks to the accepted behavior", (id) => {
    const prompt = judgePrompt([], JukeIds.filter((other) => other !== id));
    expect(prompt).not.toMatch(new RegExp(`^\\d+\\. ${id}:`, "m"));
    expect(prompt).toContain(`- ${id} (turned off):`);
    for (const other of JukeIds.filter((other) => other !== id)) expect(prompt).toMatch(new RegExp(`^\\d+\\. ${other}:`, "m"));
  });

  // On a leave-alone the pattern changes nothing, so an invented label must not cost the verdict.
  it("drops an unknown pattern on a leave-alone", () => {
    const verdict = parseVerdict('{"decision":"leave-alone","pattern":"other"}');
    expect(verdict?.decision).toBe("leave-alone");
    expect(verdict?.pattern).toBeUndefined();
  });

  // Seen live: a judge answered a bare leave-alone, which used to force a retry round-trip.
  it("accepts leave-alone without a rationale", () => {
    expect(parseVerdict('{"decision":"leave-alone"}')?.decision).toBe("leave-alone");
  });

  it("rejects a continue with an empty rationale", () => {
    expect(parseVerdict('{"decision":"continue","rationale":""}')).toBeNull();
  });
});

describe("work ledger", () => {
  it("closes duplicate cache work without closing throughput or losing the viewport receipt", () => {
    const previous: Ask[] = [
      { item: "Demonstrate live exact-repeat cache hits", status: "open" },
      { item: "Prove the repeat cache hit", status: "open" },
      { item: "Prove two-jobs-per-card throughput", status: "open" },
      { item: "Install viewport-first", status: "done", evidence: "593d0a1: 60 installed-tree tests passed" },
      { item: "Keep SH1090 refused", status: "open" },
    ];
    const action = "Compare only matched geometry archives; do not launch Daz.";
    const verdict = parseVerdict(JSON.stringify({
      decision: "continue", pattern: "unfinished-ask", rationale: "The archive comparison is still open.", actions: [{ item: "Prove two-jobs-per-card throughput", step: action, verify: "Check whether recorded job times overlap on one card." }],
      asks: [
        { item: "Demonstrate live exact-repeat cache hits", status: "done", evidence: "Live repeats hit in 2 s and 3 s", replaces: [1] },
        { item: "Keep SH1090 refused", status: "constraint" },
      ],
    }));
    expect(verdict?.decision).toBe("continue");
    expect(mergeLedger(previous, verdict?.asks)).toEqual([
      { ...previous[0], status: "done", evidence: "Live repeats hit in 2 s and 3 s" },
      previous[2], previous[3], { ...previous[4], status: "constraint" },
    ]);
  });

  it("does not reopen or forget a verified receipt when evidence is absent", () => {
    const done: Ask = { item: "Verify /process at revision A", status: "done", evidence: "HTTP 200 at A" };
    const prior = [done, { item: "Keep production paused", status: "constraint" } satisfies Ask];
    expect(mergeLedger(prior, [
      { item: "Verify deployment at A", status: "open", replaces: [0] },
      { item: "Verify /process at revision B", status: "done" },
    ])).toEqual([...prior, { item: "Verify /process at revision B", status: "unverified" }]);
    expect(mergeLedger(prior, [{ item: done.item, status: "open", evidence: "User requested a new check of A after replacing the live process" }])[0]?.status).toBe("open");
  });

  it("ignores conflicting replacements instead of losing a task", () => {
    const prior: Ask[] = [{ item: "Verify install", status: "open" }];
    expect(mergeLedger(prior, [
      { item: "Check the installed hashes", status: "open", replaces: [0] },
      { item: "The install was canceled", status: "withdrawn", evidence: "User canceled", replaces: [0] },
    ])).toEqual(prior);
  });

  it("does not evict an existing constraint when the ledger is full", () => {
    const prior: Ask[] = [
      ...Array.from({ length: 59 }, (_, id): Ask => ({ item: `Work ${id}`, status: "open" })),
      { item: "Do not install", status: "constraint" },
    ];
    const newRequest: Ask = { item: "Compare the delivered pages with the requested boards", status: "open" };
    expect(mergeLedger(prior, [newRequest])).toEqual([...prior, newRequest]);
  });
});

describe("isJukeFollowUp", () => {
  const user = (text: string): AgentTimelineItem => ({ type: "user_message", text });
  const assistant = (text: string): AgentTimelineItem => ({ type: "assistant_message", text });

  // Without this guard Juke would judge its own nudge and nudge again, forever.
  it("detects its own follow-up as the latest user message", () => {
    expect(isJukeFollowUp([user("fix the bug"), assistant("ok"), user(`${JukeFollowUpPrefix} carry on`)])).toBe(true);
  });

  it("ignores an earlier follow-up once the user speaks again", () => {
    expect(isJukeFollowUp([user(`${JukeFollowUpPrefix} carry on`), assistant("done"), user("now do this")])).toBe(false);
  });

  it("is false when no user message exists", () => {
    expect(isJukeFollowUp([assistant("hello")])).toBe(false);
  });
});

describe("judge evidence", () => {
  const user = (text: string): AgentTimelineItem => ({ type: "user_message", text });
  const assistant = (text: string): AgentTimelineItem => ({ type: "assistant_message", text });
  const tool = (detail: unknown): AgentTimelineItem => ({
    type: "tool_call", callId: "review", name: "read", status: "completed", error: null, detail,
  }) as AgentTimelineItem;

  it("preserves the outstanding request across image review and an interrupting status check", () => {
    const binary = "base64-payload-".repeat(20_000);
    const result = evidence([
      user("Clearly I wanted you to act. Fill out all 45 creator cards."),
      assistant("I'll fill the cards with verified data and mark gaps."),
      tool({ type: "unknown", output: { content: [{ type: "image", data: binary, mimeType: "image/jpeg" }] } }),
      user("Status report"),
      assistant("Images and captions saved. Still finishing individual creator cards."),
    ]);
    const parsed = JSON.parse(result);
    expect(parsed.items.filter((item: { type: string }) => item.type === "user_message").map((item: { text: string }) => item.text))
      .toEqual(["Clearly I wanted you to act. Fill out all 45 creator cards.", "Status report"]);
    expect(result).toContain("Still finishing individual creator cards");
    expect(result).not.toContain("base64-payload-");
    expect(result.length).toBeLessThanOrEqual(48_000);
  });

  it("keeps conversation ahead of large textual tool output and restores chronology", () => {
    const timeline = [user("Complete the local records; do not publish."),
      ...Array.from({ length: 80 }, () => tool({ type: "unknown", output: "noise".repeat(10_000) })),
      user("Status report"), assistant("The records are still incomplete.")];
    const result = evidence(timeline);
    const parsed = JSON.parse(result);
    expect(result.length).toBeLessThanOrEqual(48_000);
    expect(parsed.omittedItems).toBeGreaterThan(0);
    expect(parsed.items[0].text).toBe("Complete the local records; do not publish.");
    expect(parsed.items.slice(-2).map((item: { text: string }) => item.text))
      .toEqual(["Status report", "The records are still incomplete."]);
  });

  it("preserves every possible user message even when they exceed the supporting-evidence budget", () => {
    const timeline = [
      ...Array.from({ length: 20 }, (_, index) => user(`earlier ${index}: ` + "x".repeat(8_000))),
      user("Status report"), assistant("Local cards are still unfinished."),
    ];
    const parsed = JSON.parse(evidence(timeline));
    expect(parsed.items.filter((item: { type: string }) => item.type === "user_message")).toEqual(timeline.slice(0, -1));
    expect(parsed.items.slice(-2).map((item: { text: string }) => item.text))
      .toEqual(["Status report", "Local cards are still unfinished."]);
  });

  it("preserves oversized user messages and escaped strings without producing broken JSON", () => {
    const result = evidence([user("opening request " + '\\"'.repeat(100_000) + " final boundary"), assistant("Not done.")]);
    const parsed = JSON.parse(result);
    expect(parsed.items[0].text).toBe("opening request " + '\\"'.repeat(100_000) + " final boundary");
    expect(parsed.items[0].text).not.toContain("text omitted");
  });

  it("does not let marked automated messages crowd out early directions", () => {
    const early = "Keep working through the whole ownership plan.";
    const timeline = [user(early), ...Array.from({ length: 300 }, (_, i) => user(`[Juke assessment] automated ${i} ${"x".repeat(500)}`)), user("Status report"), assistant("A subtask is blocked.")];
    const parsed = JSON.parse(evidence(timeline));
    expect(parsed.items.find((item: { text?: string }) => item.text === early)).toBeDefined();
    expect(parsed.items.find((item: { text?: string }) => item.text === "Status report")).toBeDefined();
    expect(parsed.omittedItems).toBeGreaterThan(0);
  });

  it("presents a Paseo-attributed agent message as that agent's report, not a user direction", () => {
    const report = {
      type: "tool_call", callId: "paseo-agent-message:1", name: "agent_message", status: "completed", error: null,
      detail: { type: "plain_text", text: "Coordination notice: tests pass, PR opened." },
      agentMessage: { event: "message", sender: { id: "child-1", title: "Fix gate" }, text: "Coordination notice: tests pass, PR opened." },
    } as AgentTimelineItem;
    const parsed = JSON.parse(evidence([user("Ship the fix."), report, assistant("Done.")]));
    expect(parsed.items.filter((item: { type: string }) => item.type === "user_message").map((item: { text: string }) => item.text))
      .toEqual(["Ship the fix."]);
    expect(parsed.items).toContainEqual({
      type: "agent_message", event: "message", fromAgentId: "child-1", fromTitle: "Fix gate", text: "Coordination notice: tests pass, PR opened.",
    });
  });
});

describe("judgeLabels", () => {
  // The daemon skips notifications for agents that satisfy this exact predicate. If the judge
  // stops qualifying, every judgement raises an OS notification again.
  it("marks the judge as delegated so the daemon never notifies for it", () => {
    expect(isDelegatedAgent({ labels: judgeLabels("agent-1") })).toBe(true);
  });
});
