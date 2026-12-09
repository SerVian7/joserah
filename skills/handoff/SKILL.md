---
name: handoff
description: Use when a session ends, the context is getting large, the owner says to write a handoff, or work is passed to another session. Writes a handoff the next session can act on without re-deciding anything or burning tokens.
---

# Handoff: so the next session continues, not restarts

A thin handoff (a list of files) makes a fresh session reopen a finished design, launch research agents and
spend the owner's limit. A handoff states what is settled, what not to do, how to read the past, and the next step.

File: `.joserah/desk/inbox/HANDOFF-<YYYY-MM-DD>-<topic>.md`. Write it whole, then commit it (workspace backup).

## Sections, in this order

1. **What this work is, read first.** In plain sentences: what is decided and final (never reopened), what the next
   work is, what must keep working, what the next session must **not** do (no new directions, no research or agents
   unless the owner asks), and any standing words of the owner that change behaviour, quoted. A sharp word said to a
   session that went wrong is not a rule: leave it out.
2. **How to read the history.** An ordered list of the exact files (design sections, older handoffs that still count,
   plans, journal `[measurement]` lines, wiki pages, the tail of `learned.md`) with what each gives. Tell the reader
   to read sections (`grep -n '^#'`, then the part), not whole files.
3. **The live system.** What runs, where, how it is reached, what is never touched, the stop rule, rollback paths.
4. **Code map.** Repository, role, the file to open first.
5. **Where things are built** (local machine or live host; nothing deployed without the owner's yes).
6. **The next job**, item by item, with how to check each.
7. **What is not covered yet**: missing states, existing features that must not be lost, known bugs.
8. **How to work**: token rules (inline first, an agent only when asked, no agent per remark).
9. **Open, for the owner**: only what he must answer.
10. **Paste to start**: one ready prompt, in the owner's language, that makes the next session read this file whole,
    follow section 2, and show its scope and token plan before launching anything.

## Before handing over

- Every fact in it was read this session, not guessed; unknowns are listed as unknown.
- Nothing in it contradicts the design document; if it does, fix one of them.
- Tell the owner in two lines where the file is and give the paste prompt.
