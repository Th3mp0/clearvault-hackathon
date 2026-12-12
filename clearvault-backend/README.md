# ClearVault backend

Small proxy that keeps the ACRCloud secret off the browser. One job: take audio clips, sign the
requests, query ACRCloud, return grouped match evidence.

## Setup
1. Node 20+ (`node -v`).
2. `npm install`
3. `cp .env.example .env` and fill in `ACR_HOST`, `ACR_ACCESS_KEY`, `ACR_ACCESS_SECRET`
   (console.acrcloud.com -> Audio & Video Recognition -> your project, attach the "ACRCloud Music" bucket).
4. `npm run dev` -> http://localhost:8787

No ACRCloud yet? Set `MOCK_MODE=true`. Results are labelled `simulation-catalog-v0`.

## API
`GET /api/health` -> `{ ok, mockMode }`

`POST /api/catalog-scan` (multipart/form-data)
| field | value |
|---|---|
| `consent` | `"true"` (required, creator consent to third-party scanning) |
| `clips` | repeated file field, WAV or MP3, each under 5 MB, ~12 s recommended, max 40 |
| `meta` | JSON array, one entry per clip, same order: `[{ "startSec": 0, "durationSec": 12, "stem": null }]` |
| `mockMatch` | `"true"` (mock mode only) forces a simulated match |

Optional header `x-api-key` when `API_TOKEN` is set.

Responses: `200` completed/partial, `502` when every clip failed (`status: "unavailable"`),
`400` validation, `401` token, `403` origin, `413` clip too large.

## Frontend example
```ts
const form = new FormData();
form.append('consent', 'true');
form.append('meta', JSON.stringify(metas));
clips.forEach((blob, i) => form.append('clips', blob, `clip-${i}.wav`));
const res = await fetch(`${import.meta.env.VITE_API_URL}/api/catalog-scan`, { method: 'POST', body: form });
const result = await res.json(); // CatalogScanResult, see src/types.ts
```

## Deploy
Any Node host (Render, Railway, Fly.io): build `npm run build`, start `npm start`, set the env vars.
Set `ALLOWED_ORIGINS` to the deployed frontend URL. For the stage demo you can also run it on the laptop.
