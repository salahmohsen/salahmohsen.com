"""Synthetic-only pinned Hermes, private pipes and disposable Payload database."""

import asyncio
import json
import tempfile
import time
import os
import sqlite3
import unittest
from uuid import uuid4

from aiohttp import ClientSession, FormData, web
from aiohttp.test_utils import TestServer
from telegram import Bot
from telegram.error import RetryAfter

from private_dialogue import Dialogue, OPERATIONS, TELEGRAM, respond
from telegram_brain import Brain, Partner, STOP
from telegram_gateway import client, completed, telegram_result
from telegram_proxy import BLOCKED, RESUME, Proxy

OWNER = "747474"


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


def message(text, phase="final_answer"):
    return dict(type="message", role="assistant", status="completed", phase=phase,
                content=[dict(type="output_text", text=text)])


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
                return update(800 + len(self.notices))["message"]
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
            attempts.append(body)
            if len(attempts) == 1:
                self.started.set()
                await self.release.wait()
            if len(attempts) == 2:
                raise TimeoutError()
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
        self.assertFalse(await proxy.route(update(3, "Try delivery")))
        await proxy.task
        self.assertEqual(len(attempts), 3)
        self.assertIsNone(dialogue.continuation)
        self.assertEqual(len(self.notices), 2)
        self.assertIn("new message", self.notices[1])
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


def grounded(reading, *passages):
    return message(json.dumps(dict(
        reading=reading,
        sources=[dict(handle=p["handle"], anchor=anchor) for p, anchor in passages])))


def comparison(body):
    results = [json.loads(item["output"]) for item in body["input"]
               if item.get("type") == "function_call_output"]
    index = len(results)
    if not body["tools"]:
        return [grounded("راجعت خمس يوميات بس.",
                         *((p, "Rain مطر" if "Rain" in p["passage"] else "Drought جفاف")
                           for p in results[5:10]))]
    if index < 5:
        name, args = "browse_originals", dict(offset=results[-1]["nextOffset"] if index else 0)
    elif index < 10:
        name, args = "reread_original", dict(entryId=results[index - 5]["items"][1]["entryId"])
    else:
        name, args = "search_originals", dict(term="مطر" if index == 10 else "جفاف")
    return [dict(type="function_call", name=name, call_id=str(index), arguments=json.dumps(args))]


class Site(unittest.IsolatedAsyncioTestCase):
    async def test_private_conversation(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as folder:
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
            sent, requests, notices = [], [], []

            async def site(path, body):
                db.stdin.write(json.dumps(dict(path=path, body=body)).encode() + b"\n")
                reply = await receive()
                if path == TELEGRAM and reply["status"] == 409:
                    return dict(error=reply["data"]["error"])
                if reply["status"] != 200:
                    raise ValueError()
                return reply["data"]

            async def owner(action, **fields):
                return await site("archive/conversation", dict(action=action, **fields))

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
                    return [grounded("Synthetic answer", (opened, "Synthetic orchard"))]
                return [dict(type="message", content=[dict(type="output_text", text="Synthetic answer")])]

            async def deliver(text):
                sent.append(text)

            async def api(method, data):
                self.assertEqual(method, "sendMessage")
                notices.append(data["text"])
                return update(800 + len(notices))["message"]

            dialogue = Dialogue(cfg, site, infer)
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
            delivered = ("My interpretation\nSynthetic answer\n\nPassages checked\n"
                         f"Entry {cfg['entry']} · passage [0, 17) · written 1999-12-31 · event unknown")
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
            self.assertEqual(len(frames), 12)
            self.assertTrue(all(len(frame["tools"]) == 3 for frame in frames[:-1]))
            self.assertEqual(frames[-1]["tools"], [])
            self.assertIn("gaps in coverage", frames[-1]["instructions"])
            results = [json.loads(item["output"]) for item in frames[-1]["input"]
                       if item.get("type") == "function_call_output"]
            self.assertEqual([len(page["items"]) for page in results[:5]], [25, 25, 25, 25, 6])
            self.assertTrue(all(r["writtenAt"] and cfg["tag"] in r["passage"] for r in results[5:10]))
            self.assertEqual(len(results[10]["matches"]), 50)
            self.assertEqual(len(sent), 5)
            self.assertTrue(sent[4].startswith("قراءتي المحتملة\nراجعت خمس يوميات بس.\n\nالمقاطع اللي راجعتها\n"))
            self.assertEqual(sent[4].count("تدوينة "), 5)
            for passage in results[5:10]:
                self.assertIn(f"تدوينة {passage['entryId']} ·", sent[4])
                self.assertIn("الكتابة " + passage["writtenAt"][:10], sent[4])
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
                return [message("🌧" * 2001)]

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
