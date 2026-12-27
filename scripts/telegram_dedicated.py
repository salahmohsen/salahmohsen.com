"""The second bot consumes its own update stream without a local Bot API."""

import asyncio
import json
import os
import re
import sqlite3
import stat
import time
import unicodedata
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
from telegram import error

from telegram_brain import Brain, PROMPT_LIMIT, PrivateFailure, SWITCHES, fresh, require
from telegram_delivery import TOO_LONG, DeliveryUnknown, ProtectedSend
from telegram_proxy import direct_text, private_notice
from telegram_transport import TelegramHTTPStatusError, finite_seconds, invalid_number, unique_object

BACKOFF_SECONDS = (1, 2, 4, 8, 16, 30)
MAX_CONSECUTIVE_CONFLICTS = 3
MAX_CONSECUTIVE_UNEXPECTED = 5
POLL_ERROR_KINDS = frozenset({"timeout", "network", "rate_limit", "http_5xx", "http_4xx",
                              "unauthorized", "conflict", "unexpected"})
HEALTH_EVENTS = frozenset({"started", "poll_error", "poll_recovered", "poll_fatal", "shutdown"})
UTC_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
UTC_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$", re.ASCII)

RESTART = ("No active chat. Send /incognito or /new and wait for confirmation.\n"
           "مفيش محادثة شغّالة. ابعت /incognito أو /new واستنى التأكيد.")


def utc_now():
    return datetime.now(UTC).strftime(UTC_FORMAT)


def classify_poll_error(exc) -> tuple[str, int | float | None]:
    if isinstance(exc, TelegramHTTPStatusError):
        status = exc.status_code
        if status == 429:
            return "rate_limit", exc.retry_after
        if status == 401:
            return "unauthorized", None
        if status == 409:
            return "conflict", None
        if 500 <= status <= 599:
            return "http_5xx", None
        if 400 <= status <= 499:
            return "http_4xx", None
        return "unexpected", None
    if isinstance(exc, error.RetryAfter):
        delay = exc.retry_after
        return "rate_limit", finite_seconds(delay.total_seconds() if isinstance(delay, timedelta) else delay)
    if isinstance(exc, error.InvalidToken):
        return "unauthorized", None
    if isinstance(exc, error.Conflict):
        return "conflict", None
    if isinstance(exc, (error.TimedOut, TimeoutError, httpx.TimeoutException)):
        return "timeout", None
    if isinstance(exc, (error.BadRequest, error.Forbidden, error.EndPointNotFound)):
        return "http_4xx", None
    if isinstance(exc, (error.NetworkError, httpx.HTTPError, OSError)):
        return "network", None
    return "unexpected", None


def slash(text):
    normalized = unicodedata.normalize("NFKC", text)
    return "".join(c for c in normalized if unicodedata.category(c) != "Cf").lstrip().startswith("/")


def check_batch(updates, offset):
    require(isinstance(updates, list))
    previous = None
    for update in updates:
        require(isinstance(update, dict))
        uid = update.get("update_id")
        require(type(uid) is int and offset <= uid < 2**63)
        if previous is not None:
            require(uid > previous["update_id"] or json.dumps(update, sort_keys=True) == json.dumps(previous, sort_keys=True))
        previous = update


class Dedicated:
    def __init__(self, home, owner, bot, api, dialogue, *, debounce=1.2, sleep=asyncio.sleep,
                 monotonic=time.monotonic, on_poll_exit=None):
        self.owner, self.api = owner, api
        self.send = ProtectedSend(api, owner, bot)
        self.brain = Brain(owner, None, self.send, dialogue)
        self.db = sqlite3.connect(home / f".brain-{bot}.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, message INTEGER UNIQUE)")
        self.debounce = debounce
        self.chunks = []
        self.units = self.latest = 0
        self.floor = self.db.execute("SELECT coalesce(max(message),0) FROM receipts").fetchone()[0]
        self.started = int(time.time())
        self.switching = False
        self.task = None
        self.health_path = Path(home) / "broker-health.json"
        self.sleep = sleep
        self.monotonic = monotonic
        self.on_poll_exit = on_poll_exit
        self.poller = None
        self.started_at_utc = utc_now()
        self.last_poll_success_at = None
        self.consecutive_poll_errors = 0
        self.total_poll_recoveries = 0
        self.last_poll_error_kind = None
        self.last_error_at_utc = None
        self._persisted_error_kind = None
        self._persisted_error_at_utc = None
        self._stopping = False
        self._fatal_recorded = False

    def _load_prior_health(self):
        with suppress(Exception):
            fd = os.open(self.health_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            try:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_size > 4096:
                    return
                payload = os.read(fd, 4097)
            finally:
                os.close(fd)
            if len(payload) > 4096:
                return
            data = json.loads(payload.decode(), object_pairs_hook=unique_object, parse_constant=invalid_number)
            kind, stamp = data["lastErrorKind"], data["lastErrorAtUtc"]
            if kind in POLL_ERROR_KINDS and UTC_PATTERN.fullmatch(stamp):
                datetime.strptime(stamp, UTC_FORMAT)
                self._persisted_error_kind = kind
                self._persisted_error_at_utc = stamp

    def _write_health(self, event):
        with suppress(Exception):
            require(event in HEALTH_EVENTS)
            data = dict(startedAtUtc=self.started_at_utc, lastEvent=event,
                        lastErrorKind=self.last_poll_error_kind or self._persisted_error_kind,
                        lastErrorAtUtc=self.last_error_at_utc or self._persisted_error_at_utc,
                        consecutivePollErrors=self.consecutive_poll_errors,
                        totalPollRecoveries=self.total_poll_recoveries)
            remaining = memoryview((json.dumps(data, sort_keys=True) + "\n").encode())
            tmp = self.health_path.with_name(f".broker-health-{uuid4()}.tmp")
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                try:
                    os.fchmod(fd, 0o600)
                    while remaining:
                        written = os.write(fd, remaining)
                        require(written > 0)
                        remaining = remaining[written:]
                    os.fsync(fd)
                finally:
                    os.close(fd)
                os.replace(tmp, self.health_path)
            finally:
                tmp.unlink(missing_ok=True)

    def health(self):
        age = None
        if self.last_poll_success_at is not None:
            age = round(max(0.0, float(self.monotonic() - self.last_poll_success_at)), 3)
        return dict(dedicatedPollAlive=self.poller is not None and not self.poller.done(),
                    lastPollSuccessAgeSeconds=age, consecutivePollErrors=int(self.consecutive_poll_errors),
                    totalPollRecoveries=int(self.total_poll_recoveries), lastPollErrorKind=self.last_poll_error_kind)

    async def stop(self):
        self.chunks.clear()
        self.units = self.latest = 0
        await self.cancel_task()

    async def cancel_task(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None
            self.switching = False

    async def flush(self):
        await asyncio.sleep(self.debounce)
        chunks, self.chunks = self.chunks, []
        units, self.units = self.units, 0
        latest, self.latest = self.latest, 0
        if units > PROMPT_LIMIT:
            try:
                await self.send(TOO_LONG, after=latest)
            except DeliveryUnknown:
                return
            return
        chunks.sort(key=lambda u: (u["message"]["message_id"], u["update_id"]))
        last = chunks[-1]
        text = "\n".join(u["message"]["text"] for u in chunks)
        message = dict(last["message"], text=text)
        if len(chunks) > 1:
            message.pop("entities", None)
        await self.chat(dict(last, message=message))

    async def chat(self, update):
        dialogue = self.brain.dialogue
        try:
            reason = await self.brain.admit(update)
            if reason and not isinstance(reason, DeliveryUnknown):
                dialogue.continuation = None
                notice = private_notice(str(reason) if isinstance(reason, PrivateFailure) else None)
                await self.send(RESTART if dialogue.mode in ("pending", "/incognito") else notice)
        finally:
            self.switching = False

    async def route(self, update):
        if not isinstance(update, dict) or not isinstance(update.get("message"), dict) or not fresh(update):
            return
        msg = update["message"]
        if (msg["date"] <= self.started or max(msg["message_id"], update["update_id"]) >= 2**63
                or not isinstance(msg.get("from"), dict)
                or not isinstance(msg.get("chat"), dict) or not direct_text(msg, self.owner, dedicated=True)):
            return
        dialogue = self.brain.dialogue
        text, mid = msg["text"], msg["message_id"]
        if mid <= max(dialogue.after, self.floor):
            return
        entities = msg.get("entities", [])
        if not isinstance(entities, list) or any(not isinstance(e, dict) or e.get("type") in
                                                 ("blockquote", "expandable_blockquote") for e in entities):
            return
        text_units = len(text.encode("utf-16-le")) // 2
        with self.db:
            if text in SWITCHES and self.db.execute("SELECT 1 FROM receipts WHERE message >= ?", (mid,)).fetchone():
                return
            if not self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,?)",
                                   (update["update_id"], msg["message_id"])).rowcount:
                return
        if self.switching and text != "/stop":
            return
        if text in SWITCHES and entities and entities != [dict(type="bot_command", offset=0, length=len(text))]:
            return
        if not slash(text):
            await self.cancel_task()
            self.latest = max(self.latest, mid)
            self.units += text_units + bool(self.units)
            if self.units <= PROMPT_LIMIT:
                self.chunks.append(update)
            else:
                self.chunks.clear()
            self.task = asyncio.create_task(self.flush())
            return
        await self.stop()
        if text in SWITCHES:
            self.switching = True
            dialogue.mode = "pending"
            dialogue.continuation = None
        else:
            dialogue.interrupt()
            return
        self.task = asyncio.create_task(self.chat(update))

    async def poll(self):
        self._fatal_recorded = False
        self._load_prior_health()
        self._write_health("started")
        offset = 0
        consecutive_conflicts = consecutive_unexpected = 0
        try:
            while True:
                try:
                    updates = await self.api("getUpdates", dict(offset=offset, timeout=30,
                                                               allowed_updates=["message"]))
                    check_batch(updates, offset)
                    for update in updates:
                        await self.route(update)
                        offset = update["update_id"] + 1
                except Exception as exc:
                    if self._stopping:
                        return
                    kind, retry_after = classify_poll_error(exc)
                    self._record_error(kind)
                    consecutive_conflicts = consecutive_conflicts + 1 if kind == "conflict" else 0
                    consecutive_unexpected = consecutive_unexpected + 1 if kind in ("unexpected", "http_4xx") else 0
                    if (kind == "unauthorized" or consecutive_conflicts >= MAX_CONSECUTIVE_CONFLICTS
                            or consecutive_unexpected >= MAX_CONSECUTIVE_UNEXPECTED):
                        self._fatal_recorded = True
                        self._write_health("poll_fatal")
                        raise
                    self._write_health("poll_error")
                    delay = BACKOFF_SECONDS[min(self.consecutive_poll_errors - 1, len(BACKOFF_SECONDS) - 1)]
                    if kind == "rate_limit" and retry_after is not None:
                        delay = max(1, min(60, retry_after))
                    await self.sleep(delay)
                else:
                    self.last_poll_success_at = self.monotonic()
                    if self.consecutive_poll_errors:
                        self.total_poll_recoveries += 1
                        self.consecutive_poll_errors = consecutive_conflicts = consecutive_unexpected = 0
                        self._write_health("poll_recovered")
        finally:
            await self.stop()
            self.brain.dialogue.seen = self.brain.dialogue.continuation = None

    def begin_shutdown(self):
        if self._stopping:
            return
        self._stopping = True
        if self.poller and not self.poller.done():
            self.poller.cancel()

    def _record_error(self, kind):
        self.consecutive_poll_errors += 1
        self.last_poll_error_kind = kind
        self.last_error_at_utc = utc_now()

    async def serve(self, app):
        def on_done(task):
            if not task.cancelled():
                task.exception()
            if self._stopping:
                return
            if not self._fatal_recorded:
                self._record_error("unexpected")
                self._fatal_recorded = True
                self._write_health("poll_fatal")
            if self.on_poll_exit:
                self.on_poll_exit()

        self._stopping = False
        self.poller = asyncio.create_task(self.poll())
        self.poller.add_done_callback(on_done)
        try:
            yield
        finally:
            self.begin_shutdown()
            await asyncio.gather(self.poller, return_exceptions=True)
            if not self._fatal_recorded:
                self._write_health("shutdown")
            self.poller = None
            self.db.close()
