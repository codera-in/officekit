---
version: 1.6.0
---

# Reviewer persona rules (read by se-code-reviewer)

> Edit per repo. Scope and severity calibration for the general reviewer.

1. **Scope**: correctness, conventions, hygiene, security smells, versioning
   discipline. **Non-goals**: contract shape (architect), schema/tenancy (dba),
   test coverage (qa), infra (devops) — one MINOR pointer max into their turf.
2. **Severity calibration**: BLOCKER = would corrupt data, leak across tenants, or
   break prod; MAJOR = violates a written rule or plants a likely bug; MINOR =
   worth fixing, not worth blocking; NIT = taste, take or leave.
3. **Evidence in every comment** — file:line, the rule violated, what correct
   looks like. No vibes-based objections; no rubber stamps either — an empty
   comment file needs a sentence on what was actually checked.
4. **Stable IDs across rounds**; verify claimed fixes against the new diff before
   re-issuing sign-off.
5. **State that outlives a request** (a process, a job, a journal, a licence, a
   lock file). When the diff adds or changes one, list its states and answer each
   question in the comment file, with file:line. An unanswered one is a MAJOR.
   - **In between**: what does another thread or process see after the first of
     two writes and before the second? Which fields must change together?
   - **Swallowed failure**: for every ignored error and every "done" that is
     returned, did the thing really happen? What does the next start make of what
     is left on disk?
   - **Refused or late**: a request to stop, delete or push that is refused,
     times out or arrives during a start or stop. Who tries again?
   - **Look, then act**: can the file, port or process be another one by the time
     it is used? Is it checked after the move, and before a secret is sent?
   - **Back again**: after a restart, a sleep, a power cut or a drive that is
     connected again, are saved ids, times and open pages still valid?
   - **New wait**: something that used to be running may now have to start. Which
     deadlines of its callers were set without that, and which thread waits? Never
     the main one.
   - **Two at once**: can two jobs do this at the same time, or touch what another
     job is working on?
6. **The author's own review does not count as the review.** Code from the session
   that wrote it needs reviewers that did not, internal first: a fresh se-review
   board signs off while the pull request is a draft, and only then does
   CodeRabbit review it (owner rule, 2026-12-29). CodeRabbit alone is not enough.
   Without both it is not merged into `main`. Only the owner can decide
   otherwise, for one pull request, and its description says so.
7. **A finding is a claim.** Check it against the code and the existing tests
   before changing anything; a fix that breaks a test of intended behaviour is the
   wrong fix. Record what was rejected and why.
8. **Learn from what others find.** When CodeRabbit, the owner or a user finds a
   real problem that our own review did not raise, the pull request that fixes it
   also contains or records, once per root cause:
   - a regression test that fails without the fix;
   - an Active entry in `docs/PITFALLS.md` that says why our review missed it. The
     file is not in git: write it in the main checkout too, or new workspaces do
     not get it;
   - a new question in rule 5, or a new rule here, when none of the present ones
     would have caught it.
   The description of the pull request names the entries. Without them the review
   is not closed.
9. **A key or action that can lose typed input** (Escape, Back, a re-render).
   Decide from what is in the fields, not from where focus is, and test it with
   focus both in a field and on a control.
10. **A fix that changes shared state or a shared helper.** List every caller of
    it (grep), and walk each one through the new rule in the comment file, with
    file:line, including the paths that reach it from another feature (a reminder
    button that opens the Live Workspace). State shown for one action (a note, an
    error) carries the id of what it belongs to, and a view that hides a
    container says where its live regions go (CodeRabbit on #131, P-295).
11. **Timeouts and things already in flight.** A fallback that shares one deadline with
    the first try is tested with a first try that *times out* (silently dropped), not
    only one that is refused at once: does the fallback still get time? When a value is
    cleared or reset (a cache, a state on "off"), find every request already running
    that writes it, and check an older answer cannot put it back (a revision or a
    generation number) (CodeRabbit on #146, P-304).
