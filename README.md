# MBF Services

The support sites used by [MBF Tools](https://github.com/SmokeSlate/MBF-Tools) and [BSS Wiki](https://github.com/SmokeSlate/BSS-Wiki).

| Service | Source | Hosting |
| --- | --- | --- |
| [Staff workspace](https://staff.mbf.tools) | [staff](staff/README.md) | Deno, Docker Compose and Cloudflare Tunnel |
| [Diagnostic logs](https://logs.mbf.tools) | [logs](logs/README.md) | Cloudflare Worker, KV and Durable Objects |
| [Player chat](https://chat.mbf.tools) | [chat](chat/README.md) | Node.js, Docker Compose and Cloudflare Tunnel |
| Chat API | [chat-worker](chat-worker) | Cloudflare Worker and D1 |

The staff dashboard and player gateway use the same chat API. Its Worker imports [the shared Discord helpers](chat/discord.mjs). Keep both directories in the checkout when building the Worker. The [Discord bridge guide](chat-notif/README.md) describes the separate bot deployment.

## Local checks

Use Node.js 24 and npm. Install ffprobe for chat media uploads. From the repository root run

```sh
npm ci --prefix logs
npm ci --prefix chat
npm run check --prefix logs
python -m unittest discover -s logs/examples/tests
node --test staff/test.mjs chat-worker/*.test.mjs
npm test --prefix chat
logs/node_modules/.bin/wrangler deploy --dry-run --config chat-worker/wrangler.toml --outdir .wrangler-check
```

Both Workers use the Wrangler version locked in `logs/package-lock.json`. Tests use local fixtures and temporary databases. The chat gateway defaults to the live API when started manually. Set `CHAT_WORKER` to a test endpoint before sending messages.

## Deployment

Follow the [chat rollout checklist](chat-worker/README.md) before applying migration 0004. Pause all chat writers and verify the recovered history before resuming them.

CI tests the services and bundles the Workers without deploying. Each service keeps its existing domain, deployment configuration and storage. Follow the service guides above for manual updates. Keep tunnel credentials, secrets, uploads and database files out of Git. The chat tunnel also routes wiki traffic.

Review the [D1 migrations](chat-worker/migrations) against the target database before updating the chat Worker. The [bot API](chat-worker/BOT_API.md) and [OpenAPI specification](chat-worker/openapi.yaml) describe the chat integration.

## Source and licenses

- `logs/` and `staff/` came from [MBF-Tools at f18aabc](https://github.com/SmokeSlate/MBF-Tools/tree/f18aabc21465f0d06de6ba163a21c27b33d455dc) under the [GNU AGPL v3](LICENSE). The logs directory was named `api/` there.
- `chat/`, `chat-worker/` and `chat-notif/` came from [BSS-Wiki at ccdcb72](https://github.com/SmokeSlate/BSS-Wiki/tree/ccdcb725b12d001023676b717dff4410dcfde444) under the [MIT license](LICENSE-MIT).
