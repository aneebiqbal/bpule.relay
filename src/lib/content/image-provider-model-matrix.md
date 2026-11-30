# Image provider model matrix — 2026-11-29

Read-only probe of `GET https://api.openai.com/v1/models` with the route's
image key (`OPENAI_API_KEY_IMAGE`; `OPENAI_API_KEY` is the chat key and is
unrelated to image generation). 103 models returned, 11 image-capable.

Reproduce with `node scripts/qa/image-model-matrix.mjs` (never prints the key).

## Image-capable models available to this account

| model | created (UTC) | shutdown_date | generation verified |
|---|---|---|---|
| `chatgpt-image-latest` | 2025-12-16 | **2026-12-01** | not probed |
| `gpt-image-1-mini` | 2025-09-26 | **2026-12-01** | not probed |
| `gpt-image-1.5` | 2025-11-25 | **2026-12-01** | 200 (prior diagnosis) |
| `gpt-image-2` | 2026-04-17 | 2027-02-10 | not probed |
| `gpt-image-2-2026-04-21` | 2026-04-17 | 2027-02-10 | not probed |
| `gpt-image-2.5-flare` | 2026-09-04 | none | not probed |
| `gpt-image-2.5-flare-2026-09-08` | 2026-09-08 | none | not probed |
| `gpt-image-2.5-sunburst` | 2026-09-04 | none | not probed |
| `gpt-image-2.5-sunburst-2026-09-08` | 2026-09-08 | none | not probed |
| `gpt-image-2.6-flare` | 2026-10-28 | none | **200, 6.1 s** |
| `gpt-image-2.6-sunburst` | 2026-10-28 | none | **200, 20.9 s** |

`gpt-image-1` is **not** in the list (the original 502 cause).

## Recommendation

**`OPENAI_IMAGE_MODEL=gpt-image-2.6-flare`**

- Newest family (created 2026-10-28) and the only current generation with **no
  shutdown date**.
- Fastest verified: 6.1 s at `1536x1024` / `high` vs 20.9 s for
  `gpt-image-2.6-sunburst` and ~25 s for `gpt-image-1.5`.
- Rate card already covers it: `estimateImageCost` matches `gpt-image-2*` at
  $5/$8/$15/$30 per 1M text-in/image-in/text-out/image-out tokens
  (`src/lib/content/image-usage/cost.ts`), so the ledger records a real cost.
- Measured usage for the route's exact payload: 22 text-in + 1353 image-out
  tokens → estimated $0.0407/image.

`gpt-image-1.5` (the current default) works today but its `shutdown_date` is
**2026-12-01** — two days away. `gpt-image-1-mini` and `chatgpt-image-latest`
share that date. `gpt-image-2.6-sunburst` is the fallback if flare is ever
unavailable; both are safe past 2026-12-01.

## E2E evidence (staging, `OPENAI_IMAGE_MODEL=gpt-image-2.6-flare`)

`node scripts/qa/image-e2e.mjs` against the disposable staging DB:

| scenario | status | ledger / counter |
|---|---|---|
| first call, unique idempotency key | 200, `model=gpt-image-2.6-flare`, `used 1/20` | `succeeded`, cost_usd 0.0407, reservation `committed` |
| duplicate idempotency key | 409, no provider call | counter still 1, no second ledger row |
| forced provider failure (`OPENAI_IMAGE_MODEL=gpt-image-1`) | 502, provider message preserved | counter back to 0, reservation `released`, `failed` row |
| quota (`STUDIO_IMAGE_DAILY_LIMIT=1`) | call 1 → 200 `1/1`; call 2 → 429 | one `succeeded` row, no second provider call |

Note: the duplicate/failure responses report `used` as the limit (20) because
`SqlImageUsageStore.reserve` substitutes `limit` when the duplicate branch
returns no counter row. The database counter is correct; only the response
field is misleading. Pre-existing behaviour, not changed here.
