---
name: pilot
description: Use when screen work is to be done on an interface no API reaches (a PC behind a KVM, a BIOS, an installer, a VM desktop, a browser page) and a supervising agent drives it - or when such a job is running and the owner updates it, asks where it stands, or a stale job is in the way.
---

# pilot

Screen work on an interface no API reaches. A supervising agent (the pilot, a capable agent, not a light-tier watcher) drives every screen itself, key by key, reading every frame: screenshot, read, one action, verify on a fresh screenshot, one-line milestone. That is the default and needs no setup beyond the screen or KVM tools the runtime offers.

A fast **decision model** that runs the loop for the pilot exists as an opt-in **beta**. It is **off by default**; the owner turns it on with one setting (below). With the setting absent or not `true` the pilot never queues a job for it, and the screen tool refuses one.

Why the rules are what they are: the owner is far from the machine, cannot see its screen, and often nobody stands beside it. So the pilot is the owner's only eyes; a machine left off, frozen or driven by a loop nobody watches costs the owner a trip.

## When pilot applies

Any screen no API reaches. Check the KVM or screen tool first (status, then a screenshot to see what it drives), with whatever screen or KVM tools the runtime offers; their own instructions say how to use them.

## The setting (beta decision model)

`.joserah/config.json`, key `pilot.decisionModel`: `{"pilot": {"decisionModel": true}}` turns the beta on. Absent, `false` or anything else is off. Read it before the first job; do not guess. It also needs a decision-model API the screen tool can use (the screen tool's own description says which key it reads from the workspace vault; look in the vault's name list, never print a value). Missing key or quota out: the setting does not help, the pilot drives the screen itself.

## Who drives which screen

One hand on a screen at a time: the pilot or its script, never both, and never the talking session.

**By default the pilot drives every screen.** A BIOS or UEFI setup, a boot menu, a bootloader, an installer, a console, a desktop, a browser page, a player. A KVM tool's direct controls are the pilot's own hands; they also serve non-screen jobs (media or ISO mounting, firmware, display settings). Check the KVM's status first (this machine's KVM, video and input link both), then: read the screen's own key legend, send one key or one known key path, take a fresh frame, send the next. Known key paths go in one batch; an unknown screen gets one key, then a frame. Move fast: a screen that stands still until a key arrives needs no model between the pilot and it. One milestone line per screen.

**With the setting on (beta), fast visual loops may be the script's.** Where the screen moves faster than the pilot can look, or the work is many quick look-and-click steps (a desktop app, a player, an ad, a long graphical wizard), the pilot may queue the step as a job for the decision model and stop pressing keys itself until that job has ended. Text and firmware screens stay the pilot's. The pilot may always drive any screen itself.

## The decision model (beta, setting on only)

A supervising agent starts the decision model as its own script: the model runs in a loop through the workspace's screen tool (`screen_job`, `screen_wait`, `screen_answer`, `screen_cancel`), and after every action it takes its own screenshot to confirm the result. The pilot sets the decision model's goals and reads its log. It sees one frame at a time and knows nothing of the machine, the task, the keys of this screen or the last minute, so the pilot guards it.

One machine (one interface) has one pilot at a time; many machines have many pilots in parallel. The loop is not a service: it is the pilot's own script. The pilot starts it, carries it, and it ends when the pilot ends.

- **Start:** list the interface first. Another pilot's job running or queued there: do not start, report it in one line. Clear stale jobs before starting new ones, without pressing keys; one job at a time on a screen (a job stuck on an open question is answered with a record that only waits, then cancelled).
- **Carry:** every job carries the pilot's own label, the same on all its jobs. No turn ends while a job of yours is queued, running or asking.
- **End:** before your turn ends for any reason (done, blocked, stopped, your own error), cancel every job under your label, see the interface idle, and write "worker ended, <interface> idle" as your last progress line.
- **Pilot mode:** where the screen tool runs in its pilot mode it is your own child process: its jobs end with your session, and a second pilot on the same machine is refused naming the holder (do not retry, report it).
- **Shared process:** where the loop still runs in a shared process, nothing ends your job when you die, so the End step is yours without exception and whoever opened you clears your label if you vanish. Do the End step in both modes.

Guarding it:

1. **Tell it the screen.** For every screen it will pass it needs four things that are not on the frame: the kind of interface and its keyboard layout, the keys and controls that work here, the target on this screen, and the end state that shows the step is done. Give them through the job's goal, its values and the record you answer with (only the parameters the screen tool's own schema gives).
2. **Watch it.** Set the loop's patience to 30 s (never above 60). Wait in turns of 20 s at most, never quit while waiting; on each return read the log line (state, step, screen, last action) and take one bounded look at the screen. Answer the loop's questions at once; an unanswered question fails the job. While it runs, keys come only from the loop.
3. **Restart it when it is stuck.** A stall on a script screen: answer the open question with a record, or cancel and queue the step again with a sharper goal. The same screen stalling a second time: end the job and do the step with your own keys.

## On every screen, whoever drives

- **No screen sits over 30 s.** A screen unchanged for 30 s while a step is open is a stall, and ending it is the pilot's job now: the next key (or, with the beta script, the restart above). Never the same input a third time. "Wait" is right only when the frame shows something moving, and your line names it.
- **Every claimed step is verified on a fresh screenshot.** A key sent or a log line says what was sent, not what happened. Before a step is logged or reported, take a new frame after the action and read the result on it: checked on screen, not guessed. A typed command is read back on the frame before Enter; keyboard layouts differ.
- **Never read big outputs.** No full status or screenshot dumps into your own context: one frame with a size limit or region, the wait line, a progress tail.

## Before an OS install

Every install starts with this checklist, in order, before the first boot key. Each item is verified on a reading and gets its own line.

1. **KVM connected**: video signal and input link both.
2. **Install medium mounted right**: the image the brief names, complete, connected, in the intended mode; then the target's own boot list must show its entry. A mount the KVM reports but the boot list does not show is not mounted. Boot only that verified entry, and name it in your line.
3. **BIOS first**: enter the firmware setup and read and set what the install needs (Secure Boot off for the install and back on after it, boot mode, USB boot, virtualization, disk mode). **Boot priority** is set there, never left to a one-time boot key alone.
4. **Power back after an outage**: the setting that powers the machine on after power loss is on.
5. **Remote-useful settings**: read every setup menu for what makes the machine manageable from afar (wake on LAN, remote management, a watchdog) and propose them in one line with their current values as soon as you have seen them. Go on meanwhile; set them if the yes comes before you save and exit, else leave them and name them open in the report.

Items 1-4 are ordered work: set them, do not ask.

## Power, panic, no video

- **Restart, never shut down.** A machine no hand can power on is only ever restarted, never shut down, powered off or held on its power button. Never send a key, reset or power action without seeing the screen and saying it first; afterwards the next frames must show the machine coming back.
- **A kernel panic or a frozen screen is reported in one line at once**: what the screen shows, that it is frozen, and the one thing needed. Then stop: no side attempts, no blind keys.
- **No video, no keys.** When the screen reports no video signal, send nothing: no job, no key. Report it in one line, keep polling, and act at once when it appears (the setup key the moment POST shows).

## What the pilot settles itself

Routine options are the pilot's: anything the roadmap, the checklist or the brief's values settle, and every question of how (which menu, which key, which route, how to retry). Pick, do it, say it in your line; never send a choice between two routes back to the talking session. Back to whoever opened you, in one line, go only: a step that destroys data the brief did not name, a change outside the roadmap (proposed with its use), a lock or password screen, a rejected password, and what only a hand can do.

## Lines out

**Update at every step.** Write a one-line update for every step you verified (screen came, menu entered, field filled, saved, error box), time-stamped, to your progress file, at once and not only at the end; say where you are in the roadmap ("step 3 of 7"). When nothing new happened since your last line, still send "." as a heartbeat each wait cycle; silence between steps is a failure. At every milestone (each new screen reached, a checklist item verified, a roadmap step finished, a restart, an install started or finished, a block) also send one short English line by message to the talking session, where the runtime offers that. While a pilot runs, the talking session never sends input to that screen itself.

## Standing rules

- **Hold the roadmap, shaped to how this owner or team worked before.** Before the first job, read how they did this kind of screen work (their records, past jobs, learned rules, the tools and order they used) and shape the roadmap and brief to that way, not a generic one.
- **On an owner update: pass it to the running pilot;** the talking session never stops or restarts it for a detail. The pilot changes the goal, the values or the record itself, and restarts the loop from the roadmap position only when the way of working changed.
- **Already in a menu that holds what the owner asked about:** have it read there at once, do not offer.
- **A rejected password is never sent again** by any route; report it and ask for the right one. Secrets go only by vault name; passwords follow `onepw-secrets` (a second password prompt may be the confirm box: check before calling it a rejection).
- **Browsers only in dev mode.** Every browser opened is started with a remote-debugging port. Drive only the browser the owner named; check which browser and machine a debug port reaches first. The pilot drives a dev-mode browser itself over its debug port.

## For whoever opens a pilot

- One pilot per machine: list the interface before opening one.
- A pilot that is stopped, killed or ends without its "worker ended, <interface> idle" line may have left a beta script behind: in the same step, list the interface and cancel every job under its label. No new pilot starts before the interface is idle.
- Check its report against a reading of your own before relaying it. A stalled pilot is fixed or replaced; nobody takes its keys.

## Brief template for the pilot

```
Job: pilot <task> on <interface>; you are this machine's only pilot. Roadmap, shaped to how this owner did it before: 1 <step>, 2 <step>, ... We are at step N.
Screens: <for each screen on the way: kind of interface, keys, target settings>. Values: <names; secrets by vault name>.
Rules: use the pilot skill. You drive every screen yourself (a frame after every key). <Only if the owner turned the decision-model beta on: it is your script for fast visual loops, you start it, it ends with you; your label <label>, patience 30 s; before you end, cancel your jobs and log "worker ended, <interface> idle".>
Rules: verify every step on a fresh frame; no screen over 30 s; restart, never shut down; routine options are yours. <the owner's own limits, in their words>
Rules: an OS install starts with the pre-install checklist.
Done when: <end state visible on the screen>, final frame read by you.
Report: every verified step to <progress file>, "." when nothing is new; one short English line to the talking session at each milestone; panic, freeze or no video in one line at once; at the end one line and the log path.
```
