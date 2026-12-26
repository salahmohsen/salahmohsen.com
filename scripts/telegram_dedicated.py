"""The second bot consumes its own update stream without a local Bot API."""

import asyncio
import json
import sqlite3
import time
import unicodedata

from telegram_brain import Brain, PROMPT_LIMIT, PrivateFailure, SWITCHES, fresh, require
from telegram_delivery import TOO_LONG, DeliveryUnknown, ProtectedSend
from telegram_proxy import direct_text, private_notice

RESTART = ("No active chat. Send /incognito or /new and wait for confirmation.\n"
           "مفيش محادثة شغّالة. ابعت /incognito أو /new واستنى التأكيد.")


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
    def __init__(self, home, owner, bot, api, dialogue, *, debounce=1.2):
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
            self.units += len(text.encode("utf-16-le")) // 2 + bool(self.units)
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
        offset = 0
        try:
            while True:
                updates = await self.api("getUpdates", dict(offset=offset, timeout=30,
                                                           allowed_updates=["message"]))
                check_batch(updates, offset)
                for update in updates:
                    await self.route(update)
                    offset = update["update_id"] + 1
        finally:
            await self.stop()
            self.brain.dialogue.seen = self.brain.dialogue.continuation = None

    async def serve(self, app):
        poller = asyncio.create_task(self.poll())
        try:
            yield
        finally:
            poller.cancel()
            await asyncio.gather(poller, return_exceptions=True)
            self.db.close()
