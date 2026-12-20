# Google Calendar plans

The [n8n template](calendar.n8n.json) ships inactive. Leave it unpublished until the owner approves activation separately. The app needs no migration. One private Payload KV record holds the owner’s grant, key digest and latest seven-day view. Disconnect clears that record and revokes a separate permit on the existing private volume.

Only the owner dashboard can read the view. It describes plans. It supplies no attendance, diary entries, graph evidence, worker input, conversation context or Google writes. [Library providers](archive-providers.md) and [private reading](trusted-conversations.md) have independent permissions.

## Prepare a private installation

1. Verify the existing site origin, HTTPS, `ARCHIVE_BRAIN_OWNER=users:<numeric ID>` and durable `DISCOVERY_PERMIT_DIR` outside database backups. The calendar needs no broker or reading grant. Keep the owner binding stable. If it is missing, intake is off.
2. Use a private n8n project with trusted editors only. The workflow can see the selected calendar and submit replacement windows. Anyone who can change workflow code or use its credentials can misrepresent the source. Use a dedicated Google identity with read access only to the chosen calendar. Google’s [events read-only scope](https://developers.google.com/workspace/calendar/api/auth) can read every calendar accessible to that identity.
3. Check [execution settings](https://docs.n8n.io/workflows/settings/) before providing any credentials. The template disables saved success, error, manual and progress data. Verify the effective settings on the target version and use regular execution on a private runner. Require the JavaScript runner to allow the built-in `crypto` module only as needed. Never allow all modules. Keep diagnostics, debug output, error forwarding, pinning, live execution previews and request or response logging off. Protect editor access, workflow history, temporary execution storage, logs and backups. Crashes can leave transient data behind. Never export a configured workflow or run it with private data in the editor or CLI.
4. Import the JSON through **Import from file**. Confirm it is inactive. Inspect the two [HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/) destinations and leave redirects disabled. In **Select calendar**, set the empty string to the calendar’s explicit ID from Google Calendar settings. Use an address-style ID, never `primary`. Treat the configured workflow as private.
5. On **Read Google Calendar**, attach a dedicated generic OAuth2 credential using Google’s [authorization code flow](https://developers.google.com/identity/protocols/oauth2/web-server). Register n8n’s exact callback, use `https://accounts.google.com/o/oauth2/v2/auth` and `https://oauth2.googleapis.com/token`, send client authentication in the body, request offline access and only `https://www.googleapis.com/auth/calendar.events.readonly`. Verify the actual grant and restrict the credential to Google. Keep OAuth material in n8n.

## Allow imports

1. Open **Integrations → Plans → Google Calendar plans → Check imports** in the owner dashboard. Enter the same exact ID. The browser sends its SHA-256 fingerprint. **Allow plan imports** issues a fresh intake key. Save it immediately with **Copy intake key** using a private clipboard without history or sync. Check imports or leaving the panel clears the displayed copy control. If the response or key is lost, check status, disconnect and authorize again.
2. Set **Send to Brain** to the exact HTTPS site origin plus `/api/archive/calendar/window`. Attach a dedicated Header Auth credential restricted to that host, named `X-Brain-Calendar` with the key as its value. Clear the clipboard. Use no cookies, account credentials, query tokens, agent keys or shared authorization. The key can submit only this calendar’s windows. It cannot read the archive or change permissions.
3. Only after approval, publish and let the hourly schedule run. **Check imports** shows the saved permission, last accepted delivery, coverage and times. An allowed connection can have no delivery. An empty window is a successful delivery. Check Google authorization, failed runs and scheduling in n8n. A past receipt cannot establish current health.

## Coverage and recovery

Each run reads one [events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) window starting at the poll, with expanded occurrences and deletions. The field mask excludes titles, descriptions, attendees, links and locations. n8n hashes event IDs and recurring identities (series ID plus original start) before sending. A moved instance keeps its original identity. Offsets become UTC instants shown in Cairo. All-day dates stay on their original civil days with an exclusive end.

A full window replaces the view atomically, including empty results. A missing event leaves the view without implying cancellation. Explicit [cancellations](https://developers.google.com/workspace/calendar/api/v3/reference/events) can carry only an ID and status. The latest window keeps these tombstones. An older poll cannot overwrite it. A repeat does not advance the receipt. Conflicting snapshots at the same start, conflicting identities and older event revisions in a newer poll fail closed. A cancellation without an update time uses the poll time as its revision floor.

The pilot accepts one page of up to 250 items. Any next page, invalid response or failed run leaves the previous view in place. Keep clocks synchronized. A new window must arrive within 15 minutes with at most one minute of forward clock skew. After a gap the next complete poll rebuilds the current view. There is no cursor, historical backfill or guarantee that changes between polls were seen. If pagination persists, leave the workflow off.

## Roll back

Unpublish the workflow and stop queued or running copies. In Brain choose **Disconnect calendar**, then **Check imports** to confirm imports are off. Disconnect is available even if Google or n8n is down. Remove the dedicated Header Auth credential and revoke the dedicated OAuth grant at Google. Follow private retention procedures for existing backups and workflow history.

Disconnect before reverting the app or changing the owner binding. Keep the independent permit volume current. Restoring a database can restore old rows but cannot reinstate a revoked permit. A blocked grant needs disconnect before a fresh setup. Leave other permits, library records, conversation settings and jobs alone.
