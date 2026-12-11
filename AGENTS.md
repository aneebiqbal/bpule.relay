<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Relay execution policy (permanent)

For every future development cycle:

1. Implement.
2. Integrate all completed agent work.
3. Resolve conflicts.
4. Verify functionality.
5. Merge into `main`.
6. Deploy through the authorized production workflow.
7. Verify production.
8. Update the persistent backlog.
9. Continue to the next highest-priority task.

Rules:

- Do not leave completed work stranded in feature branches.
- Do not wait for another prompt between independent authorized implementation tasks.
- Do not accumulate multiple unreleased versions.
- `main` is the canonical release authority.
- Never bypass CI, deployment approval, migration safety, secret protection or
  production authorization.
- If an owner-controlled action blocks deployment, finish all independent work
  and report the exact blocker.

# Relay operating policy (permanent)

## Product rules

- Team (`/team`) is the canonical management workspace; Today (`/dashboard`) is
  the daily execution workspace.
- Preserve exactly one canonical authority per domain. No duplicate editors,
  writers or management modules.
- No unnecessary navigation. No speculative dashboards.
- Preserve existing intelligence, commercial workflows and security.

## Continuous engineering

For every confirmed defect or approved requirement:

1. Reproduce.
2. Identify the root cause.
3. Fix the canonical implementation.
4. Run targeted regressions.
5. Verify actual browser behavior.
6. Integrate.
7. Merge to `main`.
8. Deploy through the authorized workflow.
9. Verify production.
10. Update the backlog.

Never accumulate completed work in unreleased branches. Do not run the entire
test suite for minor changes. Do not invent engineering work when the backlog is
empty. No feature expansion without a clear operational requirement.

## Operational owner actions (authorization-gated)

- Five-style-card remediation.
- Historical Upwork fit backfill.
- PostgreSQL PITR restart.
- Encrypted offsite backup destination.
- Restore drill.
- Removal of obsolete Vercel GitHub integrations.

Keep eval cron disabled unless an authorized organization is configured.


