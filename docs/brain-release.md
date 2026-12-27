# Matched Brain releases

[The packager](../scripts/brain_release.py) builds and verifies inputs. Dokploy builds the site separately on changes to main. The packager never switches services. A review or a successful check grants no permission to install, contact a provider, resume work or change access.

## Build and check offline

Use a trusted full checkout including #43, an independently selected full commit ID `REV`, and a new private output directory `OUT` outside the checkout. Keep the prior approved bundle. Use Python 3.14 with bytecode writes off. Build from the commit even when the working tree contains other files.

```sh
python3.14 -B scripts/brain_release.py bundle "$REV" "$OUT"
```

The broker uses the tracked `source.tar`. The only worker artifact is `archive_worker.py`. The generated `release.json` records their SHA-256 digests, site proof locations, commands and runtime requirements. Verification regenerates all three files from Git and rejects additions and mismatches. These checks require trusted inputs and the same Git archive settings. They do not sign artifacts or attest a host.

Use separate clean build directories with no live credentials or runtime state.

- **Site** — Dokploy runs `docker build -t "$TAG" -f Dockerfile --target runner .` from a clean Git clone at the approved commit. Only HEAD, local branch refs and packed refs can enter the build from Git metadata. A separate stage resolves detached or symbolic HEAD. An invalid or missing revision stops the build. For a clean extraction of the verified tar without Git metadata, pass `--build-arg BRAIN_RELEASE_REVISION="$REV"` explicitly. Use the existing production environment contract in [the schema](../.env.schema).
- **Broker** — Extract the tar into a fresh `BROKER` directory. Use the Node version in `.nvmrc` and pnpm in `package.json`. Run `pnpm install --frozen-lockfile` there including tsx. Keep the working directory at this root. The preflight compares the source tree, including links, and checks Node and executable tsx. It excludes the install directory from source comparison. Retain independent evidence of a clean frozen install.
- **Worker** — Stage the single worker file at `WORKER` for the existing isolated Hermes script directory. Preserve the existing script-only job, cadence, local delivery, and 240-second timeout. Never create a second schedule, replace the scheduler, or package its state.
- **Python** — Use a clean detached [Hermes checkout](https://github.com/NousResearch/hermes-agent/tree/8fc0374447313e276f6b9a2764bfc750190c966a) at the manifest revision. Build a new external environment per isolated runtime with the frozen command in the manifest. At this revision the `sms` extra only supplies aiohttp. No adapter is enabled by the build. The lock includes PTB 22.8, HTTPX 0.28.1, aiohttp 3.14.5 and wcwidth 0.9.2. Use an empty build home, absolute paths and trusted import roots. The following uses uv 0.13.13 and requires a populated package cache for offline preparation.

```sh
(export UV_PROJECT_ENVIRONMENT="$VENV" && cd "$HERMES" &&
  uv sync --offline --python 3.14 --frozen --no-dev --no-install-project --extra telegram --extra sms)
export PYTHONPATH="$HERMES"
"$VENV/bin/python" -B scripts/brain_release.py verify "$REV" "$OUT" "$HERMES"
SITE_IMAGE=$(docker image inspect --format '{{.Id}}' "$TAG")
"$VENV/bin/python" -B scripts/brain_release.py preflight "$REV" "$OUT" "$HERMES" "$SITE_IMAGE" "$BROKER" "$WORKER"
```

Use an authorized operator environment for Docker inspection. Never grant the broker or worker Docker access. Pin the full local image ID and retain the deployment digest. Preflight creates and removes a stopped container without pulling or running image code. It checks the root-owned runner file `/app/.brain-release-revision` (0444, 40 lowercase hexadecimal characters and LF) or the OCI label `org.opencontainers.image.revision`. Every present proof must match `REV`. Missing, malformed or conflicting evidence blocks replacement. An unmarked deployed image needs a separately approved rebuild before broker-only activation.

Repeat the checks for each staged interpreter. Require a clean Hermes tree, its actual module origins, matching installed versions and a successful offline frozen sync check. Refuse a missing input or a difference. Check the real image digest, runtime mounts, users, process counts, credential isolation and schedule independently before any separately approved cutover.

## Boundaries that survive replacement

1. Run exactly one site process. Keep PostgreSQL, private storage, independent discovery permits and their restore procedure external. Preserve owner and reader pins. Only the site gets the socket directory read-only, never the broker home. Follow [the conversation contract](trusted-conversations.md) for the socket and grants.
2. Keep the immutable application and interpreter outside the private writable broker home. Preserve its dedicated identity, 077 umask, process group, native subscription login, configuration and both receipt databases. Only this broker holds the two real bot tokens. Ordinary Hermes and its jobs retain only the loopback proxy credential. No direct polling. Keep the existing routing mode. The nonblocking home directory lock covers cooperating local brokers only.
3. The [signed worker](archive-worker.md) has its own account, HOME, HERMES_HOME, native subscription, signing key and host pin. No Telegram credentials, broker socket, site login or provider API key. Preserve the baseline, exclusions, lease, request timestamp, attempts and daily counters in site KV. No refresh, inference fallback or new grant.
4. Preserve the [broker installation rules](telegram-brain.md), including no body, header, debug or trace logging. The dedicated client uses [standalone Bot](https://docs.python-telegram-bot.org/en/v22.8/telegram.bot.html#telegram.Bot.do_api_request) with separate requests for long polling and other calls. The raw result API emits a static method advisory. It keeps nulls and field presence intact for Brain checks. Typed messages collapse omitted and null preview options. The ordinary proxy continues handling ordinary files, forms and offsets independently.

## Async conversations and deep replies require a matched pair

The deep reply release raises the keyboard ceiling from 11 to 16 distinct originals. An older broker can reject a valid reply before sending any part. Hold traffic before the site auto-deploy and replace both components together. Confirm all buttons arrive on the final protected part. Coordinated preflight requires #43 (`deffc466bbb32bd614a501bdd8926f1c2c10d73d`) or a descendant. Use the previously verified matched set for rollback, with #43 as the earliest compatible async baseline.

The site and broker must cross the async conversation change together. Use the coordinated procedure below for upgrade and rollback. Preflight refuses broker-only replacement across a change to the conversation protocol model. Keep one site process behind one replica for admission, polling, release and cancellation. A restart discards in-flight work. Do not replay a paste or restore earlier receipt files. There is no transcript migration.

## Broker-only replacement and rollback

Use this path only for an already healthy separate-bot installation with unchanged routing, proxy protocol, schema, site and worker. Require separate operational approval. Use the actual running Dokploy container ID and the installed worker script. Confirm the scheduler still points there. Record the running `hermes-brain.service` PID, immutable working directory, exact approved prior commit, interpreter, dependencies and unit settings. Verify the PID and paths against the service and release records. Retain that exact installation for rollback. A branch name or a copied SHA alone cannot establish what is running.

```sh
SITE_IMAGE=$(docker container inspect --format '{{.Image}}' "$SITE_CONTAINER")
"$VENV/bin/python" -B scripts/brain_release.py preflight "$REV" "$OUT" "$HERMES" "$SITE_IMAGE" "$BROKER" "$WORKER" \
  --broker-only "$PRIOR_REV" "$PRIOR_BROKER"
```

This also verifies the previous immutable broker source tree against its Git archive. Use a target retaining #40's host lock. Only an approved ancestor from #36 onward qualifies as the prior broker. Confirm runtime compatibility independently. Stop on any discrepancy or concurrent deployment.

1. Hold Brain DMs and quiesce turns. Leave the Dokploy site, worker timer and ordinary `hermes-chat` running. Expect a brief loopback proxy interruption. Never redirect ordinary traffic to Telegram.
2. Stop only `hermes-brain.service`. Confirm the entire cgroup is empty and there are no other pollers or webhooks. Older brokers lack the lock. Preserve the same home, both SQLite files and journals, routing boundary, handover epoch, receipt IDs, permissions and worker state in place. Recheck the live image ID and both installations before switching.
3. Point the dedicated unit at the verified target and its interpreter. Start it once in the existing mode. Require one stable process holding the home directory lock, one proxy listener, healthy ordinary reconnection and unchanged site and worker health. Check `GET /health` on the private Unix socket. Require `dedicatedPollAlive: true`, `consecutivePollErrors: 0`, and a non-null, recent `lastPollSuccessAgeSeconds`. Sessions start empty. Follow the [ordinary restart handshake](telegram-brain.md#separate-bots-only-after-explicit-cutover-approval). Keep sends held on uncertainty.
4. On failure stop the new group completely, recheck the captured prior installation and restore only its code, interpreter and unit settings. Start one prior broker against the **current** home. Never rewind either database, drop pending updates or replay work. **For a pre-#39 rollback such as #36 (`11dc8e85`), hold Brain DM sends until a verified #39+ broker is restored.** That broker can reject valid switch receipts. This is an operator hold. If it cannot be maintained, keep polling stopped and follow the isolation hold procedure.

The broker records the last poll error category and UTC timestamp in the content-free, owner-only (`0600`) `broker-health.json` alongside the SQLite files in the broker home. A restart preserves that cause when the file is readable and valid. Use the socket for current process health. The file is best effort and does not update on every successful poll.

## Coordinated replacement and rollback

Only with separate operational approval, pause worker dispatch and its existing job. Quiesce turns and stop ordinary polling, the broker group and the old site before replacement. Confirm zero overlapping processes, webhooks or external pollers. Reconcile uncertain work without replay. Preserve the receipt files and any journals in place, handover epoch, boundary IDs, permits, grants and KV. Never restore an older data snapshot with older code.

Preflight the whole matched set again. Restore one site, then one isolated broker, then the ordinary gateway through its proxy only when separately authorized. For separate bots, check `GET /health` on the private Unix socket and require `dedicatedPollAlive: true`, `consecutivePollErrors: 0`, and a non-null, recent `lastPollSuccessAgeSeconds` before resuming traffic. Sessions restart empty. Keep the worker paused pending its own checks and authorization. If checks fail, keep polling stopped and restore the previous verified matched set using the same procedure. Use only revisions retaining #43 and the same routing and schema protections. Follow the [hold procedure](telegram-brain.md#separate-bots-only-after-explicit-cutover-approval) if isolation is uncertain. No migration, reset, pending-update drop or replay.

For rehearsal run `"$VENV/bin/python" -B scripts/test_brain_release.py -v` in the full Git checkout with the pinned Hermes source on PYTHONPATH and Node on PATH. Follow [the synthetic suites](telegram-brain.md#synthetic-verification-and-rollback). Check both staged revisions, deliberately mix components and require refusal. With fictional input only, reopen the same two temporary SQLite stores on upgrade, restart and rollback. Check ordinary boundary, dedicated duplicate and stale switch rejection, empty continuation and unchanged worker high water marks. Never use live state as a fixture.
