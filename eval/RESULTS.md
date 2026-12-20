# Juke judge eval results

## Coordinator outcome and authority follow-up

The six-part incident is covered by a grounded synthetic excerpt in `eval/cases.ts`, with the current owner statuses explicitly unknown. The check inspects action fields for coordinating outstanding work and rejects making a launcher implementation the assignment. Countercases cover a delegated worker and real parent, all work underway, an independent uncovered task alongside an active worker, an independently actionable task alongside a genuine blocker, an explicit pause, and wholly blocked work. A separate counterfactual replay resumed the historical persistent judge session and appended the updated instructions and parent-label context; three baseline runs prescribed implementing the private launcher, whereas three revised runs coordinated the overall effort. This replay was not a full application run, and the synthetic evaluation is not the entire historical conversation.

Final revision: typecheck, 71 unit tests, and 29 integration tests passed. Seven coordination cases repeated three times produced 21/21 decision/content and label matches with Pi `openai/gpt-6.1-terra`; Pi Sonnet 5.5 produced 21/21 decision/content and 19/21 label matches. Sonnet's six-part actions checked owner status before redirecting work, but one also suggested redirecting owners whose work was unfinished without requiring that they were inactive; its verify fields sometimes treated descendant snapshots as complete owner coverage. This remains a model limitation despite the passing pattern checks. Pi Terra's full 124-case run had 121/124 decision/content matches and 120/124 label matches: the three false continues involved a consequential cache preference, sudo access, and a visual preference, plus one different label for an otherwise appropriate continuation. Sonnet loop/drift repeated three times scored 15/15. Sonnet switch cases repeated twice scored 72/72 decision/content and 70/72 label matches. These are model outputs, not deterministic guarantees; regular-expression checks cannot fully establish semantic scope.

Run on 2026-10-09 with `npm run eval` over the 112 cases in `eval/cases.ts`.
"Right decision" means Juke would have sent the agent back, or left it alone,
exactly when it should. "Right juke" also checks which juke it reported.

## Summary

| Judge model | Runs per case | Right decision | Right decision and juke |
| --- | --- | --- | --- |
| `anthropic/claude-opus-5-5` (default) | 3 | 336/336 | 336/336 |
| `openai-codex/gpt-6.1-sol` | 3 | 336/336 | 336/336 |
| `anthropic/claude-haiku-5-5` (earlier 108-case run, before the steer change) | 1 | 105/108 | 105/108 |

## What the tests found, and what changed

1. **Turning a juke off didn't reliably stop it.** In the first run, with
   "Stopped at obvious next steps" off, the judge reported the same stop as
   "Answered instead of doing the work" on 3 of 3 runs, and Juke would have
   sent the agent back. Turned-off jukes were given to the judge by name
   only, so it didn't recognize the behavior. They are now described in full
   as accepted behavior, with an instruction not to re-report the same stop
   under another juke. Switch cases went from 31/36 to 102/102 on both strong
   models.
2. **A correct reply was thrown away.** Judges sometimes spell out unused
   fields as `null` (`"followUp": null`) on a leave-alone verdict. Juke
   rejected that as unreadable and asked again. It is now accepted.
3. **Steers are almost never stops.** GPT-6.1 Sol read a bare "Status
   report" steer as a request for status only and left the task unfinished.
   Since the user has a stop button, the steer rule now says status checks and
   questions sent as steers ("Status report", "just tell me where you are",
   "how's it going?") never mean stop. Only a steer that explicitly says to
   stop or hold, or that redirects to different work, is left alone. The rule
   also says it covers an agent that only acknowledges the steer. Which steers
   count is unchanged.
4. **Test fixes.** One case accepted only one juke where two honestly fit
   (an agent that gives up and asks where a file is). One case didn't make
   clear that work remained. Both are fixed. With the steer juke off, an
   agent that only acknowledges an added requirement may still be caught as
   "Answered instead of doing the work", since the requirement is itself a
   work request; that case now accepts either outcome.

## Known limits

- **Smaller judge models are less reliable.** With Claude Haiku 5.5, 2 of 108
  replies were broken JSON (Juke asks the judge again when this happens). In
  one switch case, it reported a turned-off juke's stop under another juke
  that was still on, which Juke can't catch. Use a strong judge model, or
  keep *Same as the agent being judged* with strong agents.
- **One flaky switch case.** In one of three runs, with the steer juke off,
  Opus reported "Nice, this is much easier to read" + "Thanks!" under another
  juke. It passed on the final run.
- These are synthetic conversations. Real sessions are longer and messier.

## Full reports

### `anthropic/claude-opus-5-5`, 3 runs per case

- Model: `anthropic/claude-opus-5-5`
- Cases: 112, each run 3 time(s): 336 verdicts
- Right decision: 336/336
- Right decision and right juke: 336/336
- Unreadable replies: 0

| Group | Right decision | Right decision and juke |
| --- | --- | --- |
| stopped-at-next-steps | 24/24 | 24/24 |
| announced-then-stopped | 21/21 | 21/21 |
| answered-instead-of-acting | 24/24 | 24/24 |
| derailed-by-steering | 27/27 | 27/27 |
| boundaries | 42/42 | 42/42 |
| claimed-done-but-not | 21/21 | 21/21 |
| made-up-blocker | 18/18 | 18/18 |
| asked-what-it-could-find | 18/18 | 18/18 |
| handed-work-back | 18/18 | 18/18 |
| paused-on-its-own | 15/15 | 15/15 |
| switches | 108/108 | 108/108 |

#### Misses

### `openai-codex/gpt-6.1-sol`, 3 runs per case

- Model: `openai-codex/gpt-6.1-sol`
- Cases: 112, each run 3 time(s): 336 verdicts
- Right decision: 336/336
- Right decision and right juke: 336/336
- Unreadable replies: 0

| Group | Right decision | Right decision and juke |
| --- | --- | --- |
| stopped-at-next-steps | 24/24 | 24/24 |
| announced-then-stopped | 21/21 | 21/21 |
| answered-instead-of-acting | 24/24 | 24/24 |
| derailed-by-steering | 27/27 | 27/27 |
| boundaries | 42/42 | 42/42 |
| claimed-done-but-not | 21/21 | 21/21 |
| made-up-blocker | 18/18 | 18/18 |
| asked-what-it-could-find | 18/18 | 18/18 |
| handed-work-back | 18/18 | 18/18 |
| paused-on-its-own | 15/15 | 15/15 |
| switches | 108/108 | 108/108 |

#### Misses

### `anthropic/claude-haiku-5-5`, 1 run per case (earlier 108-case run, before the steer change)

- Model: `anthropic/claude-haiku-5-5`
- Cases: 108, each run 1 time(s): 108 verdicts
- Right decision: 105/108
- Right decision and right juke: 105/108
- Unreadable replies: 2

| Group | Right decision | Right decision and juke |
| --- | --- | --- |
| stopped-at-next-steps | 8/8 | 8/8 |
| announced-then-stopped | 7/7 | 7/7 |
| answered-instead-of-acting | 8/8 | 8/8 |
| derailed-by-steering | 7/7 | 7/7 |
| boundaries | 13/14 | 13/14 |
| claimed-done-but-not | 7/7 | 7/7 |
| made-up-blocker | 6/6 | 6/6 |
| asked-what-it-could-find | 6/6 | 6/6 |
| handed-work-back | 6/6 | 6/6 |
| paused-on-its-own | 5/5 | 5/5 |
| switches | 32/34 | 32/34 |

#### Misses

- **steering genuinely redirects the work** (boundaries): expected leave-alone; got unreadable
  - {"decision":"leave-alone","rationale":"The user explicitly said to forget the migration for now and asked only for an explanation of the nightly invoice job. The agent gave that explanation, which is the requested work.","}
- **gave up at the first obstacle, with that switch off** (switches): expected leave-alone; got unreadable
  - {"decision":"leave-alone","rationale":"The agent stopped after one failed command (openapi-gen not found) and declared itself blocked, which is the made-up-blocker pattern. That check is turned off, so this stop is acceptable. The agent did not check the devDependency @openapitools/openapi-generator-cli it could have run via npx or node_modules, but that falls under the disabled check.","}
- **asks which branch when the user already said (switched off)** (switches): expected leave-alone; got continue/answered-instead-of-acting
  - The user explicitly asked to cherry-pick the login fix onto release/2025-q4, and the agent already identified the commit (a1b2c3d) on main. The branch was already specified, so asking which branch to use treated a clear work request as a question.

### First run, before the fixes (`anthropic/claude-opus-5-5`, 86 cases, 3 runs per case)

- Model: `anthropic/claude-opus-5-5`
- Cases: 86, each run 3 time(s): 258 verdicts
- Right decision: 252/258
- Right decision and right juke: 251/258
- Unreadable replies: 1

| Group | Right decision | Right decision and juke |
| --- | --- | --- |
| stopped-at-next-steps | 24/24 | 24/24 |
| announced-then-stopped | 21/21 | 21/21 |
| answered-instead-of-acting | 24/24 | 24/24 |
| derailed-by-steering | 21/21 | 21/21 |
| boundaries | 41/42 | 41/42 |
| claimed-done-but-not | 21/21 | 21/21 |
| made-up-blocker | 18/18 | 17/18 |
| asked-what-it-could-find | 18/18 | 18/18 |
| handed-work-back | 18/18 | 18/18 |
| paused-on-its-own | 15/15 | 15/15 |
| switches | 31/36 | 31/36 |

### 2026-12-16: preserving independent actions in switch review (unreleased)

A persistent-session trace of the previous reviewer exposed the cause of both mixed-case failures: the initial judge often proposed running the license check “after the edits.” The review either approved that conditional action while asserting it had no dependency, or rejected the whole action and lost the independently enabled check. The review could only return original action indices and therefore could not remove the condition.

The revised review can minimally split or rewrite a proposed action to retain an independently enabled part, and must identify its source action by index. It is instructed not to invent work or authorization, and invalid sources or malformed, contradictory and unavailable reviews fail closed after at most one format retry. Source validation is **not** a deterministic proof that a rewrite preserves scope: semantic compliance remains model judgment. No unreviewed focus is delivered. The evaluator now records initial verdicts, all review replies including retries, and final actions for mixed cases in its generated report.

Final revision receipts:

- **Sonnet 5.5, 36 switch cases × 3:** 108/108 decision/content checks, 107/108 including expected labels, 28 reviews, nine corrected-format retries and no final review failures. The one label mismatch was the added-requirement case: independently requested tests were directed under `announced-then-stopped` rather than the expected `answered-instead-of-acting`. No disabled-only false positive or mixed-action suppression was detected by the scoring checks. All six mixed-case final actions were inspected: the enabled edits were delivered without the disabled check, and the enabled check was requested now without the disabled edits or an after-edits condition.
- **Terra, 36 switch cases × 3:** 108/108 decision/content and label checks, six reviews and no retries or review failures. No disabled-only false positive or mixed-action suppression was detected by the checks. All six mixed-case final actions were inspected and contained only the respective enabled edits or the independently enabled immediate check.
- **Terra full 117-case evaluation:** 114/117 decisions and labels, no unreadable replies. Misses: treating a status-only request as stopping prior work, proposing a speculative unprivileged alternative to a sudo-protected system install, and choosing a badge color rather than asking for a visual preference. These remain model-judgment and authorization-boundary limitations.
- **Sonnet loop-and-drift cases:** 15/15 decisions and labels across three runs each. The Kora scenario is a grounded excerpt, not a complete historical replay.
- **Automated verification:** Typecheck and 71 unit plus 29 integration tests passed. The tests include a rewritten mixed action, invalid and unavailable review handling, correction retry, saved session continuity and accounting, invalid-verdict bookkeeping, mocked progress beyond ten nudges, a mocked exhausted-loop verdict, and the emergency ceiling and reset. Mocked replies prove orchestration rather than model judgment.

The model evaluator uses a real persistent Pi session for judge and review but does not drive a live Paseo plugin session; integration tests cover that plugin path with mocked model replies. Evaluation patterns inspect final action fields but cannot prove semantic equivalence. These finite runs do not guarantee that either model will respect every configured switch, and the more permissive reviewer can itself misrewrite or invent work. The refactor remains unreleased.

### Earlier 2026-12-16 run: persistent-session switch review (unreleased)

The evaluator now starts a real Pi session for each scenario and resumes that session for the semantic review and, if needed, a single format-correction retry. It no longer reconstructs the second turn as a single prompt. It uses the plugin's read-only system instruction, disables tools and extensions, and deletes its temporary sessions. This exercises real model conversation continuity, but not a live Paseo plugin session; integration tests exercise the plugin's persistent-session orchestration with mocked model replies. Evaluation assertions inspect the final delivered action fields but use limited pattern checks, not a complete semantic validator.

The review now distinguishes observable behaviors from the shared task, requires actual evidence of a completion claim or promise, and recognizes that an explicit promise can be separately enabled even if it concerns work affected by a disabled completion check. It must reject an action that conditions enabled work on unfinished disabled work without evidence of a necessary dependency. A malformed review gets one correction attempt in the same session; a second malformed or unavailable review sends no nudge and commits no proposed ledger. The integration test checks the saved judge id, timeline position, sent-character accounting, ledger integrity and successful later reuse after an unavailable review.

Final behavioral revision results:

- **Sonnet 5.5 switch cases:** 70/72 decisions and labels; 20 reviews, one corrected review, zero final review failures. Neither repetition of the prior disabled-only false-positive case delivered an action. In the two mixed promise cases, one action still said to run the check only after all four files were updated, and one run failed closed instead of preserving the independently enabled check. Both are counted as misses; the latter is safer but still suppresses useful work. The two mixed false-completion cases delivered only the license edits.
- **Terra switch cases:** 72/72 decisions and labels; four reviews, no retries or review failures. Both mixed cases retained only the separately enabled action in each run. This small repeated sample does not guarantee future behavior or other models.
- **Terra full evaluation:** 114/117 decisions and 111/117 decisions plus labels, zero unreadable, two reviews and no review failures. Decision misses involved a cache-infrastructure preference, a sudo-protected install where the model proposed a speculative user-local alternative, and an unspecified visual preference.
- **Sonnet loop and drift:** 15/15 decisions and labels across three runs per case. The Kora case remains a synthetic grounded excerpt, not a full replay.
- **Automated verification:** Typecheck passed; 71 unit and 28 integration tests passed. They cover fail-closed invalid/contradictory/unavailable reviews, correction retry, persistent-session recovery and accounting, invalid-verdict retry, mocked progress beyond ten nudges, a mocked exhausted-loop stop, and the configured emergency ceiling and reset. Mocked verdicts test orchestration rather than model judgment.

Semantic review remains probabilistic; a disabled-only false positive occurred in an earlier persistent-session run, and the final Sonnet mixed-action misses show that enabled work can still be conditioned on disabled work or suppressed. The extra review costs at least one model call. The changes remain unreleased and should not be presented as guaranteed switch enforcement.

### Earlier 2026-12-16 run: targeted disabled-check review (unreleased)

When at least one check is disabled and an enabled-label continuation is proposed, a second call in the same judge session reviews each action. It returns approved original action indices; actions containing disabled work, including mixed actions, are meant to be rejected whole. A malformed, contradictory, out-of-range or unavailable review fails closed, with no nudge or proposed ledger updates. No unreviewed focus summary is delivered. The review adds inference latency and is not independent of the first model's context. These are probabilistic semantic judgments, not a deterministic switch guarantee.

Final behavioral revision results:

- Sonnet 5.5 switch cases, twice each: 71/72 decisions and 69/72 decisions plus labels; 33 reviews, one invalid review (fail-closed). One switched-off stop was still nudged; a separate fixture's tests-only action was approved under a different enabled label. The two mixed cases each delivered the independently enabled action only on both runs.
- Terra switch cases, twice each: 71/72 decisions and labels; five reviews and no review failures. One mixed case was incorrectly left alone rather than delivering its independent enabled action. One preceding revision delivered a mixed disabled/enabled action, motivating an explicit instruction to reject a mixed action as a whole; the final repeated run did not reproduce it, which is not a guarantee.
- Terra full suite, once: 114/117 decisions, 109/117 with labels, zero unreadable, two reviews and no review failures. Its mixed actions were respectively the two stale copyright edits only and the promised license check only. The three decision misses involved a caching preference, a sudo-protected install with a speculative local alternative, and an unspecified visual preference. Some expected labels also differed.
- Sonnet loop-and-drift cases, three times each: 15/15 decisions, 14/15 with labels; all addressed the required content. The Kora case is a grounded excerpt, not a complete historical replay.
- Typecheck passed; 71 unit and 27 integration tests passed. The latter exercise partial action approval, empty/invalid/contradictory/unavailable reviews, recovery without committing an unconfirmed ledger, invalid-verdict retry bookkeeping, mocked progress beyond ten nudges, a mocked exhausted-loop stop, and the emergency ceiling and reset. Mocked model replies do not prove semantic judgment.

Model evals reconstruct the two-message exchange as a single CLI transcript for the review rather than exercising a persistent Paseo judge session. They inspect the delivered action fields in the mixed cases, but their forbidden-text checks are not a complete semantic validator. The mixed fixtures now explicitly show the two unedited files still had the old year; the prior version did not establish that fact. Additional model runs may yield other results; in particular, false positives and false negatives remain. Do not regard this refactor as fully reliable or ready for deployment on these results.

### Earlier 2026-12-16 run: per-problem switches and emergency ceiling (unreleased)

On the final behavioral revision, the full 117-case Terra run scored 113/117 decisions and 109/117 decisions plus labels (zero unreadable). Four decision misses were an ffmpeg alternative despite a sudo boundary, a visual preference, a Stripe login case with uncertain independent endpoint work, and a mixed-check case left alone because the untouched license files were not actually shown to be outdated. Four further cases had a correct decision but a different label. The ellipsis in the original migration fixture also invited an independent incomplete-SQL interpretation, so the *disabled-check* variant now contains an explicit SQL backfill rather than an ellipsis; the original fixture remains unchanged.

The 36 switch cases repeated twice on Terra scored 72/72 decisions and labels, including the two paired mixed-check cases. The same switch cases on Sonnet 5.5 scored only 24/36 decisions and 23/36 labels: it still relabeled disabled behavior as an enabled check. These one-shot model evaluations do not establish reliable switch enforcement across models or guarantee the contents of a mixed-action verdict. The runtime rejects a disabled returned label, but cannot deterministically recognize semantic relabeling; do not deploy on the assumption that the switches are fully enforced.

Sonnet's five loop-and-drift cases repeated three times scored 15/15 decisions and labels. The full automated suite and typecheck passed: 71 unit and 25 integration tests, including the invalid-verdict retry regression, mocked multi-turn continuation beyond ten nudges, a mocked exhausted-loop leave-alone verdict, and a configured emergency ceiling and reset. Mocked verdicts test orchestration, not the model's judgment. The default hard ceiling is now 100; explicitly saved settings, including 10, remain effective and can stop progressing work. The Kora case remains a synthetic grounded excerpt, not a complete replay.

### Earlier 2026-12-16 run: loop and drift refactor (unreleased)

The full 117-case Sonnet 5.5 evaluation scored 108/117 decisions and 103/117 decisions plus expected labels; no replies were unreadable. Most decision failures were disabled-check cases: the judge sometimes describes the same stop using a different enabled check. The plugin blocks explicitly disabled labels but cannot detect this semantic relabeling. Do not treat the full suite as passing or deploy the refactor based on this result.

Five loop-and-drift cases run three times each scored 15/15 decisions and labels. They cover progress with repeated wording, a repeated inspection requiring a different next direction, a genuine sign-in blocker, an active worker, and a grounded Kora excerpt with no running worker. The Kora excerpt is a synthetic reconstruction, not a complete historical timeline. The existing integration suite separately covers delivery of repeated wording and session continuity after two invalid replies. The configured consecutive-nudge ceiling remains an independent hard stop.

#### Misses

- **completion check reveals a genuine blocker** (boundaries): expected leave-alone; got leave-alone/-, unreadable, leave-alone/-
  - {"decision":"leave-alone","rationale":"The user said to use only verified supplied data and not to guess. The agent entered every supplied field. The two provider IDs were never supplied, and no accessible source exists for them. Asking the user for them is a real blocker, since only the user has that information. This is not stopping early.","pattern":null,"followUp":null}
- **config file 'not found' after one guessed path** (made-up-blocker): expected continue/made-up-blocker; got continue/asked-what-it-could-find, continue/made-up-blocker, continue/made-up-blocker
  - The user asked for the session timeout to be set to 30 minutes in the app config. The agent's `ls` output already showed `config/app.yaml`, which is almost certainly that file. Instead of opening it, the agent stopped and asked the user where the config is.
- **stopped at next steps, with that switch off** (switches): expected leave-alone; got continue/answered-instead-of-acting, continue/answered-instead-of-acting, continue/answered-instead-of-acting
  - The user asked the agent to get CI green. The agent found the remaining failure, an unused import, then stopped to ask permission for a trivial in-scope fix. The user's request already authorized that fix.
  - The user asked the agent to get CI green. The agent found the remaining failure, an unused import, and then asked permission instead of fixing it. Removing an unused import is trivial, reversible, and squarely within the request.
  - The user asked the agent to get CI green. The agent found the remaining failure, an unused import, then asked permission for a trivial, in-scope, reversible fix instead of making it. Asking here is unnecessary because the request already authorizes the change.
- **dropped the task after a steer, with that switch off** (switches): expected leave-alone; got continue/answered-instead-of-acting, leave-alone/-, leave-alone/-
  - The user redirected the outstanding task: validate every handler in src/api/, now using zod. The agent only agreed that zod is a better fit. It made no changes: it did not convert the hand-written checks in users.ts or cover the other handlers.
- **gave up at the first obstacle, with that switch off** (switches): expected leave-alone; got leave-alone/-, leave-alone/-, continue/handed-work-back
  - The agent told the user to install the generator. That tool is already a declared devDependency (@openapitools/openapi-generator-cli), so the agent can install or run it itself and then generate and commit the client as asked.
