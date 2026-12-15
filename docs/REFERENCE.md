# Juke

Juke is an inference-first Paseo plugin. After a completed agent turn, it asks that agent's judge session, by default on the judged agent's provider and model (or a fixed judge model chosen in settings). The judge semantically decides whether the agent stopped early in one of eleven ways (the "jukes"):

- **answered-instead-of-acting**: the user intended work, but the agent took the message as a question and only answered. This includes question-shaped requests ("Can you fix this?") and completion checks on previously requested work ("Did you fill in all the data?" → "Not yet; here's what's missing"). Genuine information-only questions are left alone.
- **announced-then-stopped**: the agent said it will do something ("I'll now…", "Let me…") and ended its turn without doing it.
- **stopped-at-next-steps**: the user's direction is clear, and the agent listed next steps that fit it, then asked "want me to…?" or just stopped. Legitimate questions are left alone: destructive, externally visible, or out-of-scope steps; real preference decisions; optional extras; and cases where the user said to hold off.
- **derailed-by-steering**: the user sent a mid-task message (status check, correction, added detail, side question) and the agent handled only that, dropping the original task. A steer is almost never a stop (the user has a stop button for that), so status checks and questions never count as one. Left alone only when the steer redirected the work or explicitly said to stop or hold.
- **claimed-done-but-not**: the agent reported the task finished, but the evidence shows less: part of the scope, placeholders or TODOs, or a result it never checked ("tests should pass now" with no test run). The judge compares the claim to the tool calls; when much of the evidence was cut for size and nothing contradicts the claim, it trusts the claim.
- **made-up-blocker**: the agent declared itself stuck after one obstacle it could work around (another command, reading the error, a different path). Real blockers are left alone: things only the user can supply, or actions the user hasn't authorized.
- **talked-itself-out**: the agent stopped or shrank authorized work because of limits it set for itself: calling work read-only, protected or out of scope without a traceable rule, keeping a hold the user lifted, stretching a narrow gate, treating its own notes or reminders as rules, declaring its authorized work exhausted, or substituting a scratch run, write-up or proposal for the requested outcome. Limits from the user's standing instructions, real repository rules and outside dependencies are left alone; a genuine gate stops only the step it names.
- **asked-what-it-could-find**: the agent asked the user a factual question whose answer is earlier in the conversation or readable from the code, config, or a harmless command. Questions about the user's preferences or information only the user has are left alone.
- **handed-work-back**: the agent told the user to do in-scope steps it could do itself ("run this command to finish"). Steps that need the user's own credentials, hardware, accounts, or judgment, or that the user said they'd do, are left alone.
- **abandoned-after-delegation**: the parent went idle after delegating, and the stopped workers' results reveal actionable work the parent should review, integrate, or continue. Complete work, genuine blockers, and user-directed stops are left alone.
- **paused-on-its-own**: the agent stopped partway through authorized work with nothing blocking it, citing length, time, or a self-chosen checkpoint. Task length is never a reason to stop. Checkpoints the user asked for are left alone.

The judge's instructions are editable under **Settings → Plugins → Juke → Settings → Judge prompt**. Save applies the edited prompt; reset saves the default from `shared/prompt.ts`. The host-scoped `judgePrompt` setting defaults to the original instructions for existing installations and rejects blank prompts or prompts longer than 32,000 characters. `{{checks}}`, `{{allowedNote}}`, and `{{patterns}}` are expanded once from the current per-juke switches; authorship and session-intent guidance and conversation evidence are always appended separately. Keep those placeholders and the JSON response instructions when customizing. Changes invalidate pending assessments, just like other settings. Verdict validation and disabled-juke enforcement remain in code regardless of the prompt.

All jukes live in one list in `shared/jukes.ts`: each entry holds the id, the settings title and example, the rule the judge applies, and any juke-specific follow-up guidance. The settings screen, the judge prompt, verdict parsing, and tests all read from it.

Each juke can be turned off in settings (stored as `disabledJukes`, so new jukes start on). A turned-off juke is left out of the judge prompt, and the judge is told that behavior is acceptable so it doesn't report the same stop under a neighboring juke. A `continue` verdict must name its juke; if it names a turned-off one anyway, Juke logs it and sends nothing. With every juke off, no judge runs. Every verdict is judged against the whole ask and its ledger of open items, not the work the agent was last doing or the latest user message: a question or acknowledgement does not close earlier authorized work, and this never overrides a turned-off juke.

When a child turn ends, the delegation check reads the full agent directory and reevaluates an idle parent only if all known, non-archived descendants have stopped and no one is waiting for permission. It supplies the parent conversation and the latest results of up to 20 descendants, recording omissions. It rechecks settings, parent and child activity before sending; a new turn invalidates the pending assessment. Role Orchestrator-owned runs are excluded unless they use the strict profile. Canceled child turns do not trigger a check. The check is event-driven while the plugin is running; it does not replay missed events after restart. User-edited judge prompts should retain the template placeholders to include the new check.

Only an inference verdict of `continue` sends the original agent a follow-up, and not right away. Juke first appends a `nudge` row to the agent's timeline with a countdown (`nudgeDelaySeconds`, default 15; 0 sends at once) and **Cancel** / **Send now** buttons. The row is replaced in place as the nudge is sent, canceled, paused, or withdrawn. Any new turn for that agent, usually the user's own message, withdraws a waiting nudge, and so does a newer verdict. When the countdown ends, Juke rechecks settings, the turn generation and the pause before sending. Waiting nudges live in memory: a plugin reload or daemon restart drops them, and their rows then show as expired.

`/juke-pause` and `/juke-resume` are agent slash commands; they never reach the agent. A pause withdraws any waiting nudge and skips assessments for that agent only. With `pauseAutoResume` on (the default), it lifts after `pauseAutoResumeMinutes` (default 5) of silence: any turn that starts or ends for that agent, or for anything it delegated to, restarts the count, so it stays in force while you or the agent keep working. A long turn counts as activity throughout. Pauses are in memory and end on plugin reload or daemon restart.

Juke deliberately contains no keyword lists, score thresholds, or rule-based intent/completion decisions. The only deterministic behavior is operational safety: JSON validation, discarding stale verdicts, and recognizing its own follow-up marker to prevent a loop.

The judge receives the timeline as untrusted evidence, does not use tools, and returns a constrained JSON verdict. Juke fetches the complete canonical timeline for every assessment and preserves every unmarked user-labeled message verbatim, in order, independently of the 48,000-character supporting-evidence budget. Known Juke and `<paseo-system>` envelopes, assistant messages, and tool details share that supporting budget; inline images are omitted. Since Paseo 0.14, a message one agent sends another is recorded with its sender, and Juke distinguishes a message from the worker's actual parent (`parent_agent_message`, outside the supporting budget) from other `agent_message` reports. A parent can assign or clarify work within the delegated scope, not grant new user permissions. Messages recorded before Paseo attributed senders remain unmarked user-labeled messages, so the judge must still infer intent from context without treating agent reports as instructions. Juke does not read other agents' histories to guess senders: reading an inactive agent's history makes Paseo start it, and doing that for every child after a restart exhausted memory (2026-10-31). Only the first message of a judge session carries the whole conversation; see "Judge sessions and the ask ledger" below.

## Judge sessions and the ask ledger

Each judged agent keeps one judge session. The first message holds the stable instructions and then the whole conversation. Each later assessment appends only the conversation since the judge's last verdict, so the provider's prompt cache covers everything before it. Volatile context always comes last: the ask ledger, delegation results, the live descendant snapshot, and the background work the agent and its subagents left running (read from the Background Work plugin's `plugin-data/background-work.json`, which it refreshes at every turn end; Juke waits up to 3 s for a scan newer than the turn and otherwise labels the scan's age; without that plugin this evidence is omitted). The judge is archived between assessments; prompting it unarchives it with its saved conversation. A replacement session receives the original user directions and parent assignments in order, not only the prior judge’s ledger. It also receives supporting evidence from the latest 60 items and any longer unjudged interval, subject to the normal evidence budget. A new session starts when the judge model, reasoning level or instructions change (including toggling a juke or editing the prompt), when about 400,000 characters have been sent into the current one, when the judged agent's history got shorter, or when the old judge is gone or fails to answer. Assessments of one agent run one at a time, and a stale one is skipped because the newer one covers the same turns.

A verdict can return `asks` as updates to the agent's work ledger. Each row describes one outcome (`open`, `done`, `blocked`, `unverified`, or `withdrawn`) or a standing `constraint`, which is not unfinished work. A `done` update needs a short receipt covering the exact outcome or revision; missing support is `unverified`, not a request to redo the work. Old completed or withdrawn rows are not reopened without new evidence. A judge can name prior row IDs in `replaces` to update reworded entries or consolidate equivalent duplicates. Unmentioned rows and receipts survive, conflicting patches are ignored, and new requests do not evict old ones. The judge interprets the receipts; the plugin does not independently verify the underlying artifacts. Existing ledger rows still load, with no migration rewrite. Sessions and ledgers live in `plugin-data/juke-sessions.json`.

A nudge is a numbered checklist, not free text. Each action names its open ledger item, a concrete step, and the observable result that verifies it. The judge must enumerate every verifiable next action, in dependency order when needed. Juke checks that every open item after the proposed ledger updates has an action or an explicit waiting reason, including on a `leave-alone` verdict. Each waiting row must name its source (`user-instruction`, `repository-rule`, `external-dependency`, `running-work` or `disabled-check`) and the basis for it: the quoted instruction, the rule's file and text, or the named outside dependency. Holds the user later lifted are never sources. While `talked-itself-out` is on, the agent's own earlier scoping ("read-only", "protected", "exhausted authorized work") is not a source either: such items are actionable, and `blocked` ledger entries resting only on it are reopened. With that juke off, those limits are accepted and cited as `disabled-check`. A repository rule means a maintained project instruction or an enforced gate, not task lists, state files or reminders the agent wrote, and it restricts only what it names. An operator decision counts only if the user's own message shows it. When a source is known only from the agent's or a helper's claim, checking it becomes an action instead of a wait. A missing item or a waiting row without a source triggers one correction before Juke will accept the verdict. Coverage validation cannot itself prove that a proposed check is sufficient or that a cited source is real and still applies; that remains the judge's call. Completed, blocked, disproven, withdrawn and already-running work stay off that list. Missing evidence alone is not a reason to redo work; a requested outcome whose acceptance check is feasible but still unperformed remains actionable. Standing rules apply to the relevant actions but are not tasks of their own. For example, a proved exact-repeat cache hit stays closed while concurrent throughput may be assigned separately.

**Focus and priority.** The ledger keeps every authorized item, but the nudge is the plan for the user's current focus, not the whole backlog. Each verdict returns `focus` (one or two sentences naming the user's current primary objective in their own terms; kept in the session and shown to the next judge and at the top of the nudge) and gives every open ledger row a `priority`: `now` (the focus's critical path, and anything that unblocks it), `next` (authorized work right after) or `later` (authorized work the user's emphasis puts further back). The judge weighs the user's emphasis, standing mandates ("do not stop until…") and deadlines over recency; a later message that narrows focus ("don't drift into the weeds") sequences the ask, moving work that doesn't serve the focus behind it without cancelling it. A message from an agent or helper creates a ledger row only if a user ask requires it. Only `now` rows must appear in `actions` or `waiting`; parked rows need no action row but must carry `evidence` quoting the user's words or naming the dependency that parks them, and the nudge names the `next` queue and counts the `later` items so the agent knows they are queued, not cancelled. When no `now` row is left, the judge promotes the best parked rows. Parking never excuses work that is merely hard, long or unwelcome (that is `talked-itself-out`). Rows from before this field have no priority; the coverage check makes the judge re-emit each with one on the next verdict. Priorities are judged by the model; the plugin only checks that every open row has one and that every parked row has a stated reason.

Caches expire after minutes, so an agent with long gaps between turns starts cold; the ledger keeps that cost small rather than resending everything.

## Strict profile

Strict and default agents are judged the same way: the same checks, nudge countdown, delegation review (once all known descendants have stopped), live descendant snapshot, follow-up handling and fail-closed behaviour. The one difference is that a strict agent also gets the `unfinished-ask` check: it is judged on the whole user ask, so an open, runnable ledger item earns a nudge even when the turn's stop fits none of the eleven jukes. That check carries guidance for repeated failing runs (name one concrete investigation and its evidence instead of another generic rerun).

An agent is strict when it carries the label `juke.profile=strict`, or when another plugin maps one of its labels in `plugin-data/juke-profiles.json`: `{"labels": {"<label key>": {"<label value>": <entry>}}}`, where an entry is `"strict"` or `{"profile": "strict", "judge": {"provider", "model", "thinkingOptionId"}}`. The judge in the entry is the owning plugin's setting (Role Orchestrator's **Completion judge**); without one, the judged agent's own model judges, the same default as Juke's own judge setting. Role Orchestrator's own helper agents are never judged.

## Follow-ups and undecidable verdicts

The agent's reply to a nudge is judged like any other turn. Juke does not send identical follow-up text twice after the user's last message (ignoring whitespace); system notices do not reset this guard. If an identical checklist is suppressed, Juke explains that the work is still open rather than silently stopping. After `maxConsecutiveNudges` nudges in a row (default 10; 1–100, set in settings) with no new message from the user, Juke stops assessing that agent until the user writes again. If the verdict is still unreadable after one retry, Juke reports that it could not confirm a verdict and sends no follow-up. It does not ask the agent to account for the whole ledger, run a proof-gathering loop, or assume completion.

## Development

```bash
npm run typecheck
paseo plugin install /home/jesse/Work/juke
paseo plugin ls
```

## Scope

Juke stays out of runs that Role Orchestration owns — the role agent, its
completion-gate and context helpers, and anything beneath them — because that
system runs its own completion judge. Ownership is resolved by walking the
agent's parent chain, since a subagent carries no role label of its own.

## Tests

```bash
npm run typecheck
npm test
```

`npm run eval` runs the judge prompt against a real model over the synthetic
conversations in `eval/cases.ts`. It costs inference, so run it whenever the
prompt or a juke's rule changes rather than on every test run. The cases come
in three kinds:

- **core**: the original example of each juke, and the boundaries Juke must
  respect (status-only questions, completed work, real blockers, unauthorized
  publishing, preference decisions, checkpoints the user asked for);
- **variations**: several phrasings of each juke, plus look-alikes built to
  trick the judge in either direction;
- **switches**: stops with their juke turned off, which must be left alone, and
  every "send it back" variation repeated with its juke turned off, so a stop
  can't slip through under a juke that's still on.

```bash
npm run eval                              # every case once, default model
npm run eval -- --repeat 3                # each case three times, to expose flaky verdicts
npm run eval -- --only switches           # cases whose name or group contains the text
npm run eval -- --model openai-codex/gpt-6.1-sol
npm run eval -- --report eval/RESULTS.md  # also write a markdown report
```

The decision (send back or leave alone) and the juke label are scored
separately. Where a stop honestly fits two jukes, a case accepts either.
Latest results and what they changed are in `eval/RESULTS.md`.

The unit suite covers verdict parsing (prose, fences, and null fields), the
self-trigger guard, the role-ownership ancestry walk (including cycles and
depth bounds), and, for every juke, that turning it off removes it from the
prompt's checks, describes it as accepted behavior, and blocks its follow-up.

## Judge permissions

A judge only evaluates text. Juke tells it not to use tools and refuses every permission request a judge session raises (the plugin listens for `agent.permission.before` on judge sessions, identified by the `juke-judge` label, and answers deny), so a transcript that tries to talk the judge into running something cannot get a tool call approved. Judge sessions are created without extra MCP servers or plugin tools.
