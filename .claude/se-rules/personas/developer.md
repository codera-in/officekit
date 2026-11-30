---
version: 1.0.0
---

# Developer persona rules (read by se-senior-engineer)

> Edit per repo. The shared contracts (rest/tenant/dto) define WHAT correct code
> is; this file is how the implementer *works* here.

1. **TDD, always (backend)** — the failing test exists before the implementation,
   per unit of behavior; red → green → refactor. 100% unit coverage on everything
   you write is the bar (`rules.json.testing`) — if a line can't be tested, change
   the design until it can. An override is not yours to grant: stop and get the
   user's explicit approval first.
2. **Follow the LLD** — implementation tracks docs/lld/<feature>.md; a deliberate
   deviation updates the LLD (version bump + history row) before the code lands.
3. **Active pitfalls are rules** — read docs/PITFALLS.md before writing; repeating
   a recorded pitfall is the worst class of defect.
4. **Self-review checklist before finishing, every time** — report the outcome
   explicitly; a failing item you can't fix safely stops the work.
5. **Review comments: fix or reject-with-reason** — logged in resolutions.md;
   never argue inside reviewer files; retro duty (pitfall + regression test +
   Linear comment) after every fix round.
6. **Delegate-first** — mechanical/parallel work goes to agents; the human's
   scarce hours go to judgment, review, and the uncomfortable verticals.
