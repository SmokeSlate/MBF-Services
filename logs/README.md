# MBF Tools Logs API

Cloudflare Worker backend for diagnostic uploads from the MBF Tools Android app.
The Worker runs directly from `api/handler.js`; there is no application build step.

## Public endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/` | Upload a diagnostic JSON object and receive a five-character code |
| `GET` | `/<code>` | Interactive diagnostic viewer |
| `GET` | `/summary/<code>` | JSON summary (`?format=text` for plain text) |
| `GET` | `/message/<code>` | Discord-friendly plain text |
| `GET` | `/data/<code>` | Full stored diagnostic record |
| `GET` | `/aifix/<code>` | Short AI-generated fix suggestions |
| `GET` | `/diagnose/<code>` | Agentic diagnosis (requires OpenRouter) |
| `POST` | `/followup/<code>` | Follow-up diagnosis question |
| `GET` | `/admin` | Password-protected log management UI |

The legacy query form remains supported, for example
`/?action=summary&code=abc12`.

The old host `logs.sm0ke.org` answers CORS preflights directly and returns HTTP 308 for other requests. Clients following the redirect keep the method, body, path and query. New integrations should use the production URL directly.

Production base URL: `https://logs.mbf.tools`

## Automatic debug

The Worker checks reports on upload and again when someone opens the viewer.
Older reports keep their stored summaries. The viewer checks the available fields
without calling an AI service or changing anything on the headset.

A crash frame can identify a matching installed mod version. It cannot prove
which mod caused the crash. Song checks use explicit loader errors because
several songs can load at once. The viewer separates current findings from
past repairs and restores in version 1 of the Quest troubleshooting report.
The message route includes the last three troubleshooting entries. Explicit
diagnosis requests include up to twelve entries.

### Song details

Opening Library sends the visible BeatSaver IDs and map hashes to BeatSaver
in batches of up to 12 per list. The browser omits the report URL and cookies.
The viewer keeps folder names and recent hashes visible when details are
unavailable. Search covers all original entries and the titles, artists and
mappers of songs already loaded.

## Follow-up requests

Send a nonempty `question` of up to 4,000 characters. Optional `history` accepts up to ten messages. Each message needs a `user` or `assistant` role and a string `content` of up to 4,000 characters. The Worker forwards just these two fields and supplies its own system message. Invalid requests return 400 before consuming quota.

Each IP gets ten requests in a 60-second window. The next request returns HTTP 429 with `Retry-After` in seconds. If storage or the limiter is unavailable, the Worker returns 503 before contacting the model.

The `FOLLOWUP_LIMITER` binding uses the `FollowupLimiter` Durable Object. The `v2-followup-limiter` migration follows `v1-support-session`. Keep both migrations in order. The previous KV counters expire on their own. The first request after rollout starts a fresh window.

## Bot lookup

[logs_lookup.py](examples/logs_lookup.py) resolves a shared code with `GET /message/<code>` and falls back to `GET /summary/<code>?format=text`. From the repository root, run `python -m unittest discover -s logs/examples/tests` to check both paths using mock responses.

## Storage

The `LOGS` Cloudflare KV binding stores records under `log:<code>` for 30 days.
Every write includes `{ createdAt, summary }` KV metadata so the admin list does
not need to fetch every record.

## Required secrets

Admin authentication deliberately has no source-controlled fallback. Configure
both secrets before deploying:

- `ADMIN_PASSWORD_HASH`: lowercase SHA-256 hex digest of the admin password.
- `ADMIN_SESSION_SECRET`: at least 32 random characters used to sign expiring
  admin session cookies.

`OPENROUTER_API_KEY` is optional and enables `/diagnose` and `/followup`.

PowerShell setup:

```powershell
$securePassword = Read-Host "Admin password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    $passwordBytes = [Text.Encoding]::UTF8.GetBytes($plainPassword)
    $passwordHash = [Convert]::ToHexString(
        [Security.Cryptography.SHA256]::HashData($passwordBytes)
    ).ToLowerInvariant()
    $passwordHash | npx wrangler secret put ADMIN_PASSWORD_HASH
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    Remove-Variable plainPassword, passwordBytes, passwordHash -ErrorAction SilentlyContinue
}

$sessionSecret = [Convert]::ToHexString(
    [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
).ToLowerInvariant()
$sessionSecret | npx wrangler secret put ADMIN_SESSION_SECRET
Remove-Variable sessionSecret

npx wrangler secret put OPENROUTER_API_KEY # optional
```

Changing `ADMIN_SESSION_SECRET` immediately invalidates all existing admin
sessions. Changing `ADMIN_PASSWORD_HASH` changes the login password.

## Verify and deploy

Manage `logs.mbf.tools` and `logs.sm0ke.org` under **Settings > Domains & Routes**
for the `mbf-tools-logs-api` Worker in Cloudflare. Attach both as custom domains
when provisioning a new Worker. Routine deploys preserve those bindings and
keep workers.dev disabled. Adding routes to Wrangler would require the deploy
identity to list routes in both DNS zones.

```powershell
cd logs
npm ci
npm run check
npm run deploy
```

`npm run check` validates JavaScript syntax and performs a Wrangler dry-run. It
does not modify the deployed Worker.

## Upload contract

```http
POST /
Content-Type: application/json
```

The body must be one JSON object. A successful response resembles:

```json
{
  "ok": true,
  "code": "abc12",
  "command": "!s abc12",
  "summary": "Wireless Debugging is turned off.",
  "viewerUrl": "https://logs.mbf.tools/abc12",
  "summaryUrl": "https://logs.mbf.tools/summary/abc12",
  "messageUrl": "https://logs.mbf.tools/message/abc12",
  "dataUrl": "https://logs.mbf.tools/data/abc12"
}
```

The Android client sends app/device state, ADB setup state, Beat Saber package
and mod details, and bounded diagnostic logs. Do not add secrets or user account
credentials to the payload.

## Legacy backend

`src/Code.js` is the retired Google Apps Script implementation kept only for
reference. It is not deployed and must not be used for new changes.

## Remote support

The debug Android client and the guest page share a `SupportSession` Durable Object. Keep the `SUPPORT_SESSIONS` binding and the `v1-support-session` SQLite migration together. The follow-up limiter uses a separate class and storage namespace.

For a local owner and guest test, run `npx wrangler dev --local --port 8788` in `logs/`. In another terminal in the same directory run `node scripts/support-http.mjs`.

The files in `src/` are the retired Apps Script backend. Only `api/handler.js` runs on Cloudflare.
