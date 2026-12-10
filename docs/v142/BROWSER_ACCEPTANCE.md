# V14.2 browser acceptance — live release candidate

Base: `https://relay.bpulse.dev` at production `b44a932c3f53f141c6679aa07999aedd23498d92`.
Authenticated Playwright run, desktop 1440×900 and mobile 375×812. No messages
sent, no records written.

| User | Role | Login | My Day | Next actions | Prepare surface | Horizontal overflow | Errors |
|---|---|---|---|---|---|---|---|
| hassan@scout.dev | manager | ok | yes | yes | n/a (manager list) | none | none |
| aneeb@scout.dev | owner/admin | ok | n/a | n/a | n/a | none | none |
| madiha@scout.dev | rep | ok | yes | yes | **present** | none | none |
| dawood@scout.dev | rep | ok | yes | yes | **present** | none | none |

The new inline **Prepare** disclosure (why it matters / do this / evidence /
prepare / next milestone) renders on rep surfaces on the live candidate. The
manager and owner/admin surfaces render without errors and without overflow.

Raw run output: `qa-artifacts/v142-bd/rc-accept.json` (gitignored).
