import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { JukeIds, type JukeId } from "./jukes";
import { DefaultJudgePrompt, JudgePromptLimit } from "./prompt";

export const preferences = defineSettings({
  id: "juke", scope: "host", version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    judgePrompt: z.string().trim().min(1).max(JudgePromptLimit).default(DefaultJudgePrompt),
    checkSubagents: z.boolean().default(false),
    // Jukes are on unless listed here, so a newly added juke starts on. Plain strings, so a
    // stored id for a juke that no longer exists cannot invalidate the user's other settings.
    disabledJukes: z.array(z.string()).default([]),
    // Quiet time before a self-check, and again before sending a proposed nudge. 0 disables both waits.
    nudgeDelaySeconds: z.number().int().min(0).max(600).default(15),
    // /juke-pause lifts itself after this long with no activity from the user or the agent, unless turned off.
    pauseAutoResume: z.boolean().default(true),
    pauseAutoResumeMinutes: z.number().int().min(1).max(1440).default(5),
  }),
});

/** The jukes the judge should check for: every juke the user has not turned off. */
export function enabledJukes(values: { disabledJukes: readonly string[] }): JukeId[] {
  return JukeIds.filter((id) => !values.disabledJukes.includes(id));
}
