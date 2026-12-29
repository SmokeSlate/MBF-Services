# Discord support bridge

[MBF Tools](https://discord.com/channels/1385295315245989999/1441397893570232411) handles web support in SmokeServer’s private `#support-logs` channel. The first web message starts a public thread within that channel. Reply inside the thread to reach the player. The Worker maps the thread ID to the conversation, so renaming a thread is safe. Messages in the parent channel, bot messages and webhooks stay out of the chat.

Players see the staff member’s server nickname or Discord display name and any attachment links. MBF Tools expands a recognized `!snippet` with its arguments. Once the chat accepts it, the bot posts a named copy in Discord. For ordinary replies, a silent “Delivered to web chat” confirmation disappears after five seconds. This confirms the chat saved the reply. The player may still be offline. A ⚠️ means delivery could not be confirmed. Check the player’s chat before retrying.

## Discord commands

Choose the MBF Tools bot in the Discord command picker. In linked threads under `#support-logs`, the bot checks the parent, owner and chat ID before sending a request to the player. In configured help channels and invited private tickets, requests and approved results stay in that Discord channel or thread. Everyone with access can read them. Ordinary messages there never enter web chat.

Staff need Manage Messages outside linked chats and for all file and installation requests. Version checks and command confirmations are private.

| Command | Result |
| --- | --- |
| `/diagnostic` | Ask the player to review a diagnostic. Players without in-app requests can use Share Debug Logs and send the code in chat. |
| `/screenshot` | Ask for a screenshot the player can review before sharing. |
| `/recording` | Ask for a 15-second recording. The player can also attach a video manually. |
| `/app-version` | Check the last reported MBF Tools version against the latest stable APK release. Supply a five-character log code outside linked chats. |
| `/versions`, `/switch-version`, `/unmod` | Check available Beat Saber builds, request a switch or return to the official game. |
| `/songs`, `/playlists`, `/config` | List or inspect items and request changes. The existing `/library` command also works. |

File and installation requests last seven days. Diagnostic and capture links do not expire. Opening a link shares nothing. The player reviews the destination and decides what to share.

The version check reads the 100 most recent thread posts for an in-app version or a player-shared diagnostic. A shared diagnostic describes the app at upload time. The bot also checks new log links and reports the version in Discord. An older Studio client can identify itself without a version number. In that case the bot reports the version as unknown until a diagnostic is available.

## Typing and live replies

When a player types in an existing chat, MBF Tools shows Discord’s native typing indicator in that thread. Staff typing in the thread triggers “Support is typing” on the website. Draft text stays on the sender’s device. The indicator expires after about ten seconds of inactivity.

The bot opens an authenticated WebSocket to `wss://chat.mbf.tools/api/discord/activity`. Only conversation IDs and event types travel over the socket. The gateway accepts typing events from a visitor only while the Worker has authorized a live stream with the same chat ID and token. When a reply is saved, the browser fetches the latest messages immediately. If the socket drops, the ordinary message stream continues and the bot reconnects automatically.

## MBF Tools bot

The MBF Tools bot handles support in Discord. Its relay accepts authenticated requests at `/api/support-chat/messages`. The chat Worker uses `POST` to create a conversation thread and `PUT` to send or revise a message.

Keep the Discord token on the bot host. The `mbf-support.service` unit loads it through systemd credentials. The Worker and chat gateway use separate credentials.

Set `SUPPORT_COMMAND_CHANNEL_IDS` for Discord help channels and `SUPPORT_TICKET_CHANNEL_IDS` for private ticket parents on both bot processes. Use comma-separated IDs. Invite MBF Tools to each ticket that needs help. Grant the bot Attach Files wherever staff request results.

Enable the Message Content intent and grant MBF Tools View Channel, Send Messages, Create Public Threads, Send Messages in Threads, Read Message History and Add Reactions in the support channel.

Check the service on the bot host with these commands.

```sh
systemctl is-active mbf-support.service
curl -sS http://127.0.0.1:8081/healthz
```

The health check reports `ready` for the Discord connection and `activity` for the WebSocket.

## Edits and deletions

The staff workspace lets staff edit support replies and delete either side of the conversation. A deleted message remains visible with a strike through its text in staff history. Staff cannot rewrite a player's words.

Changes saved through the dashboard and the player gateway trigger authenticated refresh signals. Open chats use the existing event stream. The staff inbox uses `/api/events` with its session cookie. Both ends fetch the current history and reconcile edits and deletions. With an older Worker, the dashboard also sends the saved revision to the gateway for Discord delivery.

The visitor gateway on mm-1 reads a message before deleting it and forwards authorized edits and deletions with `PUT`. If the Worker returns `discordSync: true`, it handles the revision directly and the gateway skips its own relay.

MBF Tools edits its own Discord posts using the post IDs saved for each web message. It adds or removes continuation posts as needed. Revision timestamps prevent delayed updates from undoing an edit or deletion.

Deletion hides the message from the visitor and bot inbox. The admin API retains the text, original text and deletion details. Discord keeps the last text with `[DELETE]` at the start of each post.

For a human-authored Discord post, dashboard changes appear in a separate bot message marked `[EDIT]` or `[DELETE]`. Only the original author can edit their Discord post. To sync changes made directly in Discord, deploy the Worker with `PATCH` and `DELETE` on `/api/discord/replies`. These routes check the Discord bridge credential and match the original reply by thread and message ID. The bot ignores changes to its own receipts and keeps snippet commands so removing a command can retract its web reply.

## Worker configuration

Set `DISCORD_RELAY_URL` in [wrangler.toml](../chat-worker/wrangler.toml) to the relay origin. Deploy that setting with the Worker. From `chat-worker/`, store the shared secret with `npx wrangler secret put DISCORD_BRIDGE_KEY`. Configure the same secret on the MBF Tools bot through `SUPPORT_CHAT_BRIDGE_KEY_FILE` or `SUPPORT_CHAT_BRIDGE_KEY`. Staff sign-in uses a separate key. The [visitor gateway](../chat/README.md) receives only a derived key for revisions.

MBF Tools sends replies to `/api/discord/replies`. The Worker deduplicates retries by Discord message ID.

Run `node --test chat-worker/discord.test.mjs` from the MBF-Services repository to check the relay against a temporary SQLite database.
