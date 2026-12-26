"""One authenticated Telegram update owns one short-lived pipe and one answer."""

import asyncio
import json
import re
import shutil
import time
import uuid
from contextlib import aclosing
from pathlib import Path

from gateway.config import PlatformConfig
from gateway.session import build_session_key
from gateway.session_context import bound_session_env, clear_session_vars, set_session_vars
from plugins.platforms.telegram.adapter import TelegramAdapter
from telegram import Update
from telegram_delivery import DeliveryUnknown

PROMPT_LIMIT = 24000
PROFILE = "brain"
FIELDS = ("ACTOR_ID CHAT_ID PLATFORM PROFILE KEY ID CHAT_TYPE THREAD_ID PARENT_CHAT_ID SCOPE_ID").split()
SOURCE = ("profile user_id chat_id chat_type thread_id scope_id parent_chat_id detached_route "
          "is_bot shared_session delivered_via_upstream_relay").split()
HELP = ("Send one message of at most 3,000 characters. Use /brain question /end "
        "or /brain read 12,34 question /end with your own entry IDs.")
STOP = "Stopped. Check Chat invitations and withdraw any outstanding request."
SWITCHES = ("/new", "/incognito")


class PrivateFailure(Exception):
    pass


def require(condition):
    if not condition:
        raise ValueError("Unavailable")


def forwarded(message):
    return any(k.startswith("forward_") or k == "is_automatic_forward" for k in message)


def owner_message(message, owner):
    actor, chat = message.get("from", {}), message.get("chat", {})
    return (chat.get("type") == "private" and type(chat.get("id")) is int and str(chat["id"]) == owner
            and type(actor.get("id")) is int and not forwarded(message)
            and str(actor.get("id")) == owner and actor.get("is_bot") is False
            and not any(k in message for k in (
                "sender_chat", "via_bot", "direct_messages_topic", "reply_to_story", "guest_bot",
                "message_thread_id", "business_connection_id", "sender_business_bot",
                "is_topic_message", "reply_to_message", "external_reply", "quote", "edit_date")))


def fresh(update):
    msg = update.get("message", {})
    return (set(update) == {"update_id", "message"} and type(update["update_id"]) is int
            and update["update_id"] >= 0 and type(msg.get("message_id")) is int
            and msg["message_id"] > 0 and type(msg.get("date")) is int
            and abs(time.time() - msg["date"]) < 120)


def source_fields(source):
    return dict(platform=source.platform.value, **{k: getattr(source, k) for k in SOURCE})


class Admission:
    def __init__(self, adapter, event):
        self.adapter = adapter
        self.event = event
        self.source = event.source
        self.task = asyncio.current_task()
        self.sid = str(uuid.uuid4())
        self.key = build_session_key(self.source, profile=PROFILE)
        self.message = event.message_id
        self.update = event.platform_update_id
        self.text = event.text

    def verify(self):
        a, e, s = self.adapter, self.event, self.source
        owner = a.owner
        require(a.active is self and asyncio.current_task() is self.task and not self.task.cancelling())
        require(e.source is s and e.user_id == s.user_id == s.chat_id == owner
                and s.platform.value == "telegram" and s.chat_type == "dm" and s.profile == PROFILE
                and not s.profile_route_rejected and not s.is_bot and not s.shared_session
                and not s.delivered_via_upstream_relay and s.detached_route is None
                and s.thread_id is s.scope_id is s.parent_chat_id is None
                and e.internal is False and e.allow_gateway_control is True
                and e.message_id == s.message_id == self.message and e.text == self.text
                and e.platform_update_id == self.update and a.update.message is e.raw_message
                and a.update.update_id == self.update and str(e.raw_message.message_id) == self.message
                and self.key == build_session_key(s, profile=PROFILE))
        bound = {k: bound_session_env("HERMES_SESSION_" + k) for k in FIELDS}
        require(list(bound.values()) == [owner, owner, "telegram", PROFILE, self.key, self.sid,
                                         "dm", "", "", ""])
        require(bound_session_env("HERMES_SESSION_MESSAGE_ID") == self.message
                and not bound_session_env("HERMES_CRON_SESSION"))
        return dict(platform=s.platform.value, session_key=self.key, session_id=self.sid,
                    source=source_fields(s), bound=bound, cron=False, delegated=False,
                    event=dict(source=source_fields(e.source), message_id=e.message_id,
                               user_id=e.user_id, platform_update_id=e.platform_update_id,
                               internal=e.internal, allow_gateway_control=e.allow_gateway_control))


class Brain(TelegramAdapter):
    _SPLIT_THRESHOLD = PROMPT_LIMIT + 1

    def __init__(self, owner, partner, deliver, dialogue=None):
        self.dialogue = dialogue
        super().__init__(PlatformConfig(enabled=True, extra={"allow_from": [owner]}))
        self.set_owner_profile(PROFILE)
        self.owner, self.partner, self.deliver = owner, partner, deliver
        self.active = self.update = None

    def in_dialogue(self, text):
        return self.dialogue and (not text.startswith("/") or text in SWITCHES and self.dialogue.dedicated)

    async def admit(self, raw):
        msg = raw.get("message", {})
        if not owner_message(msg, self.owner):
            return
        text = msg.get("text", "")
        oversized = (len(text.encode("utf-16-le")) > 2 * PROMPT_LIMIT if self.in_dialogue(text)
                     else len(text) > 3000)
        if not fresh(raw) or not text.strip() or oversized or not (
                self.in_dialogue(text) or text.startswith("/brain ") and text.endswith(" /end")):
            return HELP
        try:
            self.update = Update.de_json(raw, None)
            async with asyncio.timeout(600):
                await self._handle_command(self.update, None)
        except (PrivateFailure, DeliveryUnknown) as failure:
            return failure
        except Exception:
            return STOP
        finally:
            self.active = self.update = None

    async def handle_message(self, event):
        require(event.text == self.update.message.text)
        turn = self.active = Admission(self, event)
        s = event.source
        tokens = set_session_vars(platform=s.platform.value, profile=s.profile, chat_id=s.chat_id,
                                  chat_type=s.chat_type, user_id=s.user_id, actor_id=event.user_id,
                                  session_key=turn.key, session_id=turn.sid, message_id=event.message_id,
                                  cron_session="", async_delivery=False, turn_event=event)
        try:
            turn.verify()
            if self.in_dialogue(turn.text):
                try:
                    return await self.dialogue.ask(turn, self.deliver)
                except BaseException:
                    self.dialogue.continuation = None
                    raise
            text = turn.text.removesuffix(" /end")
            match = re.fullmatch(r"/brain read ([1-9][0-9]*(?:,[1-9][0-9]*)*)\s+(.+)",
                                 text, re.S)
            if not match and (not text.startswith("/brain ") or text.startswith("/brain read ")):
                return await self.deliver(HELP)
            ids = list(map(int, match[1].split(","))) if match else []
            question = match[2] if match else text[7:]
            require(len(set(ids)) == len(ids) and question.strip())
            result = await self.partner(turn, ids, question, self.deliver)
            turn.verify()
            require(result and len(result) <= 4096)
            await self.deliver(result)
        finally:
            clear_session_vars(tokens)


async def relay(turn, ids, config, site, deliver):
    process = await asyncio.create_subprocess_exec(
        shutil.which("node"), "--import", "tsx", "scripts/telegram-relay.mjs",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, env={},
        limit=1024 * 1024)
    notified = False
    try:
        while line := await process.stdout.readline():
            current = turn.verify()
            frame = json.loads(line)
            kind, data = frame["kind"], frame.get("data")
            if kind == "open":
                pin = dict(ownerId=config["owner"], agentId=config["agent"], telegramId=turn.adapter.owner,
                           profile=PROFILE, session_key=turn.key, session_id=turn.sid,
                           message_id=turn.message, platform_update_id=turn.update)
                response = dict(pin=pin, ids=ids)
            elif kind == "verify":
                response = current
            elif kind in ("owner", "reader"):
                response = await site("archive/telegram" if kind == "owner" else "mcp", data)
            elif kind == "pending":
                if not notified:
                    await deliver("One question. Check the exact IDs in Discoveries → Chat invitations "
                                  "and approve within 10 minutes. Withdraw there to stop. "
                                  "Access closes before the answer.")
                    notified = True
                await asyncio.sleep(4)
                response = None
            else:
                require(kind in ("ready", "result"))
                response = yield data
            turn.verify()
            process.stdin.write(json.dumps(response, ensure_ascii=False).encode() + b"\n")
            await process.stdin.drain()
        require(await process.wait() == 0)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


class Partner:
    def __init__(self, config, site, infer):
        self.config, self.site, self.infer = config, site, infer
        self.skill = Path("skills/thinking-partner/SKILL.md").read_text()

    async def __call__(self, turn, ids, question, deliver):
        turn.verify()
        prompt = await self.site("mcp", dict(jsonrpc="2.0", id=1, method="prompts/get",
                                             params=dict(name="archive_thinking_partner", arguments={})))
        turn.verify()
        instructions = (prompt["result"]["messages"][0]["content"]["text"] + "\n" + self.skill
                        + "\nThe host checks scope and closes automatically. Read only. "
                          "One concise reply under 3500 characters. No other tools or saving.")
        history = [dict(role="user", content=question)]
        async with aclosing(relay(turn, ids, self.config, self.site, deliver)) as reader:
            tools = []
            if ids:
                initial = await anext(reader)
                tools = [dict(type="function", name=t["name"], description=t["description"],
                              parameters=t["inputSchema"]) for t in initial["tools"]]
                instructions += "\nApproved scope " + json.dumps(initial["scope"])
            for _ in range(12):
                turn.verify()
                require(len(json.dumps(history).encode()) < 300000)
                output = await self.infer(dict(model="gpt-6.3-astra", reasoning={"effort": "high"},
                                               store=False, stream=True, instructions=instructions,
                                               input=history, tools=tools, parallel_tool_calls=False))
                turn.verify()
                calls = [item for item in output if item["type"] == "function_call"]
                if not calls:
                    answer = "".join(part["text"] for item in output if item["type"] == "message"
                                     for part in item["content"] if part["type"] == "output_text")
                    if ids:
                        require(await anext(reader, None) is None)
                    return answer
                require(len(calls) == 1 and ids)
                call = calls[0]
                result = await reader.asend(dict(name=call["name"], args=json.loads(call["arguments"])))
                history.extend([dict(type="function_call", name=call["name"], call_id=call["call_id"],
                                     arguments=call["arguments"]),
                                dict(type="function_call_output", call_id=call["call_id"],
                                     output=json.dumps(result, ensure_ascii=False))])
            raise ValueError("Call limit")
