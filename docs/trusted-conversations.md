# Private conversations

The website ships with both readers off. **Integrations** shows the last broker check and the owner's ongoing grant separately. A check verifies the local reader, not the upstream subscription. **Refresh** after a change or uncertain response. **Conversation** becomes available for the dashboard only after **Allow reading**. Each environment needs its own decision. A broken connection blocks use even with a saved grant. Disconnect remains available when the socket goes away.

Reading covers current and future live notes, poems and reflections. Diaries require the additional checkbox. Dreams, correspondence, uploads, graph writes, memory, worker actions and external searches are outside this grant. The subscription receives questions, recent exchanges, selected titles and passages, which can include third-party information. Telegram also carries its messages. Revocation cannot recall data already sent. No transcript is written to the archive. The draft and displayed replies last until you leave the panel or start over.

In **Library**, Trakt disconnect deletes the local authorization, leaving imported records and checkpoints in place. Revoke separately at Trakt to end provider-side access. Disabling Google Books blocks external book lookup and selection while retaining local search. [Library setup](archive-providers.md) and the [signed worker](archive-worker.md) remain independent.

## Opening a source

When a reply makes several points, match the number beside a point to the same number beside a passage range. One point can cite both sides of a disagreement. A single point uses the whole list below it. The site checks that each passage came from an original opened on this turn. Read the surrounding text to judge who was speaking and how much the passage supports the point.

In Conversation, open a source in a new tab to keep your draft. In the dedicated Telegram chat, use the buttons on the last part of the reply. The private desk shows the original text and marks one verified passage at a time. Previous and Next step through distinct ranges in citation order. If a boundary splits a displayed character, the desk leaves the text intact and shows the offsets instead.

Links cover the last four replies on the same surface. They expire after ten idle minutes. Reading a source does not extend the conversation. Sign in as the owner and reopen the link. A dashboard link needs the same login session. A Telegram link needs the Telegram grant independently of the dashboard grant. A new conversation, a changed grant, an edit to any eligible entry or a service restart can invalidate a link. If a link no longer works, use the reference in the reply or ask again.

The fragment identifies an in-memory group. It grants no access. The owner request rechecks the issuing surface, broker, grant and evidence before returning the original. Older brokers and the shared bot keep plain references. Reverting the site restores plain citations without a migration. Keep the broker, routing protections and grants in place.

## Decision and extension example

- The personal workspace has one owner. Authority comes from a verified actor, environment, purpose, scope and grant revision. Authorship and observations describe evidence and never authorize an action. The owner alone supplies Entry prose.
- Under `src/modules/archive/collections`, `access` owns invitation and ongoing-grant checks. `scopedOriginals` loads only eligible evidence in the request transaction. `knowledge` owns domain rules. Both use `db`. MCP, signed worker, import, provider and conversation code have distinct entry points. A reader has no collection API or write operation. The shared reading guide travels with each model request.
- Owner decisions live in existing Payload KV with an independent revocable permit on the private volume. PostgreSQL needs no schema migration. Each check locks the current grant, compares source revisions including updated and retired rows, and verifies the live actor. Checks surround every model step and precede answer release. No database transaction spans inference. Changing a grant rotates its revision. A new turn supersedes outstanding work on that surface.
- Only the current service process holds follow-up context. Each turn can reuse the last three exchanges for ten idle minutes through a rotating continuation bound to the current session, grant, broker instance and evidence. A restart, changed revision or expired continuation can require a fresh question. A turn has a two-minute budget from admission, twelve model steps and a bounded input. A follow-up also stops at the previous context’s expiry. Each trusted read limits PostgreSQL statements to two seconds or the remaining budget, whichever is shorter. A change of access cancels the local turn before waiting on database locks. There is no history recovery or automatic capture.

After eleven reads, the site reserves the last step for a reply without tools. The reader should state what it covered and say when the evidence is insufficient. The broker discards progress messages and requires exactly one action or final reply. If the site updates first, the previous broker rejects the last step and withholds the reply. Match the broker revision before testing a broad question. Keep the existing grants and routing state.

For example, `search_originals` declares a strict literal term in `access/read.ts`. Its implementation receives only authorized rows, preserves invitation order and returns count and passage offsets. The MCP handler adds its run and charges the invitation. `conversation/dialogue.ts` adds a match offset and returns up to 50 matches at a time. A non-null `nextOffset` lets the model continue with the same term or choose a narrower one. Each call rechecks the same authority and revision. `scripts/private_dialogue.py` allows just those operation names on the isolated transport. Follow this path for a new read. Test an excluded row, a stale follow-up, an empty result and a late answer. Add a forbidden import fixture alongside the permitted one in `test/archive-architecture.test.mjs`.

## Future activation, with separate owner approval

1. Keep `ARCHIVE_BRAIN_OWNER` and `ARCHIVE_BRAIN_SOCKET` unset for a normal release. Leave the existing broker unchanged. One-turn [chat invitations](telegram-brain.md) continue to work. Hermes Desktop and T3 Code remain disconnected.
2. Before any activation verify the pinned isolated broker and subscription prerequisites in the installation guide, durable private `DISCOVERY_PERMIT_DIR`, matching site and broker revisions, owner ID, TLS origin, and absence of body or trace logging. No API keys for inference or alternate providers. Stop if identity, isolation or subscription routing cannot be established.
3. To connect the dashboard, give only the site and broker access to a dedicated Unix socket directory. Use a broker-owned directory with a private shared group, mode 2750, no other ACLs and trusted parents. The broker creates a 0660 socket. Share only this directory read-only into the web container. Keep the broker home private. Set `brain_socket` to its absolute path in the existing protected JSON, run the isolated broker in `serve` mode, and configure the site's corresponding socket path plus `ARCHIVE_BRAIN_OWNER=users:<numeric ID>`. Check **Integrations** before granting access.
4. For Telegram also verify the existing owner, scoped reader, bot and DM pin. Stop the old poller and preserve its SQLite file. Enable `private_default: true` only on the isolated broker with that socket and restart in `serve`. This changes routing persistently. Verify the private route before sending any personal text. Send a harmless direct message, then refresh within ten minutes and allow reading for Telegram. The site needs a fresh event verified through the live session on the socket for each answer. A key or chat ID alone cannot unlock it.
5. Send fresh direct text up to 3,000 characters in English or Arabic. No commands are needed. Only a separate, explicit single line `/hermes ordinary text /send` can reach ordinary Hermes. One-turn `/brain … /end` remains available. Never split a message. To pause send `/brain stop`. After a pause or incomplete command reply to the latest recovery notice with `/brain resume`. Wait for confirmation, then ask again. This resumes **private** routing. Withheld fragments are discarded.

## Rollback and verification

Disconnect both readers and withdraw outstanding one-turn invitations separately. Stop the broker process group and use the same proxy in `filter` mode. Remove the site socket setting, then the owner binding. Disabling configuration alone does not erase saved grants. If the site is unavailable, keep the broker stopped or filtered until disconnect is confirmed. Keep the private permit volume and SQLite file. Private routing adds an owner and bot binding and a guard against clearing the pause. Filter mode, a missing socket or removing the flag cannot safely restore ordinary default routing. Never delete this state, downgrade the active proxy or bypass it with direct polling. Stop polling if isolation cannot be preserved. A site rollback needs no database changes.

Use a clean frozen install and the disposable database and pinned test environment in [synthetic verification](telegram-brain.md). Run the suites separately. Use an empty local database for the browser suite with both readers unconfigured.

```sh
pnpm check
pnpm test:unit
pnpm db:migrate
pnpm test:int --reporter=dot
python scripts/test_telegram.py -v
python scripts/test_archive_worker.py -v
pnpm build
pnpm test:e2e
```

The fixtures use synthetic users, entries, Telegram updates and model responses. They exercise the actual socket, adapter, endpoint and PostgreSQL checks. The browser suite records only the synthetic settings panel in English at 1440 px and Arabic at 390 px. Live delivery, host permissions, provider availability and subscription routing need separate verification before activation.
