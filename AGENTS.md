# MBF Services

See [README.md](README.md) for the directory layout, checks, deployment boundaries and licenses. Run local tests and Wrangler dry runs before changing deployments. Keep production data, deployment keys and local state outside Git.

The logs Worker runs as a single JavaScript module with Web APIs. Use globalThis.crypto.subtle and structured errors. Keep Node.js APIs in the player gateway or test code. The staff dashboard runs in Deno.

## Backend — Cloudflare Worker (`logs/api/handler.js`)

**Live URL:** `https://logs.mbf.tools`

Single JavaScript ES module. All logic in one file, no framework, no build step.

### Routes

Canonical routes are path-style. The legacy `?action=<name>&code=<code>` query form
is still accepted for every read route.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/` | Upload diagnostics JSON, returns `SharedLogReceipt` |
| `GET` | `/{code}` | Interactive HTML debug viewer |
| `GET` | `/summary/{code}` | JSON summary (add `?format=text` for plain text) |
| `GET` | `/message/{code}` | Discord-friendly plain text |
| `GET` | `/data/{code}` | Full stored record |
| `GET` | `/aifix/{code}` | Short AI fix suggestions |
| `GET` | `/diagnose/{code}` | Agentic diagnosis — requires `OPENROUTER_API_KEY` |
| `POST` | `/followup/{code}` | Follow-up question on an existing diagnosis |
| `GET` | `/admin` | Browse/manage logs (password protected) |
| `POST` | `/admin/login` | Password check, issues signed session cookie |
| `POST` | `/admin/logout` | Clears the session cookie |
| `POST` | `/admin/delete` | Delete a log by code |
| `POST` | `/admin/bulk-delete` | Delete multiple logs |

### Storage

Cloudflare KV namespace `LOGS` (binding name in `wrangler.toml`):
- **Key:** `log:{code}` (e.g. `log:a3x9f`)
- **Value:** JSON string of the full record
- **Metadata:** `{ createdAt, summary }` — stored alongside for efficient admin list view
- **TTL:** 30 days

### Record schema

```json
{
  "code": "a3x9f",
  "createdAt": "2026-04-25T18:22:06.134Z",
  "command": "!s a3x9f",
  "summary": "Short human-readable summary string",
  "issues": ["Array of detected issue strings"],
  "payload": { /* full Android diagnostic payload — see below */ }
}
```

### Diagnostic payload schema (from Android app)

```json
{
  "app":          { "versionName", "versionCode", "setupComplete" },
  "device":       { "manufacturer", "brand", "model", "device", "product", "sdkInt", "release", "fingerprint" },
  "runtime":      { "maxMemory", "totalMemory", "freeMemory", "processors" },
  "network":      { "hasActiveNetwork", "hasWifiTransport", "hasInternetCapability" },
  "setup":        { "developerModeEnabled", "wirelessDebuggingEnabled", "connectedDevice",
                    "currentGuideStep", "pairingPort", "debugPort" },
  "beatSaber":    { "packageName", "installed", "versionName" },
  "mods":         { "count", "items": ["mod-id-strings"] },
  "beatSaberLogs":{ "lineCount", "interestingCount", "lines": [], "interesting": [] },
  "logStats":     { "errorCount", "warnCount", "lineCount", "recentProblems": [] },
  "logs":         [ { "level", "tag", "message", "time" } ],
  "logsText":     "full concatenated log string"
}
```

### AI endpoints

Two independent paths, do not conflate them:

- **`/aifix/{code}`** — calls `https://text.pollinations.ai/{url-encoded-prompt}`
  (GET, plain text response). The prompt includes all detected issues + setup
  state. No API key required.
- **`/diagnose/{code}`** and **`/followup/{code}`** — agentic diagnosis via
  OpenRouter (`OPENROUTER_API` chat-completions, model `DIAG_MODEL`). Requires the
  `OPENROUTER_API_KEY` secret; both return 503 when it is unset.

### Admin auth

Two Worker secrets are **required**; if either is missing or malformed, `/admin` returns 503:

| Secret | Format | Purpose |
|--------|--------|---------|
| `ADMIN_PASSWORD_HASH` | 64 lowercase hex chars | `sha256(admin_password)` |
| `ADMIN_SESSION_SECRET` | 32+ chars | HMAC key for signing session cookies |

Password is verified server-side with a constant-time compare of `sha256(submitted_password)`
against `ADMIN_PASSWORD_HASH`. On success the Worker issues a signed session token
(`{expiresAt}.{uuid}.{HMAC-SHA256}`) in an `HttpOnly; Secure; SameSite=Strict; Path=/admin`
cookie named `mbf_admin` — 8 hours by default, 30 days with "remember me".

The cookie holds a signed token, **not** the password hash. Never reintroduce a hardcoded
hash constant, and never set the cookie to the hash value itself.

### UI style

Matches [mbf.bsquest.xyz](https://mbf.bsquest.xyz) aesthetic:
- Background `#002040`, cards `#000000f2`, no borders
- Font: Roboto (Google Fonts) + Consolas for code/logs
- Buttons: `#333` default, fade to `#1127f3` on hover via `::after` opacity transition
- Tabs: browser-tab style — rounded top corners, active tab connects flush to content panel
- Animated SVG background: floating Beat Saber notes/bombs (Web Animations API), `z-index: -100`, `filter: blur(0.5em)`. Respects `prefers-reduced-motion`.

---
