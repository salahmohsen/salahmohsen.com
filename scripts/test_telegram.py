"""Synthetic-only pinned Hermes, private pipes and disposable Payload database."""

import asyncio
import json
import tempfile
import time
import os
import sqlite3
import unittest
from contextlib import AsyncExitStack, aclosing
from pathlib import Path
from uuid import uuid4

from aiohttp import ClientSession, FormData, UnixConnector, web
from aiohttp.test_utils import TestServer
from telegram import Bot
from telegram.error import RetryAfter

from private_dialogue import Dialogue, OPERATIONS, TELEGRAM, respond
from telegram_brain import Brain, Partner, STOP
from telegram_dedicated import check_batch
from telegram_delivery import CONFIRMATION, TOO_LONG, DeliveryUnknown, ProtectedSend, is_bot, parts, source_keyboard
from telegram_gateway import client, completed, configure, lock_broker, telegram_result
from telegram_proxy import BLOCKED, RESUME, Proxy, private_notice
from telegram_transport import BrainRequest, dedicated_api

OWNER = "747474"


async def advance(seconds):
    await asyncio.sleep(0)


def update(mid, text="/brain question /end"):
    return {"update_id": mid + 100, "message": {
        "message_id": mid, "date": int(time.time()), "text": text,
        "from": {"id": int(OWNER), "is_bot": False, "first_name": "Synthetic"},
        "chat": {"id": int(OWNER), "type": "private"}}}


def resume(mid, notice):
    raw = update(mid, "/brain resume")
    raw["message"]["reply_to_message"] = {
        "message_id": notice, "chat": raw["message"]["chat"], "from": {"id": 12345, "is_bot": True}}
    return raw


def receipt(mid, text, bot=12345):
    msg = update(mid, text)["message"]
    msg["from"] = dict(id=bot, is_bot=True)
    msg["has_protected_content"] = True
    return msg


def message(text, phase="final_answer"):
    return dict(type="message", role="assistant", status="completed", phase=phase,
                content=[dict(type="output_text", text=text)])


class Telegram:
    def __init__(self, bot):
        self.bot = bot
        self.sent = []
        self.actions = asyncio.Queue()
        self.typing = None
        self.updates = asyncio.Queue()
        self.polling = asyncio.Queue()

    async def __call__(self, method, data):
        if method == "getMe":
            return dict(id=self.bot, is_bot=True)
        if method == "getUpdates":
            self.polling.put_nowait(data["offset"])
            return await self.updates.get()
        if method == "sendChatAction":
            self.actions.put_nowait(data)
            return await self.typing() if self.typing else True
        if method != "sendMessage":
            raise AssertionError(method)
        self.sent.append(data)
        sent = receipt(800 + len(self.sent), data["text"], self.bot)
        sent["link_preview_options"] = data["link_preview_options"]
        if "reply_markup" in data:
            sent["reply_markup"] = data["reply_markup"]
        return sent


async def loopback(test, upstream):
    async def handle(request):
        method = request.match_info["method"]
        form = await request.post()
        data = {k: v if k in ("chat_id", "text", "action") else json.loads(v)
                for k, v in form.items()}
        try:
            result = await upstream(method, data)
        except TimeoutError:
            return web.Response(status=504)
        if isinstance(result, web.Response):
            return result
        if method == "getMe":
            result["first_name"] = "Synthetic"
        return web.json_response(dict(ok=True, result=result))

    app = web.Application()
    app.router.add_post("/bot56789:dummy/{method}", handle)
    server = await test.enterAsyncContext(TestServer(app, handler_cancellation=True))
    bot = Bot("56789:dummy", base_url=str(server.make_url("/bot")),
              request=BrainRequest(), get_updates_request=BrainRequest())
    test.addAsyncCleanup(bot.shutdown)
    return dedicated_api(bot)


class Transport(unittest.IsolatedAsyncioTestCase):
    async def test_unmodified_results_and_one_attempt(self):
        attempts = []
        text = CONFIRMATION["/incognito"]
        commands = [dict(type="bot_command", offset=o, length=4) for o in (65, 152)]
        valid = dict(receipt(17, text, 56789), entities=commands)

        async def upstream(method, data):
            if method == "getMe":
                return dict(id=56789, is_bot=True)
            if method == "getUpdates":
                return [raw]
            attempts.append((method, data))
            return response

        api = await loopback(self, upstream)
        self.assertTrue(is_bot(await api("getMe", {}), "56789"))
        raw = update(3, "إزيك؟")
        raw["message"].update(reply_to_message=None)
        self.assertEqual(await api("getUpdates", dict(offset=0, timeout=30, allowed_updates=["message"])), [raw])
        body = json.dumps(valid)
        for response in (dict(valid, link_preview_options=None), dict(valid, link_preview_options=False),
                         dict(valid, link_preview_options={"is_disabled": False}), dict(valid, entities=None),
                         dict(valid, entities=commands[::-1]), dict(valid, quote=None), dict(valid, message_id=16),
                         dict(valid, has_protected_content=False), dict(valid, chat=dict(id=1, type="private")),
                         dict(valid, **{"from": dict(id=1, is_bot=True)}),
                         web.json_response(dict(ok=False, result=valid)),
                         web.json_response(dict(ok=True, result=valid), status=201),
                         web.json_response(dict(ok=True, result=valid), status=429),
                         web.Response(content_type="application/json", text='{"ok":true,"result":null,"result":' + body + '}'),
                         web.Response(content_type="application/json", body=b'{')):
            before = len(attempts)
            with self.assertRaises(DeliveryUnknown):
                await ProtectedSend(api, OWNER, "56789")(text, after=16)
            self.assertEqual(len(attempts), before + 1)
        for response in (valid, dict(valid, link_preview_options={"is_disabled": True})):
            self.assertEqual(await ProtectedSend(api, OWNER, "56789")(text, after=16), 17)
        for method, data in attempts:
            self.assertEqual(method, "sendMessage")
            self.assertEqual(data, dict(chat_id=OWNER, text=text, protect_content=True,
                                        link_preview_options={"is_disabled": True}))

    def test_ambiguous_batch_stops_before_acknowledgement(self):
        for batch in (None, {}, [None], [{}], [dict(update_id=True)], [dict(update_id=-1)],
                      [dict(update_id=1, message=False), dict(update_id=1, message=0)],
                      [dict(update_id=2**63)], [update(4), update(3)], [update(3), update(3, "other")]):
            with self.assertRaises(ValueError):
                check_batch(batch, 0)
        with self.assertRaises(ValueError):
            check_batch([update(3)], 104)

    async def test_exclusive_broker_lifetime(self):
        with tempfile.TemporaryDirectory() as home:
            async with AsyncExitStack() as first:
                lock_broker(home, first)
                async with AsyncExitStack() as second:
                    with self.assertRaises(BlockingIOError):
                        lock_broker(home, second)
            async with AsyncExitStack() as restarted:
                lock_broker(home, restarted)


class Delivery(unittest.IsolatedAsyncioTestCase):
    def test_plain_text_boundaries(self):
        for text in ("🌧" * 2001, "a" * 4096, "🌧" * 4096):
            self.assertEqual(parts(text), [text])
        for cluster in ("وَ", "👨‍👩‍👧‍👧", "🇪🇬", "👍🏾"):
            first = "q" * 4095
            self.assertEqual(parts(first + cluster), [first, cluster])
        line = "ع" * 3850 + "\n"
        url = "https://example.invalid/" + "a" * 375
        self.assertEqual(parts(line + url), [line, url])
        for text in ("x" * 4097, "سؤال مهم. " * 3200, "🌧" * 16384):
            chunks = parts(text)
            self.assertEqual("".join(chunks), text)
            self.assertTrue(all(0 < len(chunk) <= 4096 for chunk in chunks))
        for text in ("x" * 32769, "x" + "\u0301" * 4096):
            with self.assertRaises(ValueError):
                parts(text)

    async def test_only_a_verified_receipt_counts(self):
        api = Telegram(12345)
        text = "https://example.invalid/ مثال"
        self.assertEqual(await ProtectedSend(api, OWNER, "12345")(text), 801)
        self.assertEqual(api.sent, [dict(chat_id=OWNER, text=text, protect_content=True,
                                         link_preview_options={"is_disabled": True})])
        valid = receipt(17, text)
        for bad in (None, {}, dict(valid, chat={}), dict(valid, chat=dict(id=1, type="private")),
                    dict(valid, chat=dict(id=int(OWNER), type="group")), receipt(17, text, 67890),
                    dict(valid, message_id=True), dict(valid, message_id=0), dict(valid, text="other"),
                    dict(valid, has_protected_content=False), dict(valid, link_preview_options={})):
            async def invalid(method, data):
                return bad
            with self.assertRaises(DeliveryUnknown):
                await ProtectedSend(invalid, OWNER, "12345")(text)

    async def test_switch_receipts_are_bound_to_the_plain_confirmation(self):
        text = CONFIRMATION["/incognito"]
        commands = [dict(type="bot_command", offset=o, length=4) for o in (65, 152)]
        valid = dict(receipt(17, text), entities=commands)

        async def api(method, data):
            return sent

        send = ProtectedSend(api, OWNER, "12345")
        for options in (None, {}, {"is_disabled": False}, {"is_disabled": 1},
                        {"is_disabled": True, "url": "https://example.invalid"}):
            sent = dict(valid, link_preview_options=options)
            with self.assertRaises(DeliveryUnknown):
                await send(text, after=16)
        for change in (dict(text=text + " "), dict(entities=None), dict(entities=commands[:1]),
                       dict(entities=commands[::-1]), dict(entities=commands * 2),
                       dict(entities=[dict(commands[0], offset=65.0), commands[1]]),
                       dict(entities=[commands[0], dict(commands[1], length=3)]),
                       dict(entities=[dict(commands[0], type="text_link", url="https://example.invalid"),
                                      commands[1]]),
                       dict(forward_origin={}), dict(reply_markup={}), dict(sender_chat={}),
                       dict(chat=dict(id=1, type="private")), dict(chat=dict(id=int(OWNER), type="group")),
                       {"from": dict(id=67890, is_bot=True)}, dict(has_protected_content=False)):
            sent = dict(valid, **change)
            with self.assertRaises(DeliveryUnknown):
                await send(text, after=16)
        for sent in (dict(valid, text=CONFIRMATION["/new"]), receipt(17, "https://example.invalid")):
            with self.assertRaises(DeliveryUnknown):
                await send(sent["text"], after=16)
        sent = valid
        self.assertEqual(await send(text, after=16), 17)
        with self.assertRaises(DeliveryUnknown):
            await send(text, after=16)
        sent = dict(valid, message_id=19, link_preview_options={"is_disabled": True})
        self.assertEqual(await send(text, after=18), 19)

    def test_source_buttons_reject_supplied_destinations(self):
        source = dict(key=str(uuid4()), label="Note", detail="unknown")
        for invalid in (dict(source, url="https://other.invalid"), dict(source, key="https://other.invalid"),
                        dict(source, key=source["key"] + "?token=x")):
            with self.assertRaises(ValueError):
                source_keyboard("fixture.invalid", dict(locale="en", sources=[invalid]))

    def test_source_keyboard_capacity(self):
        sources = [dict(key=str(uuid4()), label=str(i), detail="unknown") for i in range(17)]
        for locale in ("ar", "en"):
            keyboard = source_keyboard("fixture.invalid", dict(locale=locale, sources=sources[:16]))
            self.assertEqual(len(keyboard["inline_keyboard"]), 16)
            for invalid in (sources, [], sources[:2] * 2):
                with self.assertRaises(ValueError):
                    source_keyboard("fixture.invalid", dict(locale=locale, sources=invalid))

    async def test_single_use_answer_is_never_split(self):
        api = Telegram(12345)
        async def partner(turn, ids, question, send):
            return "🌧" * int(question)
        brain = Brain(OWNER, partner, ProtectedSend(api, OWNER, "12345"))
        self.assertIsNone(await brain.admit(update(1, "/brain 4096 /end")))
        self.assertEqual(await brain.admit(update(2, "/brain 4097 /end")), STOP)
        self.assertEqual([m["text"] for m in api.sent], ["🌧" * 4096])


class Ingress(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.sent, self.queue, self.calls = [], [], []
        self.notices, self.turns = [], []
        self.started = asyncio.Event()
        self.release = asyncio.Event()

        async def api(method, data):
            if method == "getUpdates":
                return self.queue
            if method == "sendMessage" and data.get("protect_content"):
                self.notices.append(data["text"])
                self.turns.append((self.brain.active, self.brain.update))
                return receipt(800 + len(self.notices), data["text"])
            self.calls.append(method)
            if method == "getMe":
                return dict(id=12345, is_bot=True, first_name="Test", username="test_bot")
            return dict(update(777, "ordinary")["message"], reply_to_message={"text": "hidden"})

        async def deliver(text):
            self.sent.append(text)

        async def partner(turn, ids, question, send):
            self.started.set()
            if question == "timeout":
                raise TimeoutError()
            if question == "fail":
                raise RuntimeError("hidden")
            await self.release.wait()
            return "private result"

        self.brain = Brain(OWNER, partner, deliver)
        self.config = dict(telegram=OWNER, local="12345:test")
        self.proxy = Proxy(":memory:", self.config, api, self.brain)

    async def asyncTearDown(self):
        await self.proxy.stop()
        self.proxy.db.close()

    async def test_only_ordinary_reaches_dispatch(self):
        self.queue = [update(i) for i in range(1, 7)]
        self.queue[0]["message"]["from"]["id"] += 1
        self.queue[1]["message"]["chat"]["type"] = "group"
        self.queue[2]["message"]["from"]["is_bot"] = True
        self.queue[3]["message"]["forward_origin"] = {}
        self.queue[4]["message"]["message_thread_id"] = 12
        self.queue[5]["message"]["chat"]["id"] += 1
        self.queue.insert(0, update(1, "ordinary"))
        self.queue.append(update(8, "/brain timeout /end"))
        self.assertEqual(await self.proxy.poll({}), [self.queue[0]])
        await self.proxy.task
        self.assertEqual(self.notices[-1], STOP + "\n" + RESUME)
        self.assertEqual(self.turns[-1], (None, None))
        count = len(self.notices)
        await self.proxy.poll({})
        self.assertEqual(len(self.notices), count)
        self.assertFalse(await self.proxy.route(update(9, "/brain fail /end")))
        await self.proxy.task
        self.assertEqual(self.notices[-1], STOP + "\n" + RESUME)
        self.assertEqual(self.sent, [])

    async def test_no_private_edit_quote_or_proxy_admission(self):
        for mid, field in enumerate(("forward_origin", "forward_from", "forward_date"), 1):
            forwarded = update(mid, "forwarded")
            forwarded["message"][field] = {}
            self.assertFalse(await self.proxy.route(forwarded))
        await self.proxy.route(update(11))
        self.assertFalse(await self.proxy.route({"edited_message": update(11, "changed")["message"]}))
        reply = update(12, "answer")
        reply["message"]["reply_to_message"] = update(11)["message"]
        self.assertFalse(await self.proxy.route(reply))
        for method in ("forwardMessage", "copyMessage", "setWebhook", "editMessageText", "brain"):
            with self.assertRaises(ValueError):
                await self.proxy.ordinary(method, dict(chat_id=OWNER, message_id=11), [])
        self.assertEqual(self.calls, [])
        result = await self.proxy.ordinary("sendMessage", dict(chat_id=OWNER, text="/brain"), [])
        self.assertNotIn("reply_to_message", result)
        await self.proxy.ordinary("editMessageText", dict(chat_id=OWNER, message_id=777), [])
        self.assertEqual(self.calls, ["sendMessage", "editMessageText"])

    async def test_ptb_loopback(self):
        app = web.Application()
        app.router.add_post("/bot{token}/{method}", self.proxy.handle)
        async with TestServer(app) as server:
            base = str(server.make_url("/bot"))
            async with Bot(self.proxy.local, base_url=base) as bot:
                self.assertTrue(await bot.delete_webhook(drop_pending_updates=True))
                self.queue = [update(1, "hello"), update(2, "/brain fail /end")]
                batch = await bot.get_updates(timeout=0)
                self.assertEqual([u.message.text for u in batch], ["hello"])
                await self.proxy.task
                self.assertEqual(self.notices, [STOP + "\n" + RESUME])
                self.assertIsNone((await bot.send_message(OWNER, "Test")).reply_to_message)
                await bot.send_document(OWNER, b"synthetic", filename="test.txt")
                self.assertEqual(self.calls, ["getMe", "sendMessage", "sendDocument"])
                self.proxy.brain = None
                self.queue = [update(4), update(5, "still works")]
                self.assertEqual(await bot.get_updates(), ())
                await self.proxy.task
                self.assertEqual(self.notices[-1], BLOCKED + "\n" + RESUME)
                self.queue = [resume(900, self.proxy.notice), update(901, "still works")]
                self.assertEqual([u.message.text for u in await bot.get_updates()], ["still works"])
                await self.proxy.task
                self.assertEqual(self.sent, [])

    async def test_split_pause_persists_until_owner_replies(self):
        for enabled in (True, False):
            for units, gap in ((4096, 1), (4096, 2), (3900, 1)):
                with (self.subTest(enabled=enabled, units=units, gap=gap),
                      self.assertNoLogs(level="WARNING"), tempfile.TemporaryDirectory() as tmp):
                    db = tmp + "/state.sqlite"
                    brain = self.brain if enabled else None
                    proxy = Proxy(db, self.config, self.proxy.api, brain)
                    prefix = "/brain " + "x" * (units - 7)
                    self.assertEqual(len(prefix.encode("utf-16-le")), units * 2)
                    first = update(10, prefix)
                    first["message"]["date"] -= 60
                    self.queue = [first]
                    self.assertEqual(await proxy.poll({}), [])
                    await proxy.task
                    initial = proxy.notice
                    self.assertGreater(initial, 0)
                    proxy.db.close()
                    proxy = Proxy(db, self.config, self.proxy.api, brain)
                    self.assertEqual(proxy.notice, initial)
                    self.queue = [update(10 + gap, "private suffix"), update(45, "private tail /end")]
                    self.assertEqual(await proxy.poll({}), [])
                    await proxy.task
                    self.assertEqual(self.notices[-1], BLOCKED + "\n" + RESUME)
                    self.assertFalse(self.started.is_set())
                    self.assertFalse(await proxy.route(resume(1000, initial)))
                    await proxy.task
                    self.assertGreater(proxy.notice, initial)
                    forged = resume(1001, proxy.notice)
                    forged["message"]["reply_to_message"]["from"]["id"] += 1
                    self.assertFalse(await proxy.route(forged))
                    await proxy.task
                    old = resume(1002, proxy.notice)
                    old["message"]["date"] -= 600
                    self.assertFalse(await proxy.route(old))
                    await proxy.task
                    self.assertIsNotNone(proxy.notice)
                    unbound = update(1003, "/brain resume")
                    self.assertFalse(await proxy.route(unbound))
                    await proxy.task
                    good = resume(1004, proxy.notice)
                    self.assertFalse(await proxy.route(good))
                    await proxy.task
                    self.assertIsNone(proxy.notice)
                    self.assertIn("resumed", self.notices[-1])
                    quote = update(1005, "private quote")
                    quote["message"]["reply_to_message"] = first["message"]
                    normal = update(1006, "ordinary after recovery")
                    self.queue = [good, quote, normal]
                    self.assertEqual(await proxy.poll({}), [normal])
                    self.assertFalse(await proxy.route(update(1007, "/brain stop")))
                    await proxy.task
                    self.assertFalse(await proxy.route(good))
                    self.assertIsNotNone(proxy.notice)
                    persisted = "\n".join(proxy.db.iterdump())
                    for fragment in (prefix, "private suffix", "private tail", "private quote"):
                        self.assertNotIn(fragment, persisted)
                        self.assertNotIn(fragment, "".join(self.notices))
                    proxy.db.close()

    async def test_recovery_follows_a_complete_answer_and_stop(self):
        self.release.set()
        self.assertFalse(await self.proxy.route(update(1)))
        await self.proxy.task
        self.assertEqual(self.sent, ["private result"])
        self.assertEqual(self.notices, [RESUME])
        self.assertEqual(self.turns, [(None, None)])
        self.assertFalse(await self.proxy.route(update(2, "/brain stop")))
        await self.proxy.task
        self.assertEqual(self.notices[-1], STOP + "\n" + RESUME)

    async def test_private_interruption_timeout_and_failed_delivery(self):
        attempts = []

        async def site(path, body):
            self.assertEqual(path, TELEGRAM)
            if body.get("action") == "cancel":
                return dict(status="cancelled")
            attempts.append(body)
            if len(attempts) == 1:
                self.started.set()
                await self.release.wait()
            if len(attempts) == 2:
                raise TimeoutError()
            if "confirm" in body:
                return dict(approved=True)
            return dict(answer="Withheld", continuation=str(uuid4()))

        async def failed(text):
            raise RuntimeError("Sensitive")

        cfg = dict(self.config, private_default=True)
        dialogue = Dialogue(cfg, site, None)
        brain = Brain(OWNER, None, failed, dialogue)
        proxy = Proxy(":memory:", cfg, self.proxy.api, brain)
        self.addCleanup(proxy.db.close)
        self.assertFalse(await proxy.route(update(1, "Interrupted")))
        await self.started.wait()
        first = proxy.task
        self.assertFalse(await proxy.route(update(2, "سؤال جديد")))
        await proxy.task
        self.assertTrue(first.cancelled())
        self.assertEqual(len(self.notices), 1)
        self.assertIn("Time ran out", self.notices[0])
        self.assertIn("الوقت خلص", self.notices[0])
        before_delivery = self.notices.copy()
        self.assertFalse(await proxy.route(update(3, "Try delivery")))
        await proxy.task
        self.assertEqual(len(attempts), 4)
        self.assertIn("confirm", attempts[-1])
        self.assertIsNone(dialogue.continuation)
        self.assertEqual(self.notices, before_delivery)
        for fragment in ("Sensitive", "Withheld", "Integrations", "Interrupted", "سؤال جديد"):
            self.assertNotIn(fragment, str(self.notices))
        self.assertFalse(self.calls)

    async def test_multipart_total(self):
        app = web.Application(client_max_size=2048)
        app.router.add_post("/bot{token}/{method}", self.proxy.handle)
        async with TestServer(app) as server, ClientSession() as client:
            url = server.make_url("/bot12345:test/sendMediaGroup")
            for chunked in (True, False):
                form = FormData()
                form.add_field("chat_id", OWNER)
                form.add_field("document", b"x" * 1200, filename="a.txt")
                form.add_field("photo", b"y" * 1200, filename="b.txt")
                async with client.post(url, data=form, chunked=chunked or None) as response:
                    self.assertEqual(response.status, 400)
            self.assertEqual(self.calls, [])

    async def test_ordinary_rate_limit(self):
        async def limited(request):
            return web.json_response(dict(ok=False, error_code=429, description="hidden",
                                          parameters=dict(retry_after=17, private="hidden")), status=429)

        upstream = web.Application()
        upstream.router.add_post("/", limited)
        ordinary = self.proxy.api
        app = web.Application()
        app.router.add_post("/bot{token}/{method}", self.proxy.handle)
        async with TestServer(upstream) as remote, ClientSession() as http, TestServer(app) as server:
            async def api(method, data):
                if method == "getMe":
                    return await ordinary(method, data)
                async with http.post(remote.make_url("/")) as response:
                    return await telegram_result(response)

            self.proxy.api = api
            async with Bot(self.proxy.local, base_url=str(server.make_url("/bot"))) as bot:
                with self.assertRaises(RetryAfter):
                    await bot.send_message(OWNER, "ordinary")
            async with http.post(server.make_url("/bot12345:test/sendMessage"),
                                 json=dict(chat_id=OWNER, text="ordinary")) as response:
                self.assertEqual(response.status, 429)
                self.assertEqual(await response.json(), dict(ok=False, error_code=429,
                                 description="Too Many Requests", parameters={"retry_after": 17}))

    async def test_turn_change_and_shutdown(self):
        for i, key in enumerate(("profile", "chat_id", "user_id", "message_id"), 20):
            self.started.clear()
            self.release.clear()
            self.assertFalse(await self.proxy.route(update(i)))
            await self.started.wait()
            setattr(self.brain.active.source, key, "other")
            self.release.set()
            await self.proxy.task
        self.assertEqual(self.notices, [STOP + "\n" + RESUME] * 4)
        for i, attr in enumerate(("sid", "key", "message", "update", "text"), 30):
            self.release.clear()
            self.started.clear()
            await self.proxy.route(update(i))
            await self.started.wait()
            setattr(self.brain.active, attr, "forged")
            self.release.set()
            await self.proxy.task
        self.assertEqual(self.notices, [STOP + "\n" + RESUME] * 9)
        self.release.clear()
        self.started.clear()
        await self.proxy.route(update(35))
        await self.started.wait()
        self.assertFalse(await self.proxy.route(update(36, "ordinary")))
        await self.proxy.task
        self.assertEqual(self.notices[-1], BLOCKED + "\n" + RESUME)
        self.assertIsNone(self.brain.active)
        self.started.clear()
        await self.proxy.route(update(37))
        await self.started.wait()
        await self.proxy.stop()
        self.assertIsNone(self.brain.active)
        self.assertNotIn("private result", self.sent)


def separate(cfg):
    return dict(cfg, private_default=False, telegram_mode="separate",
                brain_bot_id="56789", brain_bot="56789:dummy")


class Routing(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.old, self.new = Telegram(12345), Telegram(56789)
        self.cfg = dict(telegram=OWNER, local="12345:test", private_default=True,
                        owner=1, agent=2, host="fixture.invalid", brain_socket="fixture")
        legacy = Proxy(self.home / ".brain.sqlite", self.cfg, self.old, None)
        with legacy.db:
            legacy.remember(4, "in")
        legacy.db.close()

    async def start(self, cfg, enabled=True, site=None):
        proxy, dialogue, dedicated = await configure(
            self.home, cfg, enabled, self.old, await loopback(self, self.new), site, None)
        self.addCleanup(proxy.db.close)
        proxy.started -= 1
        if dedicated:
            self.addCleanup(dedicated.db.close)
            self.addAsyncCleanup(dedicated.stop)
            dedicated.started -= 1
            dedicated.debounce = 0
        return proxy, dialogue, dedicated

    async def test_identity_and_sticky_rollback(self):
        cfg = separate(self.cfg)
        for change in (dict(brain_bot_id="12345", brain_bot="12345:dummy"),
                       dict(brain_bot_id="55555"), dict(private_default=True),
                       dict(telegram_mode="typo")):
            with self.assertRaises(ValueError):
                await self.start(dict(cfg, **change))
        for bot in (self.old, self.new):
            bot.bot += 1
            with self.assertRaises(ValueError):
                await self.start(cfg)
            bot.bot -= 1
        legacy, _, only = await self.start(self.cfg)
        self.assertIsNone(only)
        self.assertFalse(legacy.hold)
        legacy.db.close()
        first, _, _ = await self.start(cfg)
        first.db.close()
        for mode, enabled in ((cfg, False), (dict(self.cfg, telegram_mode="hold"), True)):
            locked, desk, only = await self.start(mode, enabled)
            self.assertIsNone(only)
            self.assertFalse(await locked.route(update(5, "private")))
            self.assertFalse(await locked.route(update(6, "/hermes")))
            self.assertIsNone(locked.brain)
            if desk:
                self.assertEqual((await desk.inspect("dashboard", None))["binding"], "dashboard:fixture.invalid")
                with self.assertRaises(ValueError):
                    await desk.inspect("telegram", None)
            locked.db.close()
        restored, _, _ = await self.start(cfg)
        self.assertNotEqual(restored.dedicated, first.dedicated)
        self.assertIsNone(restored.ordinary_after)
        self.assertFalse(self.old.sent or self.new.sent)
        self.assertTrue(self.old.actions.empty() and self.new.actions.empty())

    async def test_owner_challenge_and_quarantine(self):
        proxy, _, _ = await self.start(separate(self.cfg))
        queued = update(3, "/hermes")
        queued["message"]["date"] = proxy.started
        self.assertFalse(await proxy.route(queued))
        self.assertFalse(self.old.sent)
        self.assertFalse(await proxy.route(update(5, "pending private text")))
        self.assertFalse(await proxy.route(resume(6, 4)))
        self.assertFalse(await proxy.route(update(7, "/hermes")))
        forged = resume(802, proxy.challenge)
        forged["message"]["text"] = "/hermes"
        forged["message"]["reply_to_message"]["from"]["id"] += 1
        self.assertFalse(await proxy.route(forged))
        self.assertIsNone(proxy.ordinary_after)
        self.assertFalse(await proxy.route(update(803, "suffix")))
        for i, attrs in enumerate(({"reply_to_message": receipt(4, "old")},
                                   {"quote": {"text": "old"}}, {"external_reply": {}},
                                   {"forward_origin": {}}, {"forward_from_chat": {}},
                                   {"text": "/brain split"}, {"text": "x" * 4096},
                                   {"text": "/hermes old /send"}, {"edit_date": 1})):
            mid = 1000 + i * 10
            self.assertFalse(await proxy.route(update(mid, "/hermes")))
            confirm = resume(mid + 1, proxy.challenge)
            confirm["message"]["text"] = "/hermes"
            self.assertFalse(await proxy.route(confirm))
            self.assertIsNotNone(proxy.ordinary_after)
            with self.assertRaises(ValueError):
                await proxy.ordinary("sendMessage", dict(chat_id=OWNER, reply_to_message_id=4), [])
            good = update(mid + 2, "ordinary")
            self.assertTrue(await proxy.route(good))
            self.assertFalse(await proxy.route(good))
            bad = update(mid + 3, "private")
            bad["message"].update(attrs)
            if "edit_date" in attrs:
                bad["edited_message"] = bad.pop("message")
            self.assertFalse(await proxy.route(bad))
            self.assertFalse(await proxy.route(update(mid + 4, "tail")))
            self.assertFalse(await proxy.route(confirm))
            self.assertFalse(await proxy.route(update(mid + 5, "tail")))
        self.assertFalse(self.new.sent)
        self.assertNotIn("pending private", str(self.old.sent))
        self.assertNotIn("suffix", "".join(proxy.db.iterdump()))

    async def test_paste_receipts_polling_stop_and_restart(self):
        calls, elapsed, prompts = [], [], []
        turn_id = str(uuid4())
        running = asyncio.Event()

        async def site(path, body):
            calls.append(body)
            if "confirm" in body:
                return dict(approved=True)
            if "action" not in body:
                prompts.append((await dialogue.inspect("telegram", body["turn"]))["question"])
                return dict(turnId=turn_id, pollAfterMs=2000)
            if body["action"] == "cancel":
                return dict(status="cancelled")
            if len(prompts) > 1:
                running.set()
                await asyncio.Future()
            if sum(elapsed) < 130:
                return dict(status="running")
            return dict(status="completed", answer="Done", continuation=str(uuid4()))

        async def advance_time(seconds):
            elapsed.append(seconds)

        cfg = separate(self.cfg)
        proxy, dialogue, private = await self.start(cfg, site=site)
        dialogue.poll_wait = advance_time
        chunks = [update(i, str(i) * 4096) for i in (2, 1, 4, 3)]
        chunks[2]["message"]["entities"] = [dict(type="text_link", offset=0, length=4,
                                               url="https://example.invalid")]
        for chunk in chunks:
            await private.route(chunk)
        await private.task
        self.assertEqual(len(prompts), 1)
        self.assertEqual(prompts, ["\n".join(str(i) * 4096 for i in range(1, 5))])
        self.assertEqual(sum(elapsed), 130)
        self.assertEqual([x["text"] for x in self.new.sent], ["Done"])
        self.assertEqual(private.db.execute("SELECT count(*) FROM receipts").fetchone(), (4,))
        for mid in range(5, 8):
            await private.route(update(mid, "🌧" * 4096))
        await private.task
        notice = self.new.sent[-1]
        self.assertEqual(notice["text"], TOO_LONG)
        self.assertTrue(notice["protect_content"])
        self.assertEqual(notice["link_preview_options"], {"is_disabled": True})
        await private.route(update(8, "Discard"))
        await private.route(update(9, "/stop"))
        self.assertIsNone(private.task)
        await private.route(update(10, "Running"))
        await asyncio.wait_for(running.wait(), 2)
        await private.route(update(11, "/stop"))
        self.assertEqual(calls[-1]["action"], "cancel")
        self.assertEqual(calls[-1]["turnId"], turn_id)
        self.assertEqual(len(prompts), 2)
        self.assertNotIn("Running", "".join(private.db.iterdump()))
        private.db.close()
        proxy.db.close()
        _, _, again = await self.start(cfg, site=site)
        for chunk in chunks:
            await again.route(chunk)
        self.assertIsNone(again.task)

    async def test_poll_failure_cancels_the_admitted_turn_and_keeps_the_original_notice(self):
        calls = []
        turn_id = str(uuid4())

        async def site(path, body):
            calls.append(body)
            if "action" not in body:
                return dict(turnId=turn_id, pollAfterMs=2000)
            if body["action"] == "cancel":
                raise ValueError()
            if failure == "timeout":
                raise TimeoutError()
            return dict(error=failure)

        _, dialogue, private = await self.start(separate(self.cfg), site=site)
        dialogue.poll_wait = advance
        for mid, failure in enumerate(("access", "timeout"), start=1):
            with self.subTest(failure=failure):
                calls.clear()
                await private.route(update(mid, "Synthetic question"))
                await private.task
                target = dict(turn=calls[0]["turn"], turnId=turn_id)
                self.assertEqual(calls[1:], [dict(target, action="poll"), dict(target, action="cancel")])
                self.assertEqual(self.new.sent[-1]["text"], private_notice(failure))

    async def test_independent_poll_interruption_and_replay(self):
        calls, started = [], asyncio.Event()

        async def site(path, body):
            calls.append(body)
            if body.get("action") == "cancel":
                return dict(status="cancelled")
            started.set()
            await asyncio.Future()

        cfg = separate(self.cfg)
        proxy, dialogue, private = await self.start(cfg, site=site)
        with self.assertRaises(ValueError):
            await dialogue.inspect("telegram", None)
        for i, change in enumerate(({"from": dict(id=1, is_bot=False)}, {"sender_chat": {}},
                                    {"chat": dict(id=int(OWNER), type="group")}, {"date": 0},
                                    {"message_thread_id": 3}, {"via_bot": {}}, {"forward_origin": {}},
                                    {"quote": {}}, {"business_connection_id": "business"},
                                    {"text": "/hermes private /send"}, {"text": "/brain read 1 a /end"}), 1):
            raw = update(i, "question")
            raw["message"].update(change)
            await private.route(raw)
            self.assertIsNone(private.task)
        accepted = update(100, "سؤال")
        self.new.updates.put_nowait([accepted, accepted])
        async with asyncio.timeout(5):
            async with aclosing(private.serve(None)) as service:
                await anext(service)
                await started.wait()
                self.assertIsNone(proxy.task)
                self.assertEqual(await self.new.polling.get(), 0)
                self.assertEqual(await self.new.polling.get(), 201)
                self.assertEqual(len(calls), 1)
                task = private.task
                await private.route(update(101, "/stop"))
                self.assertTrue(task.cancelled())
                self.assertEqual(calls, [calls[0], dict(turn=calls[0]["turn"], action="cancel")])
        proxy.db.close()
        _, _, again = await self.start(cfg, site=site)
        await again.route(accepted)
        self.assertIsNone(again.task)
        self.assertFalse(self.old.sent or self.new.sent)
        self.assertTrue(self.old.actions.empty() and self.new.actions.empty())

    async def test_only_current_step_can_signal_and_shutdown_cancels_in_flight(self):
        entered, release, cancelled = asyncio.Event(), asyncio.Event(), asyncio.Event()
        turns = asyncio.Queue()

        async def site(path, body):
            if body.get("action") == "cancel":
                return dict(status="cancelled")
            turns.put_nowait(body["turn"])
            await asyncio.Future()

        async def infer(body):
            entered.set()
            await release.wait()
            return [message("Synthetic answer")]

        async def blocked():
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg = dict(separate(self.cfg), brain_socket=folder + "/reader.sock")
            _, dialogue, private = await self.start(cfg, site=site)
            dialogue.infer = infer
            async with aclosing(dialogue.serve(None)) as listener:
                await anext(listener)
                async with ClientSession(connector=UnixConnector(path=cfg["brain_socket"])) as http:
                    async def post(data):
                        async with http.post("http://localhost/conversation", json=data) as reply:
                            return reply.status, await reply.json()

                    await private.route(update(80, "سؤال"))
                    first = await asyncio.wait_for(turns.get(), 2)
                    who = dict(environment="telegram", turn=first, instance=dialogue.instance)
                    self.assertNotIn("typing", (await post(who))[1])
                    self.assertTrue((await post(dict(who, supportsTyping=True)))[1]["typing"])
                    frame = dict(guide="Synthetic", messages=[], steps=[],
                                 tools=[dict(name=n) for n in OPERATIONS])
                    step = str(uuid4())
                    work = asyncio.create_task(post(dict(who, step=step, input=frame)))
                    await asyncio.wait_for(entered.wait(), 2)

                    def signal(**fields):
                        data = dict(who, step=step, sequence=1, expires=int(time.time() * 1000) + 400)
                        return dict(data, **fields)

                    for change in (dict(step=str(uuid4())), dict(turn=str(uuid4())),
                                   dict(instance=str(uuid4())), dict(expires=0), dict(sequence=2)):
                        self.assertEqual((await post(signal(**change)))[0], 403)
                    self.assertTrue(self.new.actions.empty())
                    self.assertEqual(await post(signal()), (200, True))
                    self.assertEqual((await post(signal()))[0], 403)
                    self.assertEqual(self.new.actions.get_nowait(), dict(action="typing", chat_id=OWNER))
                    release.set()
                    self.assertEqual((await work)[0], 200)
                    self.assertEqual((await post(signal(sequence=2)))[0], 403)

                    await private.route(update(81, "Next question"))
                    turn = await asyncio.wait_for(turns.get(), 2)
                    entered.clear()
                    release.clear()
                    second = str(uuid4())
                    work = asyncio.create_task(post(dict(who, turn=turn, step=second, input=frame)))
                    await asyncio.wait_for(entered.wait(), 2)
                    self.assertEqual((await post(signal(sequence=2)))[0], 403)
                    self.assertTrue(self.new.actions.empty())
                    self.new.typing = blocked
                    sending = asyncio.create_task(post(signal(turn=turn, step=second)))
                    await asyncio.wait_for(self.new.actions.get(), 2)
                    await private.stop()
                    await asyncio.wait_for(cancelled.wait(), 2)
                    release.set()
                    await asyncio.gather(work, sending, return_exceptions=True)
                    self.assertFalse(self.new.sent or self.old.sent)
                    self.assertTrue(self.old.actions.empty() and self.new.actions.empty())


    async def test_unconfirmed_switch_never_retries_or_falls_back(self):
        requests = []

        async def site(path, body):
            requests.append(body)
            if "confirm" in body:
                return dict(approved=True)
            return dict(mode="incognito", continuation=str(uuid4()), boundary=str(uuid4()))

        proxy, dialogue, private = await self.start(separate(self.cfg), site=site)
        for i, field in enumerate(("quote", "forward_origin", "reply_to_message", "edit_date", "via_bot"), 1):
            raw = update(i, "/incognito")
            raw["message"][field] = {}
            await private.route(raw)
        for mid, text in enumerate(("/incognito سؤال", " /new", "\u200f/incognito", "/new@bot", "/hermes x /send"), 10):
            await private.route(update(mid, text))
        quoted = update(20, "/new")
        quoted["message"]["entities"] = [dict(type="blockquote", offset=0, length=4)]
        await private.route(quoted)
        self.assertFalse(requests or self.new.sent)
        for i, fault in enumerate(("missing", "old", "preview", "quote", "lost", "different"), 1):
            async def api(method, data):
                sent = await self.new(method, data)
                if fault == "missing":
                    return None
                if fault == "lost":
                    raise TimeoutError()
                if fault == "old":
                    sent["message_id"] = i * 100
                elif fault == "preview":
                    sent["link_preview_options"] = {"is_disabled": False}
                elif fault == "quote":
                    sent["quote"] = {}
                else:
                    sent["text"] += " "
                return sent

            private.send.api = api
            command = update(i * 100, "/incognito")
            before = len(self.new.sent)
            await private.route(command)
            await private.task
            await private.route(command)
            self.assertEqual(len(self.new.sent), before + 1)
            self.assertIsNone(dialogue.continuation)
            private.send.api = self.new
            await private.route(update(i * 100 + 1, "Sensitive follow-up"))
            await private.task
            self.assertIn("/incognito", self.new.sent[-1]["text"])
            self.assertEqual(len(requests), 2 * i)
        self.assertFalse(self.old.sent)
        self.assertIsNone(proxy.task)
        self.assertNotIn("Sensitive", "".join(private.db.iterdump()))
        self.assertNotIn("Sensitive", str(requests))
        private.db.close()
        proxy.db.close()
        _, restarted, again = await self.start(separate(self.cfg), site=site)
        await again.route(command)
        await again.route(update(599, "/new"))
        self.assertIsNone(again.task)
        self.assertIsNone(restarted.mode)
        self.assertIsNone(restarted.continuation)

    async def test_interrupted_send_is_not_replayed_after_restart(self):
        sending = asyncio.Event()
        attempts = []

        async def site(path, body):
            if "confirm" in body:
                return dict(approved=True)
            return dict(answer="a" * 8000, continuation=str(uuid4()))

        async def interrupt(method, data):
            attempts.append(method)
            sending.set()
            await asyncio.Future()

        cfg = separate(self.cfg)
        proxy, dialogue, private = await self.start(cfg, site=site)
        private.send.api = interrupt
        first = update(22, "question")
        await private.route(first)
        async with asyncio.timeout(5):
            await sending.wait()
        await private.stop()
        self.assertIsNone(dialogue.continuation)
        private.db.close()
        proxy.db.close()
        _, restarted, again = await self.start(cfg, site=site)
        await again.route(first)
        self.assertIsNone(again.task)
        self.assertIsNone(restarted.continuation)
        self.assertEqual(attempts, ["sendMessage"])
        self.assertFalse(self.old.sent or self.new.sent)


class Provider(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        async def respond(request):
            return web.Response(status=self.status, body=self.body)

        async def headers(request, response):
            if self.media is None:
                del response.headers["Content-Type"]
            else:
                response.headers["Content-Type"] = self.media

        app = web.Application()
        app.router.add_post("/responses", respond)
        app.on_response_prepare.append(headers)
        self.server = await self.enterAsyncContext(TestServer(app))
        self.http = await self.enterAsyncContext(client())

    async def read(self, body, media="application/octet-stream", status=200):
        self.body, self.media, self.status = body, media, status
        async with self.http.post(self.server.make_url("/responses")) as response:
            return await completed(response)

    def stream(self, **changes):
        message = dict(type="message", role="assistant", status="completed",
                       content=[dict(type="output_text", text="OK")])
        response = dict(status="completed", model="gpt-6.3-astra", output=[message],
                        service_tier="default", store=False, reasoning={"effort": "high"})
        response.update(changes)
        data = json.dumps(dict(type="response.completed", response=response)).encode()
        return b"event: response.completed\ndata: " + data + b"\n\n"

    async def test_verified_stream(self):
        for media in ("text/event-stream; charset=utf-8", "application/octet-stream", None):
            with self.subTest(media=media):
                result = await self.read(b'data: {"type":"response.created"}\n\n' + self.stream(), media)
                self.assertEqual(result["output"][0]["content"][0]["text"], "OK")
        call = dict(type="function_call", name="invited_scope", call_id="call_1", arguments="{}")
        result = await self.read(self.stream(output=[call]).replace(b"\n", b"\r\n"))
        self.assertEqual(result["output"], [call])

    async def test_data_before_event(self):
        name, data = self.stream().splitlines()[:2]
        frame = data + b"\n" + name + b"\n\n"
        self.assertEqual(await self.read(frame), await self.read(self.stream()))
        for invalid in (frame[:-1], data + b"\nevent: response.failed\n\n",
                        data + b"\n" + name + b"\n" + name + b"\n\n",
                        name + b"\n\n" + data + b"\n\n"):
            with self.assertRaises(ValueError):
                await self.read(invalid)

    async def test_invalid_response(self):
        for change in [dict(service_tier="priority"), dict(store=True), dict(status="incomplete"),
                       dict(output=[dict(type="web_search_call")]), dict(model="other"),
                       dict(output=[dict(type="message", status="incomplete")]),
                       dict(reasoning={"effort": "low"}), dict(error={"code": "failed"}), dict(output=[])]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                await self.read(self.stream(**change))

    async def test_transport(self):
        end = self.stream()
        for media in ("application/json", "text/html", "invalid"):
            with self.subTest(media=media), self.assertRaises(ValueError):
                await self.read(end, media)
        with self.assertRaises(ValueError):
            await self.read(end, status=403)
        for kind in ("error", "response.failed", "response.incomplete"):
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                await self.read(b"data: " + json.dumps(dict(type=kind)).encode() + b"\n\n" + end)
        for body in (b"", b'{"error":"failed"}', b"\x00\xff\n" + end, b"data: {\n\n" + end,
                     b'data: {"type":"response.created"}\n\n', end[:-1],
                     b"event: error\n" + end.split(b"\n", 1)[1],
                     b'data: {"error":"failed"}\n\n' + end):
            with self.subTest(prefix=body[:24]), self.assertRaises(ValueError):
                await self.read(body)

    async def test_limits(self):
        self.assertEqual(self.http.timeout.total, 120)
        end = self.stream()
        padding = b":" + b" " * (1024 * 1024 - len(end) - 3) + b"\n\n"
        await self.read(padding + end)
        with self.assertRaises(ValueError):
            await self.read(b":" + padding + end)

    async def test_only_one_action_after_commentary(self):
        frame = dict(messages=[], steps=[], tools=[dict(name=name) for name in OPERATIONS], guide="")

        async def decide(*items):
            async def model(body):
                return (await self.read(self.stream(output=list(items))))["output"]
            return await respond(model, frame)

        call = dict(type="function_call", name="browse_originals", call_id="a", arguments="{}")
        note = message("Progress", "commentary")
        answer = message("Ready")
        self.assertEqual((await decide(note, call))["name"], "browse_originals")
        self.assertEqual(await decide(note, answer), dict(answer="Ready"))
        for items in [(note,), (message("", "final_answer"),), (message("hidden", "analysis"),),
                      (call, call), (call, answer), (answer, answer), (answer, note),
                      (dict(note, role="user"), call), (dict(note, content=[]), call),
                      (note, dict(call, name="write")), (dict(note, status="incomplete"), call)]:
            with self.assertRaises(ValueError):
                await decide(*items)

    async def test_only_an_explicit_final_step_can_drop_the_read_tools(self):
        step = dict(name="browse_originals", call="a", input={}, result=dict(items=[], nextOffset=None))
        frame = dict(messages=[], steps=[step], tools=[], guide="", final=True)
        calls = []

        async def model(body):
            calls.append(body["tools"])
            return [message("Insufficient evidence")]

        self.assertEqual(await respond(model, frame), dict(answer="Insufficient evidence"))
        for change in (dict(final=False), dict(steps=[]), dict(tools=[dict(name="browse_originals")]),
                       dict(final=False, tools=[dict(name=n) for n in [*OPERATIONS, "write"]])):
            with self.assertRaises(ValueError):
                await respond(model, dict(frame, **change))
        self.assertEqual(calls, [[]])

        async def another_read(body):
            return [dict(type="function_call", name="browse_originals", call_id="b", arguments="{}")]

        with self.assertRaises(ValueError):
            await respond(another_read, frame)


def claim(text, *passages):
    return dict(text=text, sources=[dict(handle=p["handle"], anchor=anchor) for p, anchor in passages])


def grounded(*claims):
    return message(json.dumps(dict(claims=claims), ensure_ascii=False))


def comparison(body, reading="راجعت خمس يوميات بس."):
    results = [json.loads(item["output"]) for item in body["input"]
               if item.get("type") == "function_call_output"]
    index = len(results)
    if not body["tools"]:
        passages = [(p, "Rain مطر" if "Rain" in p["passage"] else "Drought جفاف")
                    for p in results[5:10]]
        return [grounded(claim(reading, *passages))]
    if index < 5:
        name, args = "browse_originals", dict(offset=results[-1]["nextOffset"] if index else 0)
    elif index < 10:
        name, args = "reread_original", dict(entryId=results[index - 5]["items"][1]["entryId"])
    else:
        name, args = "search_originals", dict(term="مطر" if index == 10 else "جفاف")
    return [dict(type="function_call", name=name, call_id=str(index), arguments=json.dumps(args))]


class Site(unittest.IsolatedAsyncioTestCase):
    async def site_fixture(self, folder):
        socket = folder + "/reader.sock"
        db = await asyncio.create_subprocess_exec(
            "node", "--import", "tsx", "scripts/test-telegram.mjs",
            env=dict(os.environ, TEST_DIALOGUE=socket), stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, limit=1024 * 1024)
        self.addAsyncCleanup(db.wait)
        self.addCleanup(db.stdin.close)

        async def receive():
            while line := await db.stdout.readline():
                if line.startswith(b"{"):
                    return json.loads(line)
            self.fail("Site fixture stopped")

        cfg = await receive()
        cfg.update(brain_socket=socket, host="fixture.invalid", local="12345:test", private_default=True)
        replies = {}
        reading = asyncio.Lock()

        async def site(path, body):
            key = str(uuid4())
            db.stdin.write(json.dumps(dict(path=path, body=body, id=key)).encode() + b"\n")
            while key not in replies:
                async with reading:
                    if key not in replies:
                        result = await receive()
                        replies[result["id"]] = result
            reply = replies.pop(key)
            if path == TELEGRAM and reply["status"] == 409:
                return dict(error=reply["data"]["error"])
            if reply["status"] not in (200, 202):
                raise ValueError()
            return reply["data"]

        async def owner(action, **fields):
            result = await site("archive/conversation", dict(action=action, **fields))
            if action != "ask":
                return result
            while True:
                reply = await site("archive/conversation", dict(action="poll", turnId=result["turnId"]))
                if reply["status"] != "running":
                    return reply
        return cfg, site, owner

    async def test_deep_sources_on_final_protected_part(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            samples = cfg.pop("samples")[:15]
            old, new = Telegram(12345), Telegram(56789)

            async def infer(body):
                opened = [json.loads(item["output"]) for item in body["input"]
                          if item.get("type") == "function_call_output"]
                index = len(opened)
                if index < len(samples):
                    return [dict(type="function_call", name="reread_original", call_id=str(index),
                                 arguments=json.dumps(dict(entryId=samples[index])))]
                passages = [(row, "Rain مطر" if "Rain" in row["passage"] else "Drought جفاف")
                            for row in opened]
                return [grounded(*(claim(reading, passages[i % 15], passages[(i + 1) % 15])
                                   for i in range(40)))]

            Proxy(Path(folder) / ".brain.sqlite", cfg, old, None).db.close()
            proxy, dialogue, private = await configure(Path(folder), separate(cfg), True, old, new, site, infer)
            self.addCleanup(proxy.db.close)
            self.addCleanup(private.db.close)
            self.addAsyncCleanup(private.stop)
            private.started -= 1
            private.debounce = 0
            dialogue.poll_wait = advance
            async with aclosing(dialogue.serve(None)) as listener:
                await anext(listener)
                await private.route(update(1, "Hello"))
                await private.task
                await owner("grant", environment="telegram", scope="with-diaries")
                for mid, (question, phrase) in enumerate((("Compare", "Maybe the seasons changed. "),
                                                          ("قارن", "يمكن الجو اتغير مع الوقت. ")), 2):
                    reading = (phrase * 9).strip()
                    start = len(new.sent)
                    await private.route(update(mid, question))
                    await private.task
                    batch = new.sent[start:]
                    text = "".join(item["text"] for item in batch)
                    self.assertGreater(len(text), 10000)
                    self.assertEqual(text.count(reading), 40)
                    for item in batch:
                        self.assertTrue(item["protect_content"])
                        self.assertTrue(item["link_preview_options"]["is_disabled"])
                        self.assertLessEqual(len(item["text"]), 4096)
                    self.assertTrue(all("reply_markup" not in item for item in batch[:-1]))
                    rows = batch[-1]["reply_markup"]["inline_keyboard"]
                    self.assertEqual(len(rows), 15)
                    self.assertEqual(len({button["url"] for button, in rows}), 15)
                    for (button,), entry in zip(rows, samples, strict=True):
                        self.assertIn(str(entry), button["text"])
                        self.assertIn(button["text"], text)

    async def test_dedicated_sources_open_only_while_authorized_and_never_replay(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            old, new = Telegram(12345), Telegram(56789)

            async def infer(body):
                opened = [json.loads(item["output"]) for item in body["input"]
                          if item.get("type") == "function_call_output"]
                if not opened:
                    return [dict(type="function_call", name="reread_original", call_id="one",
                                 arguments=json.dumps(dict(entryId=cfg["entry"])))]
                garden = opened[0], "Synthetic orchard"
                return [grounded(claim(reading, garden, garden),
                                 claim(limit, (opened[0], "Private marker")))]

            Proxy(Path(folder) / ".brain.sqlite", cfg, old, None).db.close()
            proxy, dialogue, private = await configure(Path(folder), separate(cfg), True, old, new, site, infer)
            self.addCleanup(proxy.db.close)
            self.addCleanup(private.db.close)
            self.addAsyncCleanup(private.stop)
            private.started -= 1
            private.debounce = 0
            dialogue.poll_wait = advance
            async with aclosing(dialogue.serve(None)) as listener:
                await anext(listener)

                async def submit(mid, question="What changed?"):
                    await private.route(update(mid, question))
                    await private.task

                await submit(1)
                await owner("grant", environment="telegram", scope="with-diaries")
                reading = "Possibly a change of season."
                limit = "The label alone cannot tell us when."
                await submit(2)
                sent = new.sent[-1]
                self.assertTrue(sent["text"].startswith(reading + " [1]\n\n" + limit + " [2]"))
                self.assertIn("[1] [0, 17) [2] [19, 33)", sent["text"])
                self.assertTrue(sent["protect_content"])
                self.assertTrue(sent["link_preview_options"]["is_disabled"])
                self.assertNotIn(cfg["tag"], str(sent))
                ((button,),) = sent["reply_markup"]["inline_keyboard"]
                self.assertEqual(button["text"], f"Diary {cfg['entry']} · 2 passages")
                self.assertIn(button["text"], sent["text"])
                prefix = "https://fixture.invalid/admin?read=source&locale=en#source="
                self.assertTrue(button["url"].startswith(prefix))
                key = button["url"].removeprefix(prefix)
                source = await owner("source", key=key)
                self.assertIn(cfg["tag"], source["body"])
                self.assertEqual(source["ranges"], [dict(start=0, end=17), dict(start=19, end=33)])
                reading, limit = "يمكن الموسم اتغير.", "العلامة لوحدها مش بتقول إمتى."
                await submit(3, "وإيه الاحتمال التاني؟")
                arabic = new.sent[-1]
                self.assertTrue(arabic["protect_content"] and arabic["link_preview_options"]["is_disabled"])
                self.assertTrue(arabic["text"].startswith(reading + " [١]\n\n" + limit + " [٢]"))
                self.assertIn("[١] [0, 17)", arabic["text"])
                self.assertIn("[٢] [19, 33)", arabic["text"])
                ((link,),) = arabic["reply_markup"]["inline_keyboard"]
                root = "https://fixture.invalid/admin?read=source&locale=ar#source="
                self.assertTrue(link["url"].startswith(root))
                reopened = await owner("source", key=link["url"].removeprefix(root))
                self.assertEqual(reopened["ranges"], source["ranges"])

                async def interrupt(method, data):
                    result = await new(method, data)
                    if method == "sendMessage":
                        if mode == "wrong receipt":
                            result.pop("reply_markup")
                        else:
                            await owner("disconnect", environment="telegram")
                    return result

                private.send.api = interrupt
                reading, limit = "Maybe the season changed.", "The timing is unclear."
                for mid, mode in [(4, "wrong receipt"), (5, "withdraw")]:
                    before = len(new.sent)
                    if mode == "withdraw":
                        reading = "Weather matters. " * 600
                    await submit(mid)
                    self.assertIsNone(dialogue.continuation)
                    await submit(mid)
                    self.assertEqual(len(new.sent), before + 1)
                    self.assertTrue(new.sent[-1]["text"].startswith(reading[:100]))
                self.assertNotIn("reply_markup", new.sent[-1])
                with self.assertRaises(ValueError):
                    await owner("source", key=key)

    async def test_dedicated_temporary_boundaries(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            old, new, frames = Telegram(12345), Telegram(56789), []
            sending, release = asyncio.Event(), asyncio.Event()
            held, cancelled = asyncio.Event(), asyncio.Event()

            async def infer(body):
                self.assertFalse(body["store"])
                self.assertEqual({t["name"] for t in body["tools"]}, OPERATIONS)
                history = [m["content"] for m in body["input"] if "role" in m]
                if history[-1] == "Hold":
                    held.set()
                    try:
                        await asyncio.Future()
                    finally:
                        cancelled.set()
                if history[-1] == "Orchard":
                    if body["input"][-1].get("type") != "function_call_output":
                        return [dict(type="function_call", name="reread_original", call_id="one",
                                     arguments=json.dumps(dict(entryId=cfg["entry"])))]
                    row = json.loads(body["input"][-1]["output"])
                    return [grounded(claim("A possible garden.", (row, "Synthetic orchard")))]
                frames.append(history)
                return [message("احتمال تاني.")]

            async def send(method, data):
                if method != "sendMessage":
                    return await new(method, data)
                result = await new("sendMessage", data)
                result["message_id"] = max(result["message_id"], latest + 1)
                result["from"].update(first_name="Synthetic", username="fixture_bot")
                result.pop("link_preview_options")
                if "Incognito is on" in data["text"]:
                    result["entities"] = [dict(type="bot_command", offset=o, length=4) for o in (65, 152)]
                    sending.set()
                    await release.wait()
                return result

            api = await loopback(self, send)
            Proxy(Path(folder) / ".brain.sqlite", cfg, old, None).db.close()
            proxy, dialogue, private = await configure(Path(folder), separate(cfg), True, old, api, site, infer)
            self.addCleanup(proxy.db.close)
            self.addCleanup(private.db.close)
            self.addAsyncCleanup(private.stop)
            private.started -= 1
            private.debounce = 0
            dialogue.poll_wait = advance

            async def submit(mid, text):
                nonlocal latest
                latest = mid
                await private.route(update(mid, text))
                await private.task
                return new.sent[-1]

            latest = 0
            async with aclosing(dialogue.serve(None)) as listener:
                await anext(listener)
                await submit(1, "Hello")
                await owner("grant", environment="telegram", scope="with-diaries")
                await owner("grant", environment="dashboard", scope="writing")
                desk = await owner("ask", question="Separate desk")
                sent = await submit(2, "Orchard")
                link = sent["reply_markup"]["inline_keyboard"][0][0]["url"]
                key = link.split("#source=")[1]
                await owner("source", key=key)
                await submit(3, "Before")
                frames.clear()
                await private.route(update(4, "/incognito"))
                await asyncio.wait_for(sending.wait(), 5)
                self.assertIsNone(dialogue.continuation)
                await private.route(update(5, "Queued"))
                await private.route(update(6, "/new"))
                self.assertIn("وضع التخفّي شغّال", new.sent[-1]["text"])
                self.assertTrue(new.sent[-1]["protect_content"])
                self.assertTrue(new.sent[-1]["link_preview_options"]["is_disabled"])
                release.set()
                await private.task
                self.assertEqual(dialogue.mode, "/incognito")
                with self.assertRaises(ValueError):
                    await owner("source", key=key)
                await private.route(update(7, "Delayed"))
                await private.route(update(8, "/new"))
                self.assertFalse(frames)
                await submit(805, "إيه اللي اتغيّر؟")
                await submit(806, "And why?")
                self.assertEqual(frames, [["إيه اللي اتغيّر؟"], ["إيه اللي اتغيّر؟", "احتمال تاني.", "And why?"]])
                self.assertNotIn("reply_markup", await submit(807, "Orchard"))
                await private.route(update(808, "Hold"))
                await asyncio.wait_for(held.wait(), 5)
                await asyncio.wait_for(new.actions.get(), 5)
                notice = await submit(809, "/new")
                await asyncio.wait_for(cancelled.wait(), 5)
                self.assertIsNone(dialogue.typing)
                self.assertIn("Incognito is off", notice["text"])
                self.assertIn("محادثة مؤقتة جديدة", notice["text"])
                self.assertEqual(dialogue.mode, "/new")
                await submit(814, "Fresh")
                self.assertEqual(frames[-1], ["Fresh"])
                self.assertIn("reply_markup", await submit(816, "Orchard"))
                await owner("ask", question="Still here?", continuation=desk["continuation"])
                self.assertEqual(frames[-1], ["Separate desk", "احتمال تاني.", "Still here?"])
                self.assertNotIn("Fresh", "".join(private.db.iterdump()))
                self.assertFalse(old.sent)
                await owner("disconnect", environment="telegram")
                self.assertNotIn("Incognito is on", (await submit(820, "/incognito"))["text"])
                self.assertIsNone(dialogue.continuation)
                await submit(822, "Withheld")
                self.assertNotIn("Withheld", str(frames))
                await owner("disconnect", environment="dashboard")

    async def test_dedicated_typing_while_inference_is_held(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            old, new = Telegram(12345), Telegram(56789)
            entered, release, stopped = asyncio.Event(), asyncio.Event(), asyncio.Event()

            async def infer(body):
                entered.set()
                try:
                    await release.wait()
                    if mode == "replace" and len(body["input"]) == 1:
                        release.clear()
                        return [dict(type="function_call", name="browse_originals",
                                     call_id="browse", arguments="{}")]
                    return [message("س" * 5000)]
                finally:
                    stopped.set()

            Proxy(Path(folder) / ".brain.sqlite", cfg, old, None).db.close()
            proxy, dialogue, private = await configure(
                Path(folder), separate(cfg), True, old, await loopback(self, new), site, infer)
            self.addCleanup(proxy.db.close)
            self.addCleanup(private.db.close)
            self.addAsyncCleanup(private.stop)
            private.started -= 1
            private.debounce = 0
            dialogue.poll_wait = advance
            async with aclosing(dialogue.serve(None)) as listener:
                await anext(listener)
                await private.route(update(1, "Before permission"))
                await private.task
                self.assertFalse(entered.is_set())
                self.assertTrue(new.actions.empty())
                for mid, mode in enumerate(("disconnect", "permit", "blocked", "failed", "replace"), 2):
                    entered.clear()
                    release.clear()
                    stopped.clear()
                    cancelled = asyncio.Event()

                    async def blocked():
                        try:
                            await asyncio.Future()
                        finally:
                            cancelled.set()

                    async def failed():
                        raise TimeoutError()

                    new.typing = {"blocked": blocked, "failed": failed, "replace": blocked}.get(mode)
                    await owner("grant", environment="telegram", scope="writing")
                    before = len(new.sent)
                    raw = update(mid, "سؤال تجريبي" if mid % 2 else "Synthetic question")
                    await private.route(raw)
                    await asyncio.wait_for(entered.wait(), 5)
                    await private.route(raw)
                    for _ in range(3 if mode in ("disconnect", "permit") else 1):
                        self.assertEqual(await asyncio.wait_for(new.actions.get(), 5),
                                         dict(action="typing", chat_id=OWNER))
                    self.assertEqual(len(new.sent), before)
                    if mode == "disconnect":
                        await owner("disconnect", environment="telegram")
                        await asyncio.wait_for(stopped.wait(), 5)
                    elif mode == "permit":
                        await site("withdraw-permit", {})
                        with self.assertRaises(TimeoutError):
                            await asyncio.wait_for(new.actions.get(), 5)
                        self.assertFalse(stopped.is_set())
                    elif mode == "replace":
                        new.typing = None
                        release.set()
                        try:
                            await asyncio.wait_for(cancelled.wait(), 2)
                            self.assertEqual(await asyncio.wait_for(new.actions.get(), 5),
                                             dict(action="typing", chat_id=OWNER))
                            self.assertEqual(len(new.sent), before)
                            stopped.clear()
                        finally:
                            await private.route(update(50, "/stop"))
                            release.set()
                        self.assertIsNone(dialogue.typing)
                        await asyncio.wait_for(stopped.wait(), 5)
                        self.assertIsNone(private.task)
                        self.assertEqual(len(new.sent), before)
                        break
                    release.set()
                    await asyncio.wait_for(private.task, 5)
                    if mode == "blocked":
                        await asyncio.wait_for(cancelled.wait(), 2)
                    sent = [m["text"] for m in new.sent[before:]]
                    if mode in ("failed", "blocked"):
                        self.assertEqual(sent, ["س" * 4096, "س" * 904])
                    else:
                        self.assertEqual(len(sent), 1)
                        self.assertNotIn("سس", sent[0])
                    self.assertTrue(new.actions.empty())
                    await private.route(update(50 + mid, "/stop"))
                self.assertTrue(old.actions.empty() and new.actions.empty())
                self.assertFalse(old.sent)

    async def test_private_conversation(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            sent, requests, notices = [], [], []

            async def infer(body):
                history = body["input"]
                requests.append(history)
                self.assertFalse(body["store"])
                if history[-1].get("content") == "Find the orchard":
                    return [message("Progress", "commentary"),
                            dict(type="function_call", name="search_originals", call_id="a",
                                 arguments=json.dumps(dict(term=cfg["tag"])))]
                if history[-1].get("call_id") == "a":
                    entry = json.loads(history[-1]["output"])["matches"][0]["entryId"]
                    return [dict(type="function_call", name="reread_original", call_id="b",
                                 arguments=json.dumps(dict(entryId=entry)))]
                if history[-1].get("call_id") == "b":
                    opened = json.loads(history[-1]["output"])
                    self.assertIn(cfg["tag"], opened["passage"])
                    return [grounded(claim("Synthetic answer", (opened, "Synthetic orchard")))]
                return [dict(type="message", content=[dict(type="output_text", text="Synthetic answer")])]

            async def deliver(text):
                sent.append(text)

            async def api(method, data):
                self.assertEqual(method, "sendMessage")
                notices.append(data["text"])
                return receipt(800 + len(notices), data["text"])

            dialogue = Dialogue(cfg, site, infer, poll_wait=advance)
            listener = dialogue.serve(None)
            await anext(listener)
            async def cleanup():
                await listener.aclose()
            self.addAsyncCleanup(cleanup)
            brain = Brain(OWNER, None, deliver, dialogue)
            path = folder + "/state.sqlite"
            legacy = Proxy(path, dict(cfg, private_default=False), api, None)
            self.assertIsNone(legacy.notice)
            legacy.db.close()
            proxy = Proxy(path, cfg, api, brain)

            async def private(mid, text):
                self.assertFalse(await proxy.route(update(mid, text)))
                await proxy.task

            await private(1, "No grant")
            self.assertFalse(requests)
            self.assertIn("Integrations", notices[-1])
            self.assertIn("الربط", notices[-1])
            status = await owner("grant", environment="telegram", scope="with-diaries")
            self.assertEqual(status[1]["granted"], "with-diaries")
            await private(2, "Find the orchard")
            delivered = ("Synthetic answer\n\nPassages checked\n"
                         f"Entry {cfg['entry']} · passage [0, 17) · recorded writing 1999-12-31 · context unknown")
            self.assertEqual(sent, [delivered])
            await private(3, "وإيه العكس؟")
            self.assertEqual([i["content"] for i in requests[-1]],
                             ["Find the orchard", delivered, "وإيه العكس؟"])
            await owner("grant", environment="dashboard", scope="writing")
            reply = await owner("ask", question="Separate desk")
            self.assertEqual(reply["answer"], "Synthetic answer")
            self.assertEqual(len(requests[-1]), 1)
            ordinary = update(4, "/hermes explicit /send")
            self.assertTrue(await proxy.route(ordinary))
            self.assertEqual(ordinary["message"]["text"], "explicit")
            self.assertFalse(await proxy.route(update(5, "x" * 3800)))
            await proxy.stop()
            self.assertEqual(proxy.notice, 0)
            proxy.db.close()
            proxy = Proxy(path, cfg, api, brain)
            await private(6, "/hermes fragment /send")
            await private(7, "fragment")
            self.assertGreater(proxy.notice, 0)
            forged = resume(899, proxy.notice)
            forged["message"]["reply_to_message"]["from"]["id"] += 1
            self.assertFalse(await proxy.route(forged))
            await proxy.task
            self.assertGreater(proxy.notice, 0)
            self.assertEqual(len(sent), 2)
            self.assertFalse(await proxy.route(resume(900, proxy.notice)))
            await proxy.task
            await private(901, "Another question")
            self.assertEqual(len(sent), 3)
            proxy.db.close()
            proxy = Proxy(path, dict(cfg, private_default=False), api, None)
            await private(902, "must stay private")
            await private(903, "/hermes quarantined /send")
            self.assertNotIn("must stay private", "".join(proxy.db.iterdump()))
            with self.assertRaises(sqlite3.IntegrityError), proxy.db:
                proxy.db.execute("UPDATE routing SET notice=NULL")
            proxy.db.close()
            proxy = Proxy(path, cfg, api, brain)
            await private(904, "After restart")
            self.assertEqual(len(sent), 4)
            frames = []

            async def broad(body):
                frames.append(body)
                return comparison(body)

            dialogue.infer = broad
            await private(905, "قارن المطر والجفاف في البستان على مر السنين")
            self.assertEqual(len(frames), 16)
            self.assertTrue(all(len(frame["tools"]) == 3 for frame in frames[:-1]))
            self.assertEqual(frames[-1]["tools"], [])
            self.assertIn("gaps in coverage", frames[-1]["instructions"])
            results = [json.loads(item["output"]) for item in frames[-1]["input"]
                       if item.get("type") == "function_call_output"]
            self.assertEqual([len(page["items"]) for page in results[:5]], [25, 25, 25, 25, 6])
            self.assertTrue(all(r["writtenAt"] and cfg["tag"] in r["passage"] for r in results[5:10]))
            self.assertEqual(len(results[10]["matches"]), 50)
            self.assertEqual(len(sent), 5)
            self.assertTrue(sent[4].startswith("راجعت خمس يوميات بس.\n\nالمقاطع اللي راجعتها\n"))
            self.assertEqual(sent[4].count("تدوينة "), 5)
            for passage in results[5:10]:
                self.assertIn(f"تدوينة {passage['entryId']} ·", sent[4])
                self.assertIn("الكتابة المسجلة " + passage["writtenAt"], sent[4])
                self.assertNotIn(passage["handle"], sent[4])
            self.assertNotIn(cfg["tag"], sent[4])
            self.assertNotIn("Progress", str(frames))

            async def echo(body):
                last = body["input"][-1]
                if last.get("type") == "function_call_output":
                    return [message(last["output"])]
                return [dict(type="function_call", name="browse_originals", call_id="echo", arguments="{}")]

            dialogue.infer = echo
            await private(906, "هات المصدر")
            self.assertEqual(len(sent), 5)
            self.assertIsNone(dialogue.continuation)
            self.assertNotIn(cfg["tag"], str(notices))

            async def unfinished(body):
                return [message("Progress", "commentary")]

            dialogue.infer = unfinished
            await private(907, "Compare periods")
            self.assertIn("new message", notices[-1])
            self.assertIn("رسالة جديدة", notices[-1])
            self.assertNotIn("Integrations", notices[-1])
            self.assertNotIn("Progress", str(notices))
            self.assertIsNone(dialogue.continuation)

            async def oversized(body):
                return [message("🌧" * 16385)]

            dialogue.infer = oversized
            await private(908, "الأمطار")
            self.assertIn("short summary", notices[-1])
            self.assertIn("ملخّص", notices[-1])
            self.assertNotIn("🌧", str(notices))
            self.assertEqual(len(sent), 5)
            dialogue.infer = infer
            await private(909, "أهلا")
            self.assertEqual(len(requests[-1]), 1)
            self.assertEqual(len(sent), 6)
            await owner("disconnect", environment="telegram")
            await private(910, "After revoke")
            self.assertIn("Integrations", notices[-1])
            self.assertEqual(len(sent), 6)
            self.assertNotIn(cfg["tag"], str(notices))
            await owner("disconnect", environment="dashboard")
            proxy.db.close()

    async def test_shared_then_dedicated_delivery(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
            cfg, site, owner = await self.site_fixture(folder)
            old, new = Telegram(12345), Telegram(56789)
            histories = []

            async def infer(body):
                self.assertIn("Africa/Cairo", body["instructions"])
                self.assertNotIn("Africa/Cairo", str(body["input"]))
                histories.append(body["input"])
                if answer == "sources":
                    output = comparison(body, reading)
                    if not body["tools"]:
                        self.assertGreater(len(output[0]["content"][0]["text"]), 4000)
                    return output
                return [message(answer)]

            for config, api in ((cfg, old), (separate(cfg), new)):
                old_count = len(old.sent)
                proxy, dialogue, dedicated = await configure(
                    Path(folder), config, True, old, await loopback(self, new), site, infer)
                route = dedicated or proxy
                route.started -= 1
                dialogue.poll_wait = advance
                if dedicated:
                    dedicated.debounce = 0
                async with aclosing(dialogue.serve(None)) as listener:
                    await anext(listener)

                    async def ask(mid, text):
                        before = len(api.sent)
                        await route.route(update(mid, text))
                        await route.task
                        batch = api.sent[before:]
                        for item in batch:
                            self.assertEqual(item["chat_id"], OWNER)
                            self.assertTrue(item["protect_content"])
                            self.assertEqual(item["link_preview_options"], {"is_disabled": True})
                        return [item["text"] for item in batch]

                    histories.clear()
                    answer = "Synthetic"
                    self.assertFalse((await owner("status"))[1]["available"])
                    self.assertIn("Integrations", (await ask(1, "Hello"))[0])
                    self.assertFalse(histories)
                    if dedicated:
                        self.assertFalse((await owner("status"))[1]["available"])
                        await owner("disconnect", environment="telegram")
                    await owner("grant", environment="telegram", scope="writing")
                    answer = "🌧" * 2001
                    self.assertEqual(await ask(2, "What changed?"), [answer])
                    self.assertEqual(len(histories[0]), 1)
                    previous, answer = answer, "فيه احتمال تاني."
                    self.assertEqual(await ask(3, "وإيه العكس؟"), [answer])
                    self.assertEqual([m["content"] for m in histories[-1]], ["What changed?", previous, "وإيه العكس؟"])
                    for mid, size in enumerate((4096, 4097, 12000), 4):
                        answer = "https://example.invalid/\n".ljust(size, "س")
                        chunks = await ask(mid, "Check length")
                        self.assertEqual(len(chunks), (size + 4095) // 4096)
                        self.assertEqual("".join(chunks), answer)
                    await owner("disconnect", environment="telegram")
                    await owner("grant", environment="telegram", scope="with-diaries")
                    self.assertIn("expired", (await ask(7, "Previous scope"))[0])
                    self.assertIsNone(dialogue.continuation)
                    answer = "sources"
                    for mid, repeats in ((8, 305), (9, 800)):
                        reading = "حدود المعنى " * repeats
                        chunks = await ask(mid, "قارن المطر والجفاف")
                        rendered = "".join(chunks)
                        self.assertTrue(rendered.startswith(reading.strip() + "\n\nالمقاطع اللي راجعتها\n"), (mid, len(rendered)))
                        if dedicated:
                            self.assertEqual(rendered.count("يوميات "), 5)
                            self.assertTrue(all("reply_markup" not in item for item in api.sent[-len(chunks):-1]))
                            buttons = api.sent[-1]["reply_markup"]["inline_keyboard"]
                            self.assertEqual(len(buttons), 5)
                            for (button,) in buttons:
                                self.assertIn(button["text"], rendered)
                                self.assertRegex(button["url"], r"^https://fixture\.invalid/admin\?read=source&locale=ar#source=[a-f0-9-]{36}$")
                                self.assertNotIn(button["url"], str(histories))
                        else:
                            self.assertEqual(rendered.count("تدوينة "), 5)
                            self.assertNotIn("reply_markup", api.sent[-1])
                        self.assertNotIn(cfg["tag"], rendered)
                        self.assertEqual(len(chunks), 1 if mid == 8 else 3)
                    reading = "## المية والضل\n\n" + "هنحتاج نشوف التربة. " * 220
                    self.assertEqual(await ask(10, "قارن تاني"), [private_notice(None)])
                    first = "Water and shade\n\nCheck the soil at 7:30."
                    second = "الزراعة\n\n" + "نجرّب حوضين الأول. " * 230 + "وبعدين نقارن."
                    answer = "## " + first + "\n\n### " + second
                    chunks = await ask(11, "نرتب الجنينة إزاي؟")
                    self.assertEqual(len(chunks), 2)
                    delivered = first + "\n\n" + second
                    self.assertEqual("".join(chunks), delivered)
                    answer += "\n\nتدوينة رقم ٤٢"
                    self.assertEqual(await ask(12, "كمان؟"), [private_notice(None)])
                    self.assertEqual(histories[-1][-2]["content"], delivered)
                    self.assertIsNone(dialogue.continuation)
                    await self.check_interrupted_parts(route, dialogue, api, owner, ask)
                    if dedicated:
                        self.assertEqual(len(old.sent), old_count)
                    else:
                        self.assertTrue(old.actions.empty())
                        await owner("grant", environment="telegram", scope="with-diaries")
                    await route.stop()
                    if dedicated:
                        dedicated.db.close()
                    proxy.db.close()

    async def check_interrupted_parts(self, route, dialogue, api, owner, ask):
        async def lengthy(body):
            return [message("z" * 9500)]

        dialogue.infer = lengthy
        transport = route.brain.deliver.api
        for mid, failure in ((13, "ambiguous"), (14, "withdraw")):
            before = len(api.sent)

            async def interrupt(method, data):
                result = await transport(method, data)
                if failure == "withdraw":
                    await owner("disconnect", environment="telegram")
                elif len(api.sent) == before + 2:
                    raise TimeoutError()
                return result

            route.brain.deliver.api = interrupt
            expected = 1 if failure == "withdraw" else 2
            self.assertEqual(await ask(mid, "Long answer"), ["z" * 4096] * expected)
            self.assertIsNone(dialogue.continuation)
            self.assertFalse(await ask(mid, "Retry"))

    async def test_approved_question_and_withdrawal(self):
        db = await asyncio.create_subprocess_exec("node", "--import", "tsx", "scripts/test-telegram.mjs",
                    stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, limit=1024 * 1024)
        self.addAsyncCleanup(db.wait)
        self.addCleanup(db.stdin.close)

        async def receive():
            while line := await db.stdout.readline():
                if line.startswith(b"{"):
                    return json.loads(line)
            self.fail("Fixture stopped")

        cfg = await receive()
        marker = cfg.pop("tag")
        entry = cfg["entry"]
        sent, statuses, decisions, inference = [], [], [], []

        async def site(path, body):
            db.stdin.write(json.dumps(dict(path=path, body=body)).encode() + b"\n")
            reply = await receive()
            statuses.append(reply["status"])
            if reply["status"] != 200:
                raise ValueError()
            if path == "decision":
                decisions.append(body)
            if (path == "mcp" and body["params"].get("name") == "reread_original"
                    and scenario == "withdraw"):
                await site("decision", "withdraw")
            return reply["data"]

        async def deliver(text):
            sent.append(text)
            if text.startswith("One question"):
                await site("decision", "approve")

        async def infer(body):
            inference.append(len(body["input"]))
            self.assertEqual(body["model"], "gpt-6.3-astra")
            self.assertEqual(body["reasoning"], {"effort": "high"})
            self.assertNotIn("service_tier", body)
            self.assertFalse(body["store"])
            self.assertIn("Thinking partner", body["instructions"])
            self.assertEqual({t["name"] for t in body["tools"]},
                             {"invited_scope", "search_originals", "reread_original"})
            if len(body["input"]) == 1:
                return [dict(type="function_call", call_id="call_1", name="reread_original",
                             arguments=json.dumps(dict(entryId=entry)))]
            original = json.loads(body["input"][-1]["output"])
            self.assertEqual((original["kind"], original["entryId"]), ("diary", entry))
            self.assertEqual(original["passage"], "Synthetic orchard. Private marker " + marker)
            if scenario == "late":
                await site("decision", "withdraw")
            answer = "Read " + original["passage"].split()[-1]
            return [dict(type="message", content=[dict(type="output_text", text=answer)])]

        command = dict(action="prepare", binding=str(uuid4()), entryIds=[entry], agentId=cfg["agent"],
                       mode="read")
        for wrong in [dict(chat="99"), dict(command=dict(command, mode="discover")),
                      dict(command=dict(command, action="invite")), dict(ownerId=cfg["owner"] + 1)]:
            with self.assertRaises(ValueError):
                await site("archive/telegram", dict(dict(chat=OWNER, ownerId=cfg["owner"],
                                                         command=command), **wrong))
        self.assertEqual(statuses, [403] * 4)
        brain = Brain(OWNER, Partner(cfg, site, infer), deliver)
        for mid, scenario in enumerate(("read", "withdraw", "late"), 40):
            sent.clear()
            statuses.clear()
            decisions.clear()
            inference.clear()
            async with asyncio.timeout(30):
                reason = await brain.admit(update(mid, f"/brain read {entry} question /end"))
            self.assertEqual(decisions, ["approve"] if scenario == "read" else ["approve", "withdraw"])
            self.assertEqual(inference, [1] if scenario == "withdraw" else [1, 3])
            self.assertEqual(reason, None if scenario == "read" else STOP, (scenario, statuses))
            self.assertTrue(sent[0].startswith("One question"))
            self.assertEqual(sent[1:], ["Read " + marker] if scenario == "read" else [])
            self.assertIsNone(brain.active)


if __name__ == "__main__":
    unittest.main()
