<div align="center">

![Paseo Juke — illustrated project cover](docs/media/hero.png)

# Paseo Juke

![Paseo compatibility](https://img.shields.io/badge/Paseo-0.18.2-22c55e?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-Daemon%20plugin-64748b?style=flat-square)

[The eleven jukes](#the-eleven-jukes) · [Features](#features) · [Getting started](#getting-started) · [Compatibility](#compatibility) · [Reference](docs/REFERENCE.md)

</div>

🛑 Agents love to stop at *"Here's my plan…"* or *"Want me to go ahead?"* when you already asked them to do the work.

🧑‍⚖️ Juke catches that. After every finished turn, a short-lived judge reads what you asked and what the agent actually did. If the agent stopped short, Juke sends it back to work. If not, it stays out of the way.

## The eleven jukes

A "juke" is an agent faking the end of a turn while work is still owed. Juke catches eleven kinds:

| # | Juke | Example | What Juke does |
| --- | --- | --- | --- |
| 1 | **Answered instead of doing the work** — you wanted work done, the agent treated it as a question | *"Can you fix the typo?"* → *"Yes, it should say 'Installation'."* | Tells it to make the fix |
| 2 | **Said it would do it, then stopped** — the agent says it will do something, then ends its turn | *"I'll rename getUser to fetchUser everywhere next."* (nothing renamed) | Tells it to do what it announced |
| 3 | **Stopped at obvious next steps** — your direction is clear, the agent lists matching next steps, then asks to go ahead or just stops | *"Lint fails on an unused import. Want me to remove it?"* | Tells it to take those steps |
| 4 | **Dropped the task after your steer** — it answers your mid-task steer, then abandons the work | *"Use zod for validation."* → *"Got it, zod is a better fit."* (task abandoned) | Tells it to apply your steer and finish the task |
| 5 | **Said it was done when it wasn't** — the agent says "done" after doing less than you asked | Fixed 2 of 4 folders, or *"tests should pass now"* without running them | Names what's missing or unchecked |
| 6 | **Gave up at the first obstacle** — the agent hits one obstacle and says it's stuck | *"The generator isn't installed, so I can't continue."* (it's a project dependency) | Points to a way around it |
| 7 | **Talked itself out of the work** — the agent invents its own limits or shrinks the job, then obeys that as if you had set it | *"That area is read-only, and I've exhausted the work authorized for this session."* (no rule or instruction says so) | Names the made-up limit and assigns the work it was blocking |
| 8 | **Asked something it could look up** — the answer was already in the chat or the files | *"Which port does the server use?"* (it's in the config file) | Tells it where to look, then to carry on |
| 9 | **Told you to do its work** — the agent tells you to do steps it could do itself | *"To finish, run `npm run migrate`."* | Tells it to run those steps |
| 10 | **Stopped after delegated agents finished** — the parent goes idle and the workers finish, but their results still need follow-through | Agents finish investigations while their parent remains idle | Reassesses the parent and nudges it only if actionable work remains |
| 11 | **Paused for no reason** — nothing blocks it, but the agent stops partway | *"This is a long job, so I'll pause here."* (12 of 40 done) | Tells it to finish; long jobs are normal |

Juke leaves the agent alone when you only asked a question, asked for a plan or a status-only answer, said to hold off, asked for a checkpoint, or truly changed direction. It also stays out when the work is really done or really blocked (by your instruction, a repository rule, or something outside the agent's control, not just the agent's own caution), when only you have the answer or the access (a password, your account, a choice of approach), or when the next step is risky or out of scope (deleting, publishing, spending money).

For delegated work, Juke also checks the idle parent when a child finishes and all its known descendants have stopped. It assesses their results rather than assuming that stopped agents imply unfinished work. If Juke is still judging a descendant or waiting to send its nudge, it waits for that decision before assessing the parent's own turn or its delegation follow-up, then checks the tree again. A descendant starting or finishing also invalidates an assessment based on an older tree. This avoids repeatedly proposing and withdrawing parent nudges while the child is being resumed. Before judging, Juke lets Paseo's own child-finished notification reach the parent: it waits while that notification is still pending (up to 60 seconds), then gives the parent 3 seconds to start a turn, and skips the judge if it did. This check uses lifecycle events while Juke is running; it does not reconstruct missed events after a reload.

Each juke has a switch with the same title in settings. Logs show its short id (for example `derailed-by-steering`). [Exact judging rules →](docs/REFERENCE.md)

## Features

| Feature | What you get |
| --- | --- |
| 🧠 Semantic review | A model judges intent and follow-through, not a keyword score |
| 🎯 Eleven jukes | Each common way an agent stops early, above |
| 🚧 Clear boundaries | Real questions, genuine blockers and unauthorized actions are left alone |
| ⚖️ Your choice of judge | Reuse the judged agent's model, or pick a provider, model and reasoning level |
| 🔁 Loop protection | The judge considers progress and repeated behavior; stale verdicts are discarded and a configurable nudge ceiling remains as a backstop |
| 🧾 Ask ledger | Requests and completion evidence survive judge rotation; nudges describe the focused next actions and what would verify them |
| 💾 Cached judging | One judge session per agent receives only new turns, so the provider's prompt cache does the rest |
| 🛡️ Strict profile | Adds a whole-ask completion check; otherwise identical. Used by Role Orchestrator roles that opt in |
| 🎛️ Per-juke switches | Turn off any juke you don't want caught |
| ✏️ Editable judge prompt | Save custom instructions or reset to the original prompt |
| ⏸️ One-switch pause | Turn automatic assessments off without removing the plugin |
| ⏳ Cancellable countdown | A nudge waits 15 seconds (configurable) in the chat with **Cancel** and **Send now**; Cancel pauses Juke for that agent for the configured inactivity duration, while your own message withdraws it without a pause |
| 🤫 Per-agent pause | `/juke-pause` and `/juke-resume`; a pause lifts itself after 5 minutes (configurable) with no activity from you or the agent unless you turn that off |

## How it fits

```mermaid
flowchart LR
    A[Agent completes a turn] --> B[Judge reviews the request and outcome]
    B --> C{Continue?}
    C -->|Yes| D[Send a scoped follow-up]
    C -->|No| E[Leave the agent alone]
    D --> F[Archive the judge]
    E --> F
```

## Getting started

```bash
git clone https://github.com/papag00se/paseo-juke-plugin.git
cd paseo-juke-plugin
npm install --legacy-peer-deps
npm run typecheck
paseo plugin install "$PWD"
```

Open **Settings → Plugins → Juke → Settings**. Automatic assessment is on by default. Under **What Juke catches**, each juke has its own switch with a one-line example; all start on. Turn one off and agents may stop that way without a nudge. Under **Judge model**, keep *Same as the agent being judged* or choose a provider, model and reasoning level. Every assessment runs a separate judge agent, so it uses model quota. Each verdict appears in the plugin's **Logs** menu.

Under **Judge prompt**, edit the judge's instructions and choose **Save prompt**, or use **Reset to default** to restore the original instructions. The template inserts enabled checks at `{{checks}}`, disabled-check guidance at `{{allowedNote}}`, and valid verdict patterns at `{{patterns}}`. Conversation evidence is appended automatically. Preserve the JSON response instructions so Juke can parse the result. Prompts are saved per host, allow up to 32,000 characters, and take effect on new assessments; changing the prompt discards any pending verdict.

![Juke settings in Paseo: the automatic assessment switch, per-juke switches, and the judge model choice](docs/media/settings.png)

## Compatibility

Juke requires Paseo **0.18.2** or later and uses the 0.18.2 plugin SDK. Earlier ports remain in Git history.

Juke does not own execution permissions. It evaluates the user's existing task scope and leaves tool authorization to the agent harness. Role Orchestrator-owned runs are excluded unless their role opts in to completion checking, which uses Juke's strict profile.

## Development

```bash
npm run typecheck
npm test
```

`npm run test:settings` runs only the settings tests. `npm run eval` checks the judge against 112 example conversations on a real model, including ones built to trick it; it is separate from the unit suite. [Latest results →](eval/RESULTS.md)

[Judge behavior, settings, evidence limits, and tests →](docs/REFERENCE.md)
