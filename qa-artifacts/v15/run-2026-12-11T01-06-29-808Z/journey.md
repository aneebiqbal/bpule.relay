# V15 acceptance run 2026-12-11T01-06-29-808Z

Base: http://127.0.0.1:3200

| # | Step | Status | Clicks | Elapsed | Note |
|---|------|--------|--------|---------|------|
| 1 | Owner logs in with the authorized test session | pass | 0 | 3.8s |  |
| 2 | Team workspace opens with People / Profiles / Work | pass | 0 | 1.8s |  |
| 3 | Add a BD rep through the invitation flow | pass | 1 | 2.7s |  |
| 4 | Create a profile from pasted information | pass | 13 | 9.4s |  |
| 5 | Assign a primary operator to the profile | pass | 5 | 5.4s |  |
| 6 | Assign a backup to the profile | pass | 5 | 5.0s |  |
| 7 | Add the LinkedIn channel to the profile | pass | 1 | 2.4s |  |
| 8 | Add the Upwork channel to the profile | pass | 1 | 2.4s |  |
| 9 | Add the Email channel to the profile | pass | 5 | 5.2s |  |
| 10 | Set the LinkedIn Easy Apply daily target to 20 | pass | 3 | 3.9s |  |
| 11 | Set the Direct Apply daily target | pass | 3 | 4.0s |  |
| 12 | Add custom daily tasks to the Work table | pass | 5 | 7.3s |  |
| 13 | Create Upwork proposal targets | pass | 3 | 3.8s |  |
| 14 | Assign a one-time task to the rep | pass | 5 | 6.7s |  |
| 15 | Change the assignee of the one-time task | pass | 3 | 5.1s |  |
| 16 | Change the deadline of the one-time task | pass | 2 | 2.6s |  |
| 17 | Change a recurring channel target | pass | 3 | 3.8s |  |
| 18 | Rep logs in and sees assigned work | pass | 0 | 6.0s |  |
| 19 | Rep records completion of a task | pass | 1 | 4.3s |  |
| 20 | Owner sees the recorded progress | pass | 0 | 3.7s |  |
| 21 | Owner adds a follow-up from the People row | blocked | 0 | 1.6s | needs-integration: Team → People inline “Add follow-up” is Agent 7’s new surface; not present at baseline |
| 22 | Backup takes over a profile while the primary is away | pass | 3 | 5.4s |  |
| 23 | Primary returns with single ownership and retained history | pass | 5 | 10.4s |  |
| 24 | An unassigned employee cannot reach manager surfaces | pass | 0 | 2.8s |  |
| 25 | Cross-tenant access to another organization is rejected | pass | 0 | 7.0s |  |
| 26 | Existing conversation workflow still renders and replies | pass | 0 | 1.9s |  |
| 27 | Upwork and opportunity workflows still work | pass | 0 | 3.2s |  |

## Security

| Check | Status | Note |
|-------|--------|------|
| Unauthenticated users cannot read the app or status API | pass |  |
| Cross-tenant API reads are denied | pass |  |
| A member cannot escalate into manager APIs | pass |  |
| Outbound messages carry server-resolved sender provenance | pass |  |

Totals: 26/27 steps passed, 67 clicks, 121.7s. Security 4/4.

Screenshots: 25 desktop, 5 mobile.