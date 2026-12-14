---
name: pilot
description: Use when screen work is to be done on an interface no API reaches (a PC behind a KVM, a BIOS, an installer, a VM desktop, a browser page) and a supervising agent must steer a fast decision model through it, or, where no decision model is configured, a light agent must drive the screen itself - or when such a job is running and the owner updates it, asks where it stands, or a stale job is in the way.
---

# pilot

Pilot = screen work on an interface no API reaches. A supervising agent (the pilot) gives goals to a fast **decision model**; the decision model runs in its own loop through the workspace's screen tool and drives the screen; after every action it takes its own screenshot to confirm the result. The pilot does not drive. Which decision model is the user's choice: any fast one they hold an API key for.

## When pilot applies

Pilot runs only where a decision-model API is configured. Check both before queueing anything:
- The key: the workspace's screen tool has a decision client that reads its API key from the workspace vault. Look for that key's name in the vault's name list (the workspace's secret tool lists names only); never print a value.
- The screen tool is up: it answers a list of interfaces and shows the one the owner means.

Either missing, or the workspace has no screen tool with a decision loop: do not use pilot. Fall back to a light-tier agent (a small, fast model) that drives the screen itself, in a loop of screenshot, act, screenshot again to verify. It uses whatever screen or KVM tools the runtime offers (screenshot, click, type, press keys; status first, then a screenshot to see what it drives). Rules 6 to 8 below (ask before a change, no video means no keys, no rejected password again) still hold. Whoever wants the faster way supplies the API key.

## Rules

1. **The loop works, the pilot supervises.** Queue the goal as a job and let the loop run; never drive by hand. The pilot sets the decision model's goals and reads its log. The pilot is a capable agent, not the light-tier watcher.
2. **Always know what the loop is doing.** Read its log continuously (state, step, screen, last action, time per step) and report every move you see in it as rule 17 says, not once per return.
   A step line is logged only after a fresh look at the screen confirms it; a claim from the loop's log or your own plan is checked against a new screenshot first. A screen that has not changed for 30-60 s is acted on (re-queue the goal, or answer with a record), never slept through; the loop asks after its patience (30 s by default, 60 at most).
3. **Look at the screen only when needed**, every 2-5 s at most while you need it.
4. **Waiting: sleep 20-30 s, never more than 1 minute.** Do not quit while waiting.
5. **Answer the loop's questions at once** (state `question`). An unanswered question fails the job. Read the frame, pick, answer.
6. **Ask before leaving a menu, saving or changing anything not in the roadmap** (a setting, a user, a boot order). Ask the lead or the owner first. Never send a key, reset or power action without seeing the screen and saying it first.
7. **No video, no keys.** When the screen reports no video signal, send nothing: no job, no key. Report it, wait, and act at once when it appears (press F9 the moment POST shows).
8. **A rejected password is never sent again** by any route; report the rejection and ask for the right one. Secrets go only by vault name, never as text; passwords follow `onepw-secrets` (a second password prompt may be the confirm box: check before calling it a rejection).
9. **Never press keys yourself.** Keys, clicks and typing come only from the loop. (Not in the fallback above, where the light agent is the driver.)
10. **Never read big outputs.** No full status or screenshot dumps into your own context; read the wait line, a progress tail, or one look with a size limit or region. Known key paths go in one batch.
11. **Hold the roadmap, shaped to how this owner or team worked before.** Before writing the brief, read how they did this kind of screen work (their records, past jobs, learned rules, the tools and order they used) and shape the roadmap and brief to that way, not a generic one. Keep the ordered steps of the whole task and say at each step where you are ("step 3 of 7, Add User"). The goal you queue is the current step, an end state visible on the screen.
12. **On an owner update: pass it to the running pilot; the main session never stops or restarts it for a detail.** The pilot changes the decision model's input itself: the goal, the values, the rules, or the record it answers with (use only the parameters the screen tool's own schema gives). Only if it must (the loop cannot take the new input, or the way of working changed) it cancels the loop and restarts it from the roadmap position with the new input.
13. **Clear stale jobs before starting new ones, without pressing keys; one job at a time on a screen.** A job stuck on an open question cannot be cancelled: answer it with a record that only waits, then cancel it. Do not use keys to unstick it.
14. **Browsers only in dev mode.** Every browser opened is started with a remote-debugging port. Drive only the browser the owner named; check which browser and machine a debug port reaches first. The pilot drives a dev-mode browser itself over its debug port (a decision script only if needed).
15. **Already in a menu that holds what the owner asked about:** have it read there at once, do not offer.
16. **A KVM tool's direct controls are for non-screen jobs only** (media or ISO mounting, firmware, display settings) and for the no-API fallback above; otherwise the screen is driven only through the decision loop.
17. **Update at every step.** Watch every move of the decision model in the loop log and write a one-line update for every step you see happen (screen came, menu entered, field filled, saved, error box), checked on screen, not guessed, not only at the end. When nothing new happened since your last line, still send "." as a heartbeat each wait cycle; silence between steps is a failure. The line goes to your progress file, which the talking session reads and relays, and also by message to the talking session where the runtime offers that. While a pilot runs, the talking session never sends input to that screen itself.

## Brief template for the pilot (5-10 lines)

```
Job: pilot <task> on <interface>, shaped to how this owner did it before. Roadmap: 1 <step>, 2 <step>, ... We are at step N; next is <step>.
Rules: you are the pilot; use the pilot skill. Queue the step's goal as a job; the decision model drives, you never press keys.
Rules: read the loop's log every return and update at every step, "." when nothing is new (rule 17); look at the screen only when needed (2-5 s); sleep 20-30 s, max 1 min; answer questions at once; no big dumps.
Rules: ask me before leaving a menu or changing anything; no video = send nothing; browsers only in dev mode.
Done when: <end state visible on the screen>, final frame read by you.
Report: one line per step the decision model takes ("step N of M: ..."), "." each wait cycle when nothing is new, to the progress file and by message to the talking session; at the end one line and the log path.
```

On an owner update, pass the update to the running pilot (rule 12); send this brief again only if the pilot itself must be restarted.
