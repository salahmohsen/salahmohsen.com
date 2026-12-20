"""The local Bot API has no admission endpoint. Only TLS polling can supply updates."""

import asyncio
import hmac
import json
import re
import sqlite3
import unicodedata

from aiohttp import FormData, web

from telegram_brain import owner_message, require

METHODS = set(("getMe getChat getFile getMyCommands setMyCommands answerCallbackQuery "
               "sendMessage sendMessageDraft sendChatAction sendPhoto sendDocument sendAnimation "
               "sendAudio sendVideo sendVideoNote sendVoice sendSticker sendMediaGroup sendLocation "
               "sendDice setMessageReaction deleteMessage editMessageText editMessageCaption "
               "editMessageMedia editMessageReplyMarkup").split())


def reserved(message):
    for field in ("text", "caption"):
        text = unicodedata.normalize("NFKC", message.get(field, "")).casefold()
        text = "".join(c for c in text if unicodedata.category(c) != "Cf")
        if text.lstrip().startswith("/brain"):
            return True
    return False


def clean(value):
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items() if k not in (
            "reply_to_message", "pinned_message", "external_reply", "quote", "reply_to_story",
            "giveaway_message", "checklist_tasks_added", "checklist_tasks_done")}
    return value


class Proxy:
    def __init__(self, db, config, api, brain):
        self.db = sqlite3.connect(db, isolation_level=None)
        self.db.execute("CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, kind TEXT)")
        self.db.execute("CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, stamp INTEGER)")
        self.owner = config["telegram"]
        self.local = config["local"]
        self.api, self.brain = api, brain
        self.lock = asyncio.Lock()
        self.offset = self.offered = 0
        self.task = None

    def kind(self, mid):
        row = self.db.execute("SELECT kind FROM messages WHERE id=?", (int(mid),)).fetchone()
        return row and row[0]

    def remember(self, mid, kind):
        self.db.execute("INSERT OR REPLACE INTO messages VALUES (?,?)", (int(mid), kind))

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None

    async def route(self, update):
        if "callback_query" in update:
            query = update["callback_query"]
            msg = query.get("message", {})
            return (str(query["from"]["id"]) == self.owner and
                    str(msg.get("chat", {}).get("id")) == self.owner and
                    self.kind(msg["message_id"]) == "out")
        if "message_reaction" in update:
            reaction = update["message_reaction"]
            return (str(reaction["chat"]["id"]) == self.owner and
                    self.kind(reaction["message_id"]) in ("out", "in"))
        msg = update.get("message") or update.get("edited_message") or {}
        if (str(msg.get("chat", {}).get("id")) != self.owner or
                msg["chat"]["type"] != "private" or str(msg.get("from", {}).get("id")) != self.owner):
            return False
        mid = msg["message_id"]
        prior = self.kind(mid)
        if prior in ("private", "split"):
            return False
        if reserved(msg) or (self.kind(int(mid) - 1) == "split"):
            self.db.execute("DELETE FROM receipts WHERE stamp < unixepoch() - 86400")
            first = self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,unixepoch())",
                                    (update["update_id"],)).rowcount
            split = len(msg.get("text", "").encode("utf-16-le")) >= 8000
            if split:
                self.remember(mid, "split")
                return False
            self.remember(mid, "private")
            if (first and not prior and self.brain and reserved(msg)
                    and "message" in update and owner_message(msg, self.owner)):
                await self.stop()
                self.task = asyncio.create_task(self.brain.admit(update))
            return False
        if "edited_message" in update and prior != "in":
            return False
        reply = msg.get("reply_to_message")
        if (reply and (reserved(reply) or self.kind(reply["message_id"]) not in ("in", "out"))) or (
                "external_reply" in msg or "quote" in msg or "pinned_message" in msg):
            return False
        if self.task and not self.task.done() and not prior:
            await self.stop()
        self.remember(mid, "in")
        return True

    async def poll(self, data):
        async with self.lock:
            if self.offered and int(data.get("offset", 0)) == self.offered:
                self.offset, self.offered = self.offered, 0
            updates = await self.api("getUpdates", dict(offset=self.offset, limit=100,
                                     timeout=max(0, min(30, int(data.get("timeout", 0)))),
                                     allowed_updates=["message", "edited_message", "callback_query",
                                                      "message_reaction"]))
            batch = []
            for update in updates:
                if await self.route(update):
                    batch.append(clean(update))
                if not batch:
                    self.offset = update["update_id"] + 1
            if batch:
                self.offered = batch[-1]["update_id"] + 1
            return batch

    async def ordinary(self, method, data, files):
        if method == "deleteWebhook":
            return True
        if method == "getUpdates":
            return await self.poll(data)
        require(method in METHODS)
        if method not in {"getMe", "getFile", "getMyCommands", "setMyCommands", "answerCallbackQuery"}:
            require(str(data.get("chat_id")) == self.owner)
        require(not ({"business_connection_id", "inline_message_id", "message_thread_id",
                      "direct_messages_topic_id", "from_chat_id"} & data.keys()))
        if method.startswith("edit") or method in ("deleteMessage", "setMessageReaction"):
            require(self.kind(data["message_id"]) == "out" or
                    (method == "setMessageReaction" and self.kind(data["message_id"]) == "in"))
        for key in ("reply_to_message_id", "reply_parameters"):
            if key in data:
                value = data[key]
                if key == "reply_parameters":
                    params = json.loads(value) if isinstance(value, str) else value
                    require("chat_id" not in params and "quote" not in params)
                    value = params["message_id"]
                require(self.kind(value) in ("in", "out"))
        payload = data
        if files:
            payload = FormData()
            for key, value in data.items():
                payload.add_field(key, value)
            for key, name, content in files:
                payload.add_field(key, content, filename=name)
        result = clean(await self.api(method, payload))
        if method.startswith("send"):
            for item in result if isinstance(result, list) else [result]:
                if isinstance(item, dict) and item.get("message_id"):
                    self.remember(item["message_id"], "out")
        return result

    async def handle(self, request):
        try:
            require(hmac.compare_digest(request.match_info["token"], self.local))
            method = request.match_info["method"]
            if request.method == "GET":
                require(re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+", method))
                return web.Response(body=await self.api("file", method))
            files = []
            if request.content_type == "application/json":
                data = await request.json()
            elif request.content_type == "multipart/form-data":
                parts = await request.multipart()
                data = {}
                async for part in parts:
                    require(part.name and part.name not in data and
                            not any(f[0] == part.name for f in files))
                    if part.filename:
                        require(re.fullmatch(r"[A-Za-z0-9_-]+", part.name) and
                                part.name not in ("chat_id", "message_id", "reply_parameters"))
                        files.append((part.name, part.filename, bytes(await part.read())))
                    else:
                        data[part.name] = await part.text()
            else:
                data = dict(await request.post())
            result = await self.ordinary(method, data, files)
            return web.json_response(dict(ok=True, result=result))
        except Exception:
            return web.json_response(dict(ok=False, error_code=400, description="Unavailable"), status=400)
