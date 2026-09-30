---
title: Joserah — status
type: status
---

# Joserah — status

Last change: e7e8da1 · 2026-09-30 16:43 +0300 · 0.16.3: notes on building the assistant stay out of the shared memory

- Released: 0.16.3 on main, 629 tests (`node --test tests/*.test.js`), prompt v18.
- Installed: this machine via the skills-dir junction; other machines are updated by the owner (pull, `/joserah:update`, `/reload-plugins`).
- What changed, per release: [CHANGELOG.md](../CHANGELOG.md).
- Open: getSecret's terminal-prompt branch is untested (no TTY in the suite); memory `claims.js` lacks the workspace tool's calculation-vs-measurement and conflict checks.
