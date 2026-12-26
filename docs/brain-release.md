# Matched Brain releases

[The packager](../scripts/brain_release.py) produces build inputs only. Nothing runs on push. It has no deploy, scheduler, login, probe or start operation. A review or a successful check grants no permission to install, contact a provider, resume work or change access.

## Build and check offline

Use a trusted full checkout including #39, an independently selected full commit ID `REV`, and a new private output directory `OUT` outside the checkout. Keep the prior approved bundle. Use Python 3.14 with bytecode writes off. Build from the commit even when the working tree contains other files.

```sh
python3.14 -B scripts/brain_release.py bundle "$REV" "$OUT"
```

The two application builds share one tracked `source.tar`. The only worker artifact is `archive_worker.py`. The generated `release.json` records their SHA-256 digests, site image label, commands and runtime requirements. Verification regenerates all three files from Git and rejects additions and mismatches. These checks require trusted inputs and the same Git archive settings. They do not sign artifacts or attest a host.

Use separate clean build directories with no live credentials or runtime state.

- **Site** — Build the existing Dockerfile runner from the tar, with `org.opencontainers.image.revision=$REV`. Retain its immutable image digest and read `SITE_REVISION` from the built image label. Use the existing production environment contract in [the schema](../.env.schema). Compose is for development.
- **Broker** — Extract the tar into a fresh `BROKER` directory. Use the Node version in `.nvmrc` and pnpm in `package.json`. Run `pnpm install --frozen-lockfile` there including tsx. Keep the working directory at this root. The preflight compares the source tree, including links, and checks Node and executable tsx. It excludes the install directory from source comparison. Retain independent evidence of a clean frozen install.
- **Worker** — Stage the single worker file at `WORKER` for the existing isolated Hermes script directory. Preserve the existing script-only job, cadence, local delivery, and 240-second timeout. Never create a second schedule, replace the scheduler, or package its state.
- **Python** — Use a clean detached [Hermes checkout](https://github.com/NousResearch/hermes-agent/tree/8fc0374447313e276f6b9a2764bfc750190c966a) at the manifest revision. Build a new external environment per isolated runtime with the frozen command in the manifest. At this revision the `sms` extra only supplies aiohttp. No adapter is enabled by the build. The lock includes PTB 22.8, HTTPX 0.28.1, aiohttp 3.14.5 and wcwidth 0.9.2. Use an empty build home, absolute paths and trusted import roots. The following uses uv 0.13.13 and requires a populated package cache for offline preparation.

```sh
(export UV_PROJECT_ENVIRONMENT="$VENV" && cd "$HERMES" &&
  uv sync --offline --python 3.14 --frozen --no-dev --no-install-project --extra telegram --extra sms)
export PYTHONPATH="$HERMES"
"$VENV/bin/python" -B scripts/brain_release.py verify "$REV" "$OUT" "$HERMES"
"$VENV/bin/python" -B scripts/brain_release.py preflight "$REV" "$OUT" "$HERMES" "$SITE_REVISION" "$BROKER" "$WORKER"
```

Repeat the checks for each staged interpreter. Require a clean Hermes tree, its actual module origins, matching installed versions and a successful offline frozen sync check. Refuse a missing input or a difference. Check the real image digest, runtime mounts, users, process counts, credential isolation and schedule independently before any separately approved cutover.

## Boundaries that survive replacement

1. Run exactly one site process. Keep PostgreSQL, private storage, independent discovery permits and their restore procedure external. Preserve owner and reader pins. Only the site gets the socket directory read-only, never the broker home. Follow [the conversation contract](trusted-conversations.md) for the socket and grants.
2. Keep the immutable application and interpreter outside the private writable broker home. Preserve its dedicated identity, 077 umask, process group, native subscription login, configuration and both receipt databases. Only this broker holds the two real bot tokens. Ordinary Hermes and its jobs retain only the loopback proxy credential. No direct polling. Keep the existing routing mode. The nonblocking home directory lock covers cooperating local brokers only.
3. The [signed worker](archive-worker.md) has its own account, HOME, HERMES_HOME, native subscription, signing key and host pin. No Telegram credentials, broker socket, site login or provider API key. Preserve the baseline, exclusions, lease, request timestamp, attempts and daily counters in site KV. No refresh, inference fallback or new grant.
4. Preserve the [broker installation rules](telegram-brain.md), including no body, header, debug or trace logging. The dedicated client uses [standalone Bot](https://docs.python-telegram-bot.org/en/v22.8/telegram.bot.html#telegram.Bot.do_api_request) with separate requests for long polling and other calls. The raw result API emits a static method advisory. It keeps nulls and field presence intact for Brain checks. Typed messages collapse omitted and null preview options. The ordinary proxy continues handling ordinary files, forms and offsets independently.

## Stop-first replacement and rollback

Only with separate operational approval, pause worker dispatch and its existing job. Quiesce turns and stop ordinary polling, the broker group and the old site before replacement. Confirm zero overlapping processes, webhooks or external pollers. Reconcile uncertain work without replay. Preserve the receipt files and any journals in place, handover epoch, boundary IDs, permits, grants and KV. Never restore an older data snapshot with older code.

Preflight the whole matched set again. Restore one site, then one isolated broker, then the ordinary gateway through its proxy only when separately authorized. Sessions restart empty. Keep the worker paused pending its own checks and authorization. If checks fail, keep polling stopped and restore the previous verified matched set using the same procedure. Use only revisions retaining #39 and the same routing and schema protections. Follow the [hold procedure](telegram-brain.md#separate-bots-only-after-explicit-cutover-approval) if isolation is uncertain. No migration, reset, pending-update drop or replay.

For rehearsal run `python3.14 -B scripts/test_brain_release.py -v` in the Git checkout and [the synthetic suites](telegram-brain.md#synthetic-verification-and-rollback). Check both staged revisions, deliberately mix components and require refusal. With fictional input only, reopen the same two temporary SQLite stores on upgrade, restart and rollback. Check ordinary boundary, dedicated duplicate and stale switch rejection, empty continuation and unchanged worker high water marks. Never use live state as a fixture.
