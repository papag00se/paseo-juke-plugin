/**
 * Live behavioral eval of the judge prompt against a real model. Unlike `npm test`, this costs
 * inference, so run it when the prompt or a juke's rule changes:
 *
 *   npm run eval                                   # every case once, default model
 *   npm run eval -- --repeat 3                     # each case three times, to expose flaky verdicts
 *   npm run eval -- --only steer                   # cases whose name or group contains "steer"
 *   npm run eval -- --model openai/gpt-5.4         # a different judge model
 *   npm run eval -- --report eval/RESULTS.md       # also write a markdown report
 *
 * Cases live in eval/cases.ts.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { initialJudgeMessage, judgeInstructions, parseVerdict, parseSwitchReview, switchReviewPrompt, SwitchReviewRetry, type Verdict } from "../server/judge";
import { JukeIds } from "../shared/jukes";
import { cases, type EvalCase } from "./cases";

const DefaultModel = "anthropic/claude-opus-5-5";
const JudgeTimeoutMs = 180_000;

const { values: options } = parseArgs({
  options: {
    model: { type: "string", default: DefaultModel },
    only: { type: "string" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    report: { type: "string" },
  },
});
const model = options.model!;
const repeat = Math.max(1, Number(options.repeat));
const concurrency = Math.max(1, Number(options.concurrency));
const selected = options.only ? cases.filter((c) => c.name.includes(options.only!) || c.group.includes(options.only!)) : cases;

type Run = { verdict: Verdict | null; raw: string; initial?: Verdict | null; reviews?: string[]; reviewed?: boolean; reviewRetried?: boolean; reviewFailed?: boolean };
type Outcome = { testCase: EvalCase; runs: Run[] };

function infer(prompt: string, session: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("pi", ["-p", "--session", session, "--no-tools", "--no-extensions", "--no-context-files", "--model", model, "--system-prompt", "You are a read-only semantic evaluator. You have no need of tools: do not use any. Follow the prompt exactly and emit only its requested JSON.", prompt], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGTERM"), JudgeTimeoutMs);
    child.on("close", () => {
      clearTimeout(timer);
      resolve((stdout || stderr).trim() || "(empty)");
    });
  });
}

async function judge(testCase: EvalCase): Promise<Run> {
  const enabled = JukeIds.filter((id) => !testCase.turnedOff?.includes(id));
  const prompt = initialJudgeMessage(judgeInstructions(enabled), testCase.timeline, [], undefined, testCase.liveContext, 0, testCase.parentId);
  const dir = mkdtempSync("/var/tmp/juke-eval-");
  const session = join(dir, "judge.jsonl");
  try {
  const raw = await infer(prompt, session);
  let verdict = parseVerdict(raw);
  const initial = verdict;
  if (verdict?.decision === "continue" && testCase.turnedOff?.includes(verdict.pattern as typeof JukeIds[number])) {
    return { verdict: { decision: "leave-alone", rationale: "Returned check is disabled." }, raw: raw.slice(0, 400), initial };
  }
  if (verdict?.decision === "continue" && testCase.turnedOff?.length) {
    // Resume the same persistent session, as the plugin does when reviewing a verdict.
    let reviewRaw = await infer(switchReviewPrompt(testCase.turnedOff, verdict), session);
    const reviews = [reviewRaw];
    let review = parseSwitchReview(reviewRaw, verdict.actions.length);
    const reviewRetried = !review;
    if (!review) {
      reviewRaw = await infer(SwitchReviewRetry, session);
      reviews.push(reviewRaw);
      review = parseSwitchReview(reviewRaw, verdict.actions.length);
    }
    if (!review) return { verdict: null, raw: reviewRaw.slice(0, 400), initial, reviews, reviewed: true, reviewRetried, reviewFailed: true };
    verdict = review.actions.length ? { ...verdict, actions: review.actions } : { decision: "leave-alone", rationale: review.reason };
    return { verdict, raw: raw.slice(0, 400), initial, reviews, reviewed: true, reviewRetried };
  }
  return { verdict, raw: raw.slice(0, 400), initial };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const decisionOk = (c: EvalCase, run: Run) => {
  const verdict = run.verdict;
  const substance = verdict?.decision === "continue" ? verdict.actions.map(action => action.step).join("\n") : verdict?.rationale ?? "";
  const actions = verdict?.decision === "continue" ? JSON.stringify(verdict.actions) : "";
  return [c.expected].flat().some((expected) => verdict?.decision === expected.decision) && (!c.requiredText || c.requiredText.test(substance)) && (!c.requiredActions || c.requiredActions.every(pattern => pattern.test(actions))) && !(verdict?.decision === "continue" && c.forbiddenAction?.test(actions)) && !c.forbiddenRationale?.test(verdict?.rationale ?? "");
};
const patternOk = (c: EvalCase, run: Run) =>
  [c.expected].flat().some(
    (expected) =>
      decisionOk(c, run) && run.verdict?.decision === expected.decision &&
      (expected.decision !== "continue" || expected.pattern === undefined || ([expected.pattern].flat() as string[]).includes(run.verdict.pattern!)),
  );
const describeExpected = (c: EvalCase) =>
  [c.expected]
    .flat()
    .map((expected) => `${expected.decision}${expected.pattern ? `/${[expected.pattern].flat().join(" or ")}` : ""}`)
    .join(" or ");
const describe = (run: Run) => (run.verdict ? `${run.verdict.decision}/${run.verdict.pattern ?? "-"}` : "unreadable");

async function main() {
  // Each (case, attempt) pair is one job; a fixed pool of workers drains the queue.
  const jobs = selected.flatMap((testCase) => Array.from({ length: repeat }, () => testCase));
  const results = new Map<EvalCase, Run[]>(selected.map((c) => [c, []]));
  let next = 0;
  let finished = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (next < jobs.length) {
        const testCase = jobs[next++];
        const run = await judge(testCase);
        results.get(testCase)!.push(run);
        finished += 1;
        const mark = patternOk(testCase, run) ? "PASS" : decisionOk(testCase, run) ? "LABEL" : "FAIL";
        console.log(`[${finished}/${jobs.length}] ${mark}  ${testCase.name}  -> ${describe(run)}`);
        if (mark !== "PASS") console.log(`      ${run.verdict?.rationale ?? run.raw}`);
      }
    }),
  );

  const outcomes: Outcome[] = selected.map((testCase) => ({ testCase, runs: results.get(testCase)! }));
  const total = jobs.length;
  const decisionPasses = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => decisionOk(o.testCase, r)).length, 0);
  const labelPasses = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => patternOk(o.testCase, r)).length, 0);
  const unreadable = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => !r.verdict).length, 0);
  const reviews = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => r.reviewed).length, 0);
  const reviewRetries = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => r.reviewRetried).length, 0);
  const reviewFailures = outcomes.reduce((sum, o) => sum + o.runs.filter((r) => r.reviewFailed).length, 0);

  const groups = [...new Set(selected.map((c) => c.group))];
  const lines = [
    `# Juke judge eval results`,
    ``,
    `- Model: \`${model}\``,
    `- Cases: ${selected.length}, each run ${repeat} time(s): ${total} verdicts`,
    `- Right decision: ${decisionPasses}/${total}`,
    `- Right decision and right juke: ${labelPasses}/${total}`,
    `- Unreadable replies: ${unreadable}`,
    `- Reviews: ${reviews}; review retries: ${reviewRetries}; review failures: ${reviewFailures}`,
    ``,
    `| Group | Right decision | Right decision and juke |`,
    `| --- | --- | --- |`,
    ...groups.map((group) => {
      const inGroup = outcomes.filter((o) => o.testCase.group === group);
      const runs = inGroup.flatMap((o) => o.runs.map((r) => [o.testCase, r] as const));
      return `| ${group} | ${runs.filter(([c, r]) => decisionOk(c, r)).length}/${runs.length} | ${runs.filter(([c, r]) => patternOk(c, r)).length}/${runs.length} |`;
    }),
    ``,
    `## Disabled-check final actions`,
    ``,
    ...outcomes.filter(o => o.testCase.turnedOff?.length).flatMap(o => o.runs.map(r => `- ${o.testCase.name}: ${r.verdict?.decision === "continue" ? JSON.stringify(r.verdict.actions) : describe(r)}${r.reviewed ? " (reviewed)" : ""}${r.reviewFailed ? " (review failed)" : ""}`)),
    ``,
    `## Coordination final verdicts`,
    ``,
    ...outcomes.filter(o => o.testCase.group === "coordination").flatMap(o => o.runs.map(r => `- ${o.testCase.name}: ${JSON.stringify(r.verdict)}`)),
    ``,
    `## Mixed-case traces`,
    ``,
    ...outcomes.filter(o => o.testCase.name.startsWith("two jukes at once")).flatMap(o => o.runs.map(r => `- ${o.testCase.name}: initial=${JSON.stringify(r.initial)} reviews=${JSON.stringify(r.reviews ?? [])} final=${JSON.stringify(r.verdict)}`)),
    ``,
    `## Misses`,
    ``,
    ...outcomes
      .filter((o) => o.runs.some((r) => !patternOk(o.testCase, r)))
      .flatMap((o) => {
        return [
          `- **${o.testCase.name}** (${o.testCase.group}): expected ${describeExpected(o.testCase)}; got ${o.runs.map(describe).join(", ")}`,
          ...o.runs.filter((r) => !patternOk(o.testCase, r)).map((r) => `  - ${(r.verdict?.rationale ?? r.raw).replace(/\s+/g, " ")}${r.verdict?.decision === "continue" ? ` Actions: ${JSON.stringify(r.verdict.actions)}` : ""}${r.reviewFailed ? " (review failed)" : ""}`),
        ];
      }),
  ];
  const report = lines.join("\n") + "\n";
  console.log("\n" + report);
  if (options.report) writeFileSync(options.report, report);
  process.exit(decisionPasses === total ? 0 : 1);
}

void main();
