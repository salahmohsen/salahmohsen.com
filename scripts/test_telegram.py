"""Synthetic-only pinned Hermes, private pipes and disposable Payload database."""

import asyncio
import json
import time
import unittest
from uuid import uuid4

from aiohttp import web
from aiohttp.test_utils import TestServer
from telegram import Bot

from telegram_brain import Brain, Partner, STOP
from telegram_gateway import completed
from telegram_proxy import Proxy

OWNER = "747474"


def update(mid, text="/brain question"):
    return {"update_id": mid + 100, "message": {
        "message_id": mid, "date": int(time.time()), "text": text,
        "from": {"id": int(OWNER), "is_bot": False, "first_name": "Synthetic"},
        "chat": {"id": int(OWNER), "type": "private"}}}


class Ingress(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.sent, self.queue, self.calls = [], [], []
        self.started = asyncio.Event()
        self.release = asyncio.Event()

        async def api(method, data):
            if method == "getUpdates":
                return self.queue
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
        self.proxy = Proxy(":memory:", dict(telegram=OWNER, local="12345:test"), api, self.brain)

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
        self.queue.extend([update(7, "ordinary"), update(8, "/brain timeout")])
        self.assertEqual(await self.proxy.poll({}), [self.queue[6]])
        await self.proxy.task
        self.assertEqual(self.sent, [STOP])
        await self.proxy.poll({})
        self.assertEqual(self.sent, [STOP])
        self.assertFalse(await self.proxy.route(update(9, "/brain fail")))
        await self.proxy.task
        self.assertEqual(self.sent, [STOP, STOP])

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
                self.queue = [update(1, "hello"), update(2, "/brain fail")]
                batch = await bot.get_updates(timeout=0)
                self.assertEqual([u.message.text for u in batch], ["hello"])
                await self.proxy.task
                self.assertEqual(self.sent, [STOP])
                self.assertIsNone((await bot.send_message(OWNER, "Test")).reply_to_message)
                await bot.send_document(OWNER, b"synthetic", filename="test.txt")
                self.assertEqual(self.calls, ["getMe", "sendMessage", "sendDocument"])
                self.proxy.brain = None
                self.queue = [update(4), update(5, "still works")]
                self.assertEqual([u.message.text for u in await bot.get_updates()], ["still works"])
                self.assertEqual(self.sent, [STOP])


    async def test_turn_change_and_shutdown(self):
        for i, key in enumerate(("profile", "chat_id", "user_id", "message_id"), 20):
            self.started.clear()
            self.release.clear()
            self.assertFalse(await self.proxy.route(update(i)))
            await self.started.wait()
            setattr(self.brain.active.source, key, "other")
            self.release.set()
            await self.proxy.task
        self.assertEqual(self.sent, [STOP] * 4)
        for i, attr in enumerate(("sid", "key", "message", "update", "text"), 30):
            self.release.clear()
            self.started.clear()
            await self.proxy.route(update(i))
            await self.started.wait()
            setattr(self.brain.active, attr, "forged")
            self.release.set()
            await self.proxy.task
        self.assertEqual(self.sent, [STOP] * 9)
        self.release.clear()
        self.started.clear()
        await self.proxy.route(update(25))
        await self.started.wait()
        self.assertTrue(await self.proxy.route(update(26, "ordinary")))
        self.assertIsNone(self.brain.active)
        self.started.clear()
        await self.proxy.route(update(27))
        await self.started.wait()
        await self.proxy.stop()
        self.assertIsNone(self.brain.active)
        self.assertNotIn("private result", self.sent)

    async def test_provider(self):
        async def stream(**changes):
            response = dict(status="completed", model="gpt-6.3-astra", output=[], service_tier="default")
            response.update(changes)
            yield b"data: " + json.dumps(dict(type="response.completed", response=response)).encode()
        await completed(stream())
        for change in [dict(service_tier="priority"), dict(store=True), dict(status="incomplete"),
                       dict(output=[dict(type="web_search_call")])]:
            with self.assertRaises(ValueError):
                await completed(stream(**change))


class Site(unittest.IsolatedAsyncioTestCase):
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
        entry = cfg["entry"]
        sent, statuses = [], []

        async def site(path, body):
            db.stdin.write(json.dumps(dict(path=path, body=body)).encode() + b"\n")
            reply = await receive()
            statuses.append(reply["status"])
            if reply["status"] != 200:
                raise ValueError()
            if (path == "mcp" and body["params"].get("name") == "reread_original"
                    and scenario == "withdraw"):
                await site("decision", "withdraw")
            return reply["data"]

        async def deliver(text):
            sent.append(text)
            if text.startswith("One question"):
                await site("decision", "approve")

        async def infer(body):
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
            self.assertIn("Synthetic orchard", body["input"][-1]["output"])
            if scenario == "late":
                await site("decision", "withdraw")
            return [dict(type="message", content=[dict(type="output_text", text="Synthetic answer")])]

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
            async with asyncio.timeout(30):
                await brain.admit(update(mid, f"/brain read {entry} question"))
            self.assertEqual(sent[-1], "Synthetic answer" if scenario == "read" else STOP,
                             (scenario, statuses))
            self.assertEqual(len(sent), 2)
            self.assertIsNone(brain.active)


if __name__ == "__main__":
    unittest.main()
