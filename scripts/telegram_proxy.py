"""The local Bot API has no admission endpoint. Only TLS polling can supply updates."""

import asyncio
import hmac
import json
import re
import sqlite3
import time
import unicodedata
from uuid import uuid4

from aiohttp import FormData, web

from telegram_brain import STOP, PrivateFailure, forwarded, fresh, owner_message, require
from telegram_delivery import DeliveryUnknown, ProtectedSend

RESUME = ("Ordinary chat is paused. To return to Hermes, use Reply → /brain resume "
          "on this notice. Resend any ordinary message after confirmation.")
PRIVATE_READY = -1
PRIVATE = ("Private chat paused. Reply to this notice with /brain resume to continue privately. "
           "تم إيقاف المحادثة الخاصة. رد على الرسالة دي بـ /brain resume عشان تكمّل هنا.")
NOTICES = {
    "access": ("Private reading is off. Check Telegram access in Integrations.",
               "القراءة الخاصة مش مفعّلة. راجع إذن تيليجرام في إعدادات الربط."),
    "restart": ("The conversation changed or expired. Send your full question again.",
                "المحادثة اتغيّرت أو انتهت. ابعت سؤالك كامل من جديد."),
    "limit": ("Reached the reading limit. Ask about one topic or a shorter period.",
              "وصلت لحد القراءة. اسأل عن موضوع واحد أو فترة أقصر."),
    "timeout": ("Time ran out. Ask about one topic or a shorter period.",
                "الوقت خلص. اسأل عن موضوع واحد أو فترة أقصر."),
    "length": ("The reply was too long. Ask for a short summary.",
               "الرد كان طويل. اطلب ملخّص قصير."),
}
UNAVAILABLE = ("Private reply unavailable. Ask again in a new message.",
               "الرد الخاص مش متاح. ابعت سؤالك تاني في رسالة جديدة.")
BLOCKED = "Message withheld. No text was forwarded to ordinary chat."
HANDOVER = ("Reply /hermes to this notice to start ordinary Hermes here. Keep private questions in Brain.\n"
            "رد على الرسالة دي بـ /hermes عشان تبدأ هيرمس العادي هنا. خلّي الأسئلة الخاصة في برين.")
ORDINARY = "Ordinary Hermes is ready. هيرمس العادي جاهز."


def private_notice(code):
    en, ar = NOTICES.get(code, UNAVAILABLE)
    return f"{en} Nothing went to ordinary Hermes.\n{ar} مفيش حاجة اتبعتت لهيرمس العادي."


class RateLimit(Exception):
    pass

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


def direct_text(msg, owner, *, dedicated=False):
    return (owner_message(msg, owner)
            and msg.keys() <= {"from", "chat", "message_id", "date", "text", "entities",
                               "link_preview_options", "has_protected_content"}
            and isinstance(msg.get("text"), str) and msg["text"].strip()
            and (len(msg["text"]) <= 4096 if dedicated else len(msg["text"].encode("utf-16-le")) <= 6000))


def clean(value):
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items() if k not in (
            "reply_to_message", "pinned_message", "external_reply", "quote", "reply_to_story",
            "giveaway_message", "checklist_tasks_added", "checklist_tasks_done")}
    return value


async def multipart(request):
    limit = request.client_max_size
    require((request.content_length or 0) <= limit)
    data, files = {}, []
    total = 0
    parts = await request.multipart()
    async for part in parts:
        require(part.name and part.name not in data and not any(f[0] == part.name for f in files))
        require(not part.headers.get("Content-Transfer-Encoding") and not part.headers.get("Content-Encoding"))
        content = bytearray()
        while chunk := await part.read_chunk():
            total += len(chunk)
            require(total <= limit and request.content.total_bytes <= limit)
            content.extend(chunk)
        if part.filename:
            require(re.fullmatch(r"[A-Za-z0-9_-]+", part.name) and
                    part.name not in ("chat_id", "message_id", "reply_parameters"))
            files.append((part.name, part.filename, content))
        else:
            data[part.name] = content.decode()
    require(request.content.total_bytes <= limit)
    return data, files


class Proxy:
    def __init__(self, db, config, api, brain, *, separate=None):
        self.db = sqlite3.connect(db)
        self.db.execute("CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, kind TEXT)")
        self.db.execute("CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, stamp INTEGER)")
        self.db.execute("CREATE TABLE IF NOT EXISTS routing(owner TEXT PRIMARY KEY, notice INTEGER, boundary INTEGER)")
        self.owner = config["telegram"]
        self.local = config["local"]
        self.bot = self.local.split(":")[0]
        self.send = ProtectedSend(api, self.owner, self.bot)
        self.started = int(time.time())
        self.ordinary_after = self.challenge = None
        self.dedicated = None
        with self.db:
            self.hold = bool(self.db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='handover'").fetchone())
            if self.hold or config.get("telegram_mode") in ("separate", "hold"):
                require(not brain and self.db.execute("SELECT owner FROM routing").fetchall() == [(self.owner,)])
                self.hold = True
                self.db.execute("CREATE TABLE IF NOT EXISTS handover(bot TEXT PRIMARY KEY, epoch TEXT)")
                if separate:
                    self.db.execute("INSERT OR IGNORE INTO handover VALUES (?,?)", (separate, str(uuid4())))
                    rows = self.db.execute("SELECT bot,epoch FROM handover").fetchall()
                    require(len(rows) == 1 and rows[0][0] == separate and separate != self.bot)
                    self.dedicated = "brain:" + separate + ":" + rows[0][1]
                else:
                    self.db.execute("UPDATE handover SET epoch=?", (str(uuid4()),))
            self.db.execute("INSERT OR IGNORE INTO routing VALUES (?,NULL,0)", (self.owner,))
            self.db.execute("CREATE TABLE IF NOT EXISTS private_route(owner TEXT PRIMARY KEY, bot TEXT)")
            if config.get("private_default") is True or self.hold:
                self.db.execute("INSERT OR IGNORE INTO private_route VALUES (?,?)", (self.owner, self.bot))
            binding = self.db.execute("SELECT owner,bot FROM private_route").fetchall()
            require(not binding or binding == [(self.owner, self.bot)])
            self.private_default = bool(binding)
            if self.private_default:
                self.db.execute("UPDATE routing SET notice=coalesce(notice,?) WHERE owner=?",
                                (PRIVATE_READY, self.owner))
                self.db.execute("""CREATE TRIGGER IF NOT EXISTS keep_private BEFORE UPDATE OF notice ON routing
                    WHEN NEW.notice IS NULL BEGIN SELECT RAISE(ABORT, 'Private routing'); END""")
        self.serving = config.get("private_default") is True and brain and brain.dialogue
        self.api, self.brain = api, brain
        self.lock = asyncio.Lock()
        self.offset = self.offered = 0
        self.task = None

    def kind(self, mid):
        row = self.db.execute("SELECT kind FROM messages WHERE id=?", (int(mid),)).fetchone()
        return row and row[0]

    def remember(self, mid, kind):
        self.db.execute("INSERT OR REPLACE INTO messages VALUES (?,?)", (int(mid), kind))

    @property
    def notice(self):
        return self.db.execute("SELECT notice FROM routing WHERE owner=?", (self.owner,)).fetchone()[0]

    def resume(self, update, notice, command="/brain resume"):
        if notice is None or notice <= 0 or not fresh(update):
            return False
        msg = update["message"].copy()
        reply = msg.pop("reply_to_message", {})
        actor = reply.get("from", {})
        return (msg.get("text") == command and direct_text(msg, self.owner)
                and msg["message_id"] > notice and reply.get("message_id") == notice
                and actor.get("is_bot") is True and str(actor.get("id")) == self.bot
                and reply.get("chat", {}).get("type") == "private"
                and str(reply["chat"].get("id")) == self.owner)

    async def prompt(self, reason, resumed=False):
        text = reason if resumed else (reason + "\n" if reason else "") + (PRIVATE if self.private_default else RESUME)
        try:
            mid = await self.send(text)
            if not resumed:
                with self.db:
                    self.db.execute("UPDATE routing SET notice=? WHERE owner=? AND notice=0",
                                    (mid, self.owner))
        except Exception:
            return False
        return True

    async def private(self, update):
        msg = update.get("message", {})
        reason = BLOCKED
        if owner_message(msg, self.owner):
            if msg.get("text") == "/brain stop":
                reason = STOP
            elif self.brain and reserved(msg):
                reason = await self.brain.admit(update)
                if isinstance(reason, DeliveryUnknown):
                    return
        await self.prompt(reason)

    async def intercept(self, update, mid, notice):
        with self.db:
            self.db.execute("DELETE FROM receipts WHERE stamp < unixepoch() - 86400")
            first = self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,unixepoch())",
                                    (update["update_id"],)).rowcount
            self.remember(mid, "private")
            resumed = first and self.resume(update, notice)
            self.db.execute("UPDATE routing SET notice=?, boundary=max(boundary,?) WHERE owner=?",
                            (None if resumed else 0, mid, self.owner))
        await self.stop()
        if resumed:
            self.task = asyncio.create_task(self.prompt("Ordinary Hermes chat resumed.", resumed=True))
        else:
            self.task = asyncio.create_task(self.private(update if first else {}))

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None

    async def protected(self, update, msg, mid, notice):
        text = msg.get("text", "")
        direct = owner_message(msg, self.owner) and fresh(update) and 0 < len(text) <= 3000
        resume = self.resume(update, notice)
        ready = direct and notice == PRIVATE_READY
        ordinary = re.fullmatch(r"/hermes (.+) /send", text) if ready else None
        if self.serving and ordinary and ordinary[1].strip() and not reserved({"text": ordinary[1]}):
            await self.stop()
            update["message"] = {k: msg[k] for k in ("from", "chat", "date", "message_id")}
            update["message"]["text"] = ordinary[1]
            with self.db:
                self.remember(mid, "in")
            return True
        framed = text.startswith("/brain ") and text.endswith(" /end")
        held = not resume and (not ready or (text.startswith("/") and not framed and not ordinary))
        with self.db:
            first = self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,unixepoch())",
                                    (update["update_id"],)).rowcount
            self.remember(mid, "private")
            if not first:
                return False
            self.db.execute("UPDATE routing SET notice=?, boundary=max(boundary,?) WHERE owner=?",
                            (0 if held else PRIVATE_READY, mid, self.owner))
        await self.stop()
        if resume:
            self.task = asyncio.create_task(self.prompt("Private routing resumed. المحادثة لسه خاصة.", True))
        elif held:
            if self.serving:
                self.serving.continuation = None
            self.task = asyncio.create_task(self.prompt(BLOCKED))
        elif self.serving:
            self.task = asyncio.create_task(self.chat(update))
        else:
            self.task = asyncio.create_task(self.prompt(private_notice("access"), True))
        return False

    async def chat(self, update):
        reason = await self.brain.admit(update)
        if reason and not isinstance(reason, DeliveryUnknown):
            self.serving.continuation = None
            code = str(reason) if isinstance(reason, PrivateFailure) else None
            await self.prompt(private_notice(code), True)

    async def handover(self, update):
        msg = update.get("message") or update.get("edited_message") or {}
        mid = msg.get("message_id")
        if (not self.dedicated or type(mid) is not int or mid <= 0 or
                str(msg.get("chat", {}).get("id")) != self.owner):
            return False
        with self.db:
            if "edited_message" not in update:
                if not self.db.execute("UPDATE routing SET boundary=? WHERE owner=? AND boundary<?",
                                       (mid, self.owner, mid)).rowcount:
                    return False
            if not self.db.execute("INSERT OR IGNORE INTO receipts VALUES (?,unixepoch())",
                                   (update["update_id"],)).rowcount:
                return False
        new = fresh(update) and msg["date"] > self.started
        plain = new and direct_text(msg, self.owner)
        try:
            if new and self.resume(update, self.challenge, "/hermes"):
                self.challenge = None
                self.ordinary_after = await self.send(ORDINARY)
            elif plain and msg["text"] == "/hermes":
                self.ordinary_after = self.challenge = None
                self.challenge = await self.send(HANDOVER)
            elif (plain and self.ordinary_after and mid > self.ordinary_after
                  and not reserved(msg) and not msg["text"].lstrip().startswith("/hermes ")):
                update["message"] = {k: msg[k] for k in ("from", "chat", "date", "message_id", "text")}
                with self.db:
                    self.remember(mid, "in")
                return True
            else:
                self.ordinary_after = None
        except DeliveryUnknown:
            self.ordinary_after = self.challenge = None
        return False

    async def route(self, update):
        if self.hold:
            return await self.handover(update)
        notice = self.notice
        if "callback_query" in update:
            query = update["callback_query"]
            msg = query.get("message", {})
            return (notice is None and str(query["from"]["id"]) == self.owner and
                    str(msg.get("chat", {}).get("id")) == self.owner and
                    self.kind(msg["message_id"]) == "out")
        if "message_reaction" in update:
            reaction = update["message_reaction"]
            return (notice is None and str(reaction["chat"]["id"]) == self.owner and
                    self.kind(reaction["message_id"]) in ("out", "in"))
        msg = update.get("message") or update.get("edited_message") or {}
        if (str(msg.get("chat", {}).get("id")) != self.owner or
                msg["chat"]["type"] != "private" or str(msg.get("from", {}).get("id")) != self.owner):
            return False
        mid = msg["message_id"]
        prior = self.kind(mid)
        if prior in ("private", "split"):
            return False
        boundary = self.db.execute("SELECT boundary FROM routing WHERE owner=?", (self.owner,)).fetchone()[0]
        if self.private_default:
            if mid <= boundary or "message" not in update:
                return False
            return await self.protected(update, msg, mid, notice)
        if mid <= boundary and "message" in update:
            return prior == "in" and not reserved(msg) and not forwarded(msg)
        if reserved(msg) or notice is not None:
            await self.intercept(update, mid, notice)
            return False
        if forwarded(msg):
            return False
        if "edited_message" in update and prior != "in":
            return False
        reply = msg.get("reply_to_message")
        if (reply and (reserved(reply) or self.kind(reply["message_id"]) not in ("in", "out"))) or (
                "external_reply" in msg or "quote" in msg or "pinned_message" in msg):
            return False
        with self.db:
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
            require(not self.hold or self.ordinary_after and int(data["message_id"]) > self.ordinary_after)
            require(self.kind(data["message_id"]) == "out" or
                    (method == "setMessageReaction" and self.kind(data["message_id"]) == "in"))
        for key in ("reply_to_message_id", "reply_parameters"):
            if key in data:
                value = data[key]
                if key == "reply_parameters":
                    params = json.loads(value) if isinstance(value, str) else value
                    require("chat_id" not in params and "quote" not in params)
                    value = params["message_id"]
                require(not self.hold or self.ordinary_after and int(value) > self.ordinary_after)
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
                    with self.db:
                        self.remember(item["message_id"], "out")
        return result

    async def handle(self, request):
        try:
            require(hmac.compare_digest(request.match_info["token"], self.local))
            method = request.match_info["method"]
            if request.method == "GET":
                require(re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+", method))
                return web.Response(body=await self.api("file", method))
            require(method in METHODS or method in ("getUpdates", "deleteWebhook"))
            files = []
            if request.content_type == "application/json":
                data = await request.json()
            elif request.content_type == "multipart/form-data":
                data, files = await multipart(request)
            else:
                data = dict(await request.post())
            result = await self.ordinary(method, data, files)
            return web.json_response(dict(ok=True, result=result))
        except RateLimit as limit:
            return web.json_response(dict(ok=False, error_code=429, description="Too Many Requests",
                                          parameters={"retry_after": limit.args[0]}), status=429)
        except Exception:
            return web.json_response(dict(ok=False, error_code=400, description="Unavailable"), status=400)
