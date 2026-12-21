"""The second bot consumes its own update stream without a local Bot API."""

import asyncio
import sqlite3
import time

from telegram_brain import Brain, PrivateFailure, fresh
from telegram_delivery import DeliveryUnknown, ProtectedSend
from telegram_proxy import direct_text, private_notice


class Dedicated:
    def __init__(self, home, owner, bot, api, dialogue):
        self.owner, self.api = owner, api
        self.send = ProtectedSend(api, owner, bot)
        self.brain = Brain(owner, None, self.send, dialogue)
        self.db = sqlite3.connect(home / f".brain-{bot}.sqlite")
        self.db.execute("CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, message INTEGER UNIQUE)")
        self.started = int(time.time())
        self.task = None

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None

    async def chat(self, update):
        reason = await self.brain.admit(update)
        if reason and not isinstance(reason, DeliveryUnknown):
            self.brain.dialogue.continuation = None
            await self.send(private_notice(str(reason) if isinstance(reason, PrivateFailure) else None))

    async def route(self, update):
        if not fresh(update):
            return
        msg = update["message"]
        if msg["date"] <= self.started or not direct_text(msg, self.owner):
            return
        with self.db:
            if not self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,?)",
                                   (update["update_id"], msg["message_id"])).rowcount:
                return
        await self.stop()
        if msg["text"].lstrip().startswith("/"):
            self.brain.dialogue.continuation = None
            return
        self.task = asyncio.create_task(self.chat(update))

    async def poll(self):
        offset = 0
        try:
            while True:
                updates = await self.api("getUpdates", dict(offset=offset, timeout=30,
                                                           allowed_updates=["message"]))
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
