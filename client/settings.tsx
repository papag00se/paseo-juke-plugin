import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { Jukes, type JukeId } from "../shared/jukes";
import { preferences } from "../shared/settings";
import { DefaultJudgePrompt, JudgePromptLimit } from "../shared/prompt";

const DelayChoices = [0, 5, 10, 15, 30, 60, 120];
const ResumeChoices = [1, 2, 5, 10, 15, 30, 60, 120];
/** Keep a saved value listed even if it isn't one of the presets. */
const withCurrent = (choices: readonly number[], current: number) => choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b);

export function JukeSettings({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  const text = { color: theme.colors.foreground }, muted = { color: theme.colors.foregroundMuted };
  if (settings.status !== "ready") return <View style={{ padding: layout.compact ? 12 : 20 }}><Text style={text}>{settings.status === "loading" ? "Loading settings…" : settings.error}</Text></View>;

  const values = settings.values;
  const save = (patch: Partial<typeof values>) => { void settings.save({ ...values, ...patch }, settings.revision); };
  const toggleJuke = (id: JukeId, on: boolean) => save({ disabledJukes: on ? values.disabledJukes.filter(other => other !== id) : [...values.disabledJukes, id] });

  return <ScrollView contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 16 }}>
    <SettingsSection title="Juke">
      <SettingsCard>
        <SettingsSwitch label="Automatically assess completed turns" value={values.enabled} disabled={settings.saving} onValueChange={enabled => save({ enabled })} hint="Turn this off to pause Juke. Pending assessments won't send follow-ups after this changes." />
        <SettingsSwitch label="Also check subagents" value={values.checkSubagents} disabled={settings.saving} onValueChange={checkSubagents => save({ checkSubagents })} hint="Off by default. Roles that explicitly request whole-ask checking still receive it." />
      </SettingsCard>
      <Text style={muted}>Juke asks for a verdict in the agent’s own session and folds the reply in chat. Only an enabled finding produces a cancellable nudge. The extra turn uses the agent’s model and normal permissions.</Text>
    </SettingsSection>
    <SettingsSection title="Time to respond">
      <SettingsCard>
        <SettingsSelect label="Wait before each automatic message" value={String(values.nudgeDelaySeconds)} disabled={settings.saving}
          options={withCurrent(DelayChoices, values.nudgeDelaySeconds).map(seconds => ({ value: String(seconds), label: seconds === 0 ? "Don't wait" : `${seconds} seconds` }))}
          onValueChange={value => save({ nudgeDelaySeconds: Number(value) })} />
        <SettingsSwitch label="Resume automatically after /juke-pause" value={values.pauseAutoResume} disabled={settings.saving}
          hint="Any activity from you or the agent restarts the count. Otherwise a paused agent stays paused until /juke-resume." onValueChange={pauseAutoResume => save({ pauseAutoResume })} />
        {values.pauseAutoResume ? <SettingsSelect label="Resume after this much inactivity" value={String(values.pauseAutoResumeMinutes)} disabled={settings.saving}
          options={withCurrent(ResumeChoices, values.pauseAutoResumeMinutes).map(minutes => ({ value: String(minutes), label: `${minutes} minute${minutes === 1 ? "" : "s"}` }))}
          onValueChange={value => save({ pauseAutoResumeMinutes: Number(value) })} /> : null}
      </SettingsCard>
      <Text style={muted}>Juke first waits silently after an answer so you can reply before the self-check starts. If the check recommends more work, the same delay applies again, with Cancel and Send now. Replying during either wait supersedes that action. Type /juke-pause to stop Juke for one agent.</Text>
    </SettingsSection>
    <SettingsSection title="What Juke catches">
      <SettingsCard>
        {Jukes.map(juke => <SettingsSwitch key={juke.id} label={juke.title} hint={juke.example} value={!values.disabledJukes.includes(juke.id)}
          disabled={settings.saving || !values.enabled} onValueChange={on => toggleJuke(juke.id, on)} />)}
      </SettingsCard>
      <Text style={muted}>Turn one off to let agents stop that way without a nudge.</Text>
    </SettingsSection>
    <PromptEditor key={values.judgePrompt} value={values.judgePrompt} saving={settings.saving} theme={theme} onSave={judgePrompt => save({ judgePrompt })} />
    {!!settings.saveError && <Text accessibilityRole="alert" style={text}>{settings.saveError}</Text>}
  </ScrollView>;
}

function PromptEditor({ value, saving, theme, onSave }: {
  value: string; saving: boolean; theme: PluginSurfaceProps["theme"]; onSave: (prompt: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const valid = draft.trim().length > 0 && draft.trim().length <= JudgePromptLimit;
  return <SettingsSection title="Judge prompt">
    <Text style={{ color: theme.colors.foregroundMuted }}>Edit the instructions used for new assessments. {"{{checks}}"} inserts enabled checks, {"{{allowedNote}}"} explains disabled checks, and {"{{patterns}}"} lists valid verdict patterns. Session-intent guidance and conversation evidence are always appended automatically. Keep the JSON response instructions so Juke can read the verdict.</Text>
    <TextInput accessibilityLabel="Judge prompt" multiline textAlignVertical="top" value={draft}
      onChangeText={setDraft} editable={!saving} maxLength={JudgePromptLimit}
      style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 8, padding: 12, minHeight: 240, maxHeight: 480 }} />
    {!valid && <Text accessibilityRole="alert" style={{ color: theme.colors.foreground }}>Enter a non-empty prompt of at most {JudgePromptLimit} characters.</Text>}
    <SettingsCard>
      <SettingsAction label="Apply prompt changes" actionLabel="Save prompt" disabled={saving || !valid || draft.trim() === value} onPress={() => onSave(draft.trim())} />
      <SettingsAction label="Restore the original instructions" actionLabel="Reset to default" disabled={saving || (value === DefaultJudgePrompt && draft === DefaultJudgePrompt)} onPress={() => { setDraft(DefaultJudgePrompt); onSave(DefaultJudgePrompt); }} />
    </SettingsCard>
  </SettingsSection>;
}
