import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { JukeIds, type JukeId } from "./jukes";
import { DefaultJudgePrompt, JudgePromptLimit } from "./prompt";

// An empty judge provider means "judge with the same provider and model as the agent being judged".
/** Nudges in a row, with no new message from the user, before Juke stops assessing an agent. */
export const DefaultMaxNudges = 100;

export const preferences = defineSettings({
  id: "juke", scope: "host", version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    judgePrompt: z.string().trim().min(1).max(JudgePromptLimit).default(DefaultJudgePrompt),
    judgeProvider: z.string().default(""),
    judgeModel: z.string().default(""),
    judgeThinkingOptionId: z.string().nullable().default(null),
    // Jukes are on unless listed here, so a newly added juke starts on. Plain strings, so a
    // stored id for a juke that no longer exists cannot invalidate the user's other settings.
    disabledJukes: z.array(z.string()).default([]),
    // Seconds a nudge waits, cancellable, before Juke sends it. 0 sends immediately.
    nudgeDelaySeconds: z.number().int().min(0).max(600).default(15),
    maxConsecutiveNudges: z.number().int().min(1).max(100).default(DefaultMaxNudges),
    // /juke-pause lifts itself after this long with no activity from the user or the agent, unless turned off.
    pauseAutoResume: z.boolean().default(true),
    pauseAutoResumeMinutes: z.number().int().min(1).max(1440).default(5),
  }),
});

export type JudgeChoice = { provider: string; model: string; thinkingOptionId: string | null };

/** The configured judge, or null when Juke should reuse the judged agent's provider and model. */
export function configuredJudge(values: { judgeProvider: string; judgeModel: string; judgeThinkingOptionId: string | null }): JudgeChoice | null {
  return values.judgeProvider && values.judgeModel
    ? { provider: values.judgeProvider, model: values.judgeModel, thinkingOptionId: values.judgeThinkingOptionId }
    : null;
}

/** The jukes the judge should check for: every juke the user has not turned off. */
export function enabledJukes(values: { disabledJukes: readonly string[] }): JukeId[] {
  return JukeIds.filter((id) => !values.disabledJukes.includes(id));
}
