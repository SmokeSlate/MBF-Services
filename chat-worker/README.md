# Chat history and rollout

The chat Worker serves the [player gateway](../chat/README.md), [staff dashboard](../staff/README.md), bot and Discord bridge. Keep the player and Worker releases together. The Wiki and Android app link to the player. Publishing either site does not update this Worker or D1.

## Reading messages

A snapshot of `GET /api/messages?conversationId=…` returns the latest 200 visible messages by default and a numeric cursor. Pass `cursor=N` to read changes in revision order. Follow `hasMore` until false. Each message carries its latest state. Visitor deletions contain only ID, conversation ID, deletion flag and change sequence. The stream accepts the same cursor and gives `Last-Event-ID` priority on reconnect.

Legacy `after` clients receive creates and refresh hints. The player gateway forwards the visitor token in a header and never forwards admin credentials. Staff retains scoped header access and audit fields. Keep the gateway's revision fallback for older Workers. The current Worker sets `discordSync` to suppress duplicate relays.

## Migration 0004

Migration 0002 created an empty JSON array even for conversations with rows in the original messages table. [0004](migrations/0004_restore_message_history.sql) merges history by ID, keeps current text and prior audit fields, assigns stable revision numbers and rebuilds the inbox preview. It retains the original table and leaves tokenless orphan history inaccessible to visitors. Malformed arrays or duplicate IDs need manual review.

Tokenless conversations remain available for staff audit. The bot cannot list, read or reply to them.

The page size no longer limits retention. Each mutation still rewrites one conversation row. Measure the largest merged rows with room for growth before release. If they approach D1 capacity, stop and plan paged storage. Never trim history to make the migration pass.

- [ ] Run the [local checks](../README.md#local-checks). Verify the target database and migrations 0001 through 0003. Check for a previously applied 0004 and compare its SQL before proceeding.
- [ ] Verify a restorable backup. Rehearse on an isolated copy. Inventory legacy rows, JSON histories, duplicate IDs, orphaned conversations and existing cursors. Resolve ambiguous records first.
- [ ] Pause all writers, including older Workers, the gateway, staff, bot and Discord bridge. Drain pending requests and record a final recovery point.
- [ ] Apply 0004 once. Compare the union of message IDs per conversation, text, order, moderation fields, visible previews, tokens, request IDs and Discord links. Stop on any mismatch.
- [ ] Verify separate admin, scoped staff, bot and bridge credentials. Release the Worker first, then the gateway and player. Keep the existing tunnel, volumes and uploads.
- [ ] Test with synthetic data and a test relay. Check retries, bot deduplication, cursor reconnect, legacy resume and staff edits. Resume writers only after verification. Monitor conflicts, 503s, row growth and duplicate relays.

If verification fails, keep writers paused. Before new writes, restore the pre-cutover database and matching binaries together if needed. After new writes, preserve a fresh recovery copy and reconcile the delta before restoring. Old writers can discard revisions and truncate history.
