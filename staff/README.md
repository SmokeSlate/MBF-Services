# Staff workspace

[staff.mbf.tools](https://staff.mbf.tools) runs in its own Docker Compose stack at `/opt/stacks/mbf-staff` on mm-1. A separate Cloudflare tunnel routes only this hostname. The existing player site, logs Worker, chat Worker and Discord relay keep their own deployments.

## Set up staff access

Register `https://staff.mbf.tools/auth/callback` as the exact redirect URL in the [Discord developer portal](https://discord.com/developers/applications). The server uses the [authorization code flow](https://docs.discord.com/developers/topics/oauth2) with the identify scope. Copy your Discord user ID with Developer Mode enabled.

Create `staff.json` beside the deployed Compose file before recreating the container. Give UID 1000 read access and set mode 0400. Keep the file outside Git. All values are strings.

```json
{
  "owner": "YOUR_DISCORD_USER_ID",
  "clientId": "1581482436305362967",
  "clientSecret": "DISCORD_OAUTH_CLIENT_SECRET",
  "chatKey": "STAFF_SERVICE_KEY",
  "website": "UMAMI_WEBSITE_UUID",
  "username": "UMAMI_REPORTING_USER",
  "password": "UMAMI_REPORTING_PASSWORD"
}
```

Provision a separate random 32-byte hex `STAFF_SERVICE_KEY` secret on the chat Worker, then set `chatKey` to the same value. The service key works only in the X-Admin-Key header on conversations and messages.

The owner can open Team, paste a Discord user ID, and grant Support, Analytics or both. Support includes the entire inbox, moderation and support flows. Analytics grants read access to app usage. Only the configured owner can change access. Team changes persist in Deno KV and sign the affected account out. Sessions expire after four hours or on restart. The chat key stays on the server. Players see the staff member's Discord username on replies.

## Quest analytics

Use a dedicated read-only reporting account on [Umami](https://umami.smke.gg) with access to the app.mbf.tools website. Set `website` to its UUID. Compose connects the staff container to the existing umami_default network. Deno can reach umami-app-1 on port 3000. Only the staff server needs the reporting credentials. It exchanges them for an in-memory token through the [Umami login API](https://docs.umami.is/docs/api/authentication).

The MBF-Tools Android project defaults to the production website ID. Override it with `-PumamiWebsiteId=YOUR_WEBSITE_UUID` for a different installation.

Deploy the relay before distributing an app build that uses it. Usage reporting defaults to on. Players can turn it off under Advanced > Usage analytics. Builds without a website ID hide the control and send nothing.

The public POST /api/usage endpoint accepts a configured website ID and a fixed screen label in the X-MBF-Website and X-MBF-Screen headers. The edge sees the client IP. The relay builds a fresh internal request with a shared user agent and omits source addresses, cookies and device details. Keep Umami bot filtering disabled for this native client. The dashboard counts launches and screen views separately. Visitor and session estimates would group players under the relay's identity. The website ID is public, so these counts are unverified.

## Support

The inbox and replies use the chat Worker. Case notes and resolved timestamps live in Deno KV for 30 days. A newer reply reopens the case. Flow links contain a random ID, carry no conversation credentials, and never expire. The player approves actions on their Quest. A screenshot request does not upload a file.

In the reply box, press Enter to send or Shift+Enter to start another line. Enter also sends a queued request without a message. Private notes keep their normal multiline behavior.

Select Edit next to a support reply to correct it. Delete hides either side's message from the player while keeping the text in staff history. The dashboard rejects stale revisions if another staff member changed the message first. Corrections to a person's Discord post appear separately in the thread.

The staff dashboard subscribes to `/api/events` after sign-in. A saved change triggers a refresh for the matching chat and inbox. The staff and player services exchange authenticated `POST /api/update` requests using separate HMAC keys derived from the Discord plan credential. If the Worker lacks Discord synchronization, the staff service includes the saved revision for the player gateway to relay. Session cookies and admin keys stay on the staff side.

## Checks

The dedicated MBF Tools Discord bot can issue a single diagnostic, screenshot, video or file review link through `POST /api/discord/plan`. This credential grants no access to the inbox or account sessions. The bot sends the link through the existing chat relay.

Keep `discord-plan.key` on mm-1 in the staff stack directory. UID 1000 needs read access with mode 0400. After rotating the chat revision key, regenerate the 64-character lowercase hex HMAC-SHA256 of `mbf-discord-plan-v1` using the trimmed ASCII contents of the chat stack's `revision.key` as the key. Recreate the staff container to reload the credential. Never copy the full Discord bridge key to the staff service.

Run `node --test staff/test.mjs` and `node --check staff/public/app.js` from the project root. The tests use a fake upstream, with no production posts. After deploying, check that `/health` returns 200 and an unauthenticated `/api/inbox` returns 401.

## Updating

Copy main.mjs, service.mjs, public, compose.yaml and tunnel.yml to the stack directory. Preserve the existing state directory and tunnel.json. The Deno process runs as UID 1000 and needs read access to public and write access to state. Only UID 65532 needs to read tunnel.json. Keep the tunnel credential and database outside source control.

Run `docker compose up -d --force-recreate staff` to load the changed files. Restart the tunnel only when its configuration changes. The staff service fetches the Quest 1.40.8 feed when a signed-in staff member opens the mod selector. It caches the list for 15 minutes and keeps the last good list in memory during outages. To disable or remove a mod missing from the feed, enter its exact installed ID from the diagnostic. The headset checks that the mod is installed, protects core mods and asks for approval. Adding or enabling mods still requires a catalog entry. Mod steps specify only a mod ID. The headset checks each selected download independently.

## Quest file requests

In **Build a flow**, choose **Beat Saber files**. Start with a list to get exact filenames. The player approves each operation and separately reviews the reply. Results appear in the originating case and update its inbox preview. The public review URL never returns a player's result. Treat returned text as player input.

File steps use an action and a single optional ID. Lists take no ID. Use `config-list`, `song-list` or `playlist-list`. Use an exact filename for `config-read`, `config-edit`, `playlist-read` and `playlist-remove`. Use the top-level song folder for `song-info` and `song-remove`. For `song-add` use a lowercase hexadecimal BeatSaver key. For `playlist-add` use a decimal BeatSaver ID. The playlist file does not download songs. A config edit also needs a top-level `key` and a boolean or integer `value` between -10000 and 10000. Each setting gets a separate step. The app checks the existing type.

The Discord plan endpoint accepts one file step as JSON matching the action header. The bot registers a separate Discord destination before returning the link. The staff site rejects result submissions for Discord links. Older diagnostic and capture plans keep their existing format and lifetime.

For dashboard requests the headset posts `{attempt, result}` to `/plan/{token}/result/{zero-based step}` after approval. The plan token is a bearer capability. Keep it private. The server derives the case from the plan and accepts one result per step. Identical retries return 204. Results are limited to 12,000 characters. File plans and staff responses each expire seven days after creation. Discord controls retention of messages sent to Discord.

## Installation requests

Use **Build a flow** → **Beat Saber installation**. Ask for available builds with `game-versions`. Use `game-switch` with a version such as `1.40.8` or an exact build such as `1.40.8_7379`. Only a unique, supported match can proceed. Use `game-unmod` without an ID to return to the official game. A flow can propose one installation change. These requests use the same seven-day lifetime and single reviewed response as file requests.

The player approves removal on the headset after reviewing the backup and data-loss warning. Changing a modded install requires a Meta Store reinstall. The player can check the link again after reinstalling, then approve setup if a compatible path exists. A removed game still requires a reinstall. Ask the player to send the verified status after completing those steps.
