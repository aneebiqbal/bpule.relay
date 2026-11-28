# Image provider diagnosis — 2026-11-29

## Symptom

`POST /api/content/intelligence/v2/daily-brief/image` returned **HTTP 502** in the
acceptance run. The route maps every non-2xx provider response to 502
(`imageFailureReason(res.status)`), so the status alone does not identify the
cause. Probing the provider directly does.

## Probes (from this machine, `.env.local` credentials)

Credentials inspected without printing them:

- `OPENAI_API_KEY` — present, 164 chars, `sk-proj-…` (OpenAI project key).
- `OPENAI_API_KEY_IMAGE` — present, 164 chars, `sk-proj-…` (different key).
- `OPENAI_CHAT_BASE_URL` — **unset**. `OPENAI_BASE_URL` — unset. No proxy override.
- `V3_OPENAI_MODEL=gpt-4o-mini` (chat only; irrelevant to images).

| # | Request | Status | Latency | Body / result |
|---|---------|--------|---------|----------------|
| 1 | `GET https://api.openai.com/v1/models` (image key) | **200** | 1587 ms | 103 models |
| 2 | `POST /v1/images/generations` `model=gpt-image-1`, `size=1536x1024`, `quality=high` | **400** | 1480 ms | `{"error":{"message":"The model 'gpt-image-1' does not exist.","type":"image_generation_user_error","param":"model","code":"invalid_value"}}` |
| 3 | `POST /v1/images/generations` `model=gpt-image-1.5`, same size/quality | **200** | 25126 ms | `data[0].b64_json` present, `usage` present (6208 output image tokens) |

Image models the account can actually use (from probe 1):

```
chatgpt-image-latest, gpt-image-1-mini, gpt-image-1.5, gpt-image-2,
gpt-image-2-2026-04-21, gpt-image-2.5-flare, gpt-image-2.5-flare-2026-09-08,
gpt-image-2.5-sunburst, gpt-image-2.5-sunburst-2026-09-08,
gpt-image-2.6-flare, gpt-image-2.6-sunburst
```

`gpt-image-1` is **not** in the list.

## Cause

**Model not found (HTTP 400), not auth, network, rate limit, or size/quality.**

- Auth works: `/v1/models` returns 200 with the same key.
- The endpoint and payload shape are correct: probe 3 with the same URL, size
  `1536x1024` and quality `high` returns a real PNG.
- The failure is the hardcoded `model: 'gpt-image-1'` in the route. That model
  id is not available to this account, so the provider rejects it before doing
  any work. The route then relabels the 400 as a 502.

## Proxy / base-URL notes

- The keys are ordinary OpenAI project keys, not a proxy credential.
- `OPENAI_CHAT_BASE_URL` is consumed only by the chat clients
  (`src/lib/ai/runtime/providers/openai.ts`, `src/lib/ai/config.ts`). It does
  **not** affect image generation; the image route hardcodes
  `https://api.openai.com/v1/images/generations`.
- No `OPENAI_BASE_URL` override exists in `.env.local`, so chat and images both
  go to `api.openai.com`.

## Can real generation work here?

**Yes.** Probe 3 generated a real image with `gpt-image-1.5` at the exact size
and quality the route requests, in ~25 s. The fix is to stop hardcoding
`gpt-image-1`. The route now reads `OPENAI_IMAGE_MODEL` and defaults to
`gpt-image-1.5` (`src/lib/content/image-usage/types.ts`).

Caveat: `gpt-image-1-mini` and `gpt-image-1.5` carry a `shutdown_date` of
**2026-12-01** in the model list. If generation must outlive that, set
`OPENAI_IMAGE_MODEL=gpt-image-2.6-flare` (or another `gpt-image-2*` id) before
then. Cost rates for `gpt-image-2*` are already in `image-usage/cost.ts`.
