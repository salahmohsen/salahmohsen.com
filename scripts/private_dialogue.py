"""The private socket admits only the site's bounded reading loop."""

import asyncio
import json
import os
import stat
import time
from contextlib import suppress
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID, uuid4

from aiohttp import web

from telegram_brain import Admission, PrivateFailure, SWITCHES, require
from telegram_dedicated import POLL_ERROR_KINDS
from telegram_delivery import CONFIRMATION, DeliveryUnknown, parts, source_keyboard
from telegram_transport import finite_seconds

OPERATIONS = {"browse_originals", "search_originals", "reread_original"}
TELEGRAM = "archive/conversation/telegram"
CONVERSATION_REQUEST_LIMIT = 1024 * 1024
INFER_TIMEOUT: ContextVar[float | None] = ContextVar("infer_timeout", default=None)


BROKER_ERROR_CODES = frozenset({
    "request_too_large",
    "bad_frame",
    "inspect_timeout",
    "session_changed",
    "upstream_auth",
    "upstream_http_429",
    "upstream_http_5xx",
    "upstream_http_4xx",
    "upstream_network",
    "upstream_timeout",
    "stream_line_too_large",
    "stream_bytes_too_large",
    "stream_incomplete",
    "stream_parse",
    "multi_decision",
    "disallowed_tool",
    "empty_decision",
    "bad_tool_args",
    "bad_response_shape",
    "encode_error",
    "unexpected",
})


class BrokerFailure(ValueError):
    def __init__(self, code: str):
        if code not in BROKER_ERROR_CODES:
            code = "unexpected"
        self.code = code
        super().__init__(code)


def require_code(condition, code: str):
    if not condition:
        raise BrokerFailure(code)


def action(output, allowed):
    require_code(isinstance(output, list), "bad_response_shape")
    result = None
    for item in output:
        require_code(isinstance(item, dict) and item.get("type") in
                     ("reasoning", "function_call", "message"), "bad_response_shape")
        if item["type"] == "reasoning":
            continue
        require_code(result is None, "multi_decision")
        if item["type"] == "function_call":
            require_code(isinstance(item.get("name"), str) and isinstance(item.get("call_id"), str)
                         and item["call_id"], "bad_response_shape")
            require_code(item["name"] in allowed, "disallowed_tool")
            require_code(isinstance(item.get("arguments"), str), "bad_tool_args")
            try:
                arguments = json.loads(item["arguments"])
            except ValueError:
                raise BrokerFailure("bad_tool_args") from None
            result = dict(call=item["call_id"], name=item["name"], input=arguments)
            continue
        parts = item.get("content")
        role = item.get("role", "assistant")
        phase = item.get("phase")
        require_code(phase in (None, "final_answer", "commentary")
                     and isinstance(parts, list) and all(isinstance(p, dict) and p.get("type") == "output_text"
                                                        and isinstance(p.get("text"), str) for p in parts),
                     "bad_response_shape")
        text = "".join(p["text"] for p in parts)
        if phase == "commentary":
            require_code(item.get("role") == "assistant" and bool(text.strip()), "bad_response_shape")
            continue
        require_code(role == "assistant", "bad_response_shape")
        require_code(text.strip(), "empty_decision")
        result = dict(answer=text)
    require_code(result is not None, "empty_decision")
    return result


async def respond(infer, frame):
    require_code(isinstance(frame, dict) and isinstance(frame.get("guide"), str)
                 and all(isinstance(frame.get(key), list) for key in ("tools", "steps", "messages")),
                 "bad_frame")
    tools = frame["tools"]
    require_code(all(isinstance(t, dict) and isinstance(t.get("name"), str) for t in tools), "bad_frame")
    allowed = {t["name"] for t in tools}
    final = frame.get("final", False)
    if final is True:
        require_code(tools == [] and bool(frame["steps"]), "bad_frame")
    else:
        require_code(final is False and allowed == OPERATIONS and len(tools) == len(OPERATIONS), "bad_frame")
    try:
        functions = [dict(type="function", **t) for t in tools]
        history = [dict(role=m["role"], content=m["text"]) for m in frame["messages"]]
        for step in frame["steps"]:
            require_code(isinstance(step, dict) and step["name"] in OPERATIONS, "bad_frame")
            history.extend([
                dict(type="function_call", name=step["name"], call_id=step["call"],
                     arguments=json.dumps(step["input"], ensure_ascii=False)),
                dict(type="function_call_output", call_id=step["call"],
                     output=json.dumps(step["result"], ensure_ascii=False))])
    except BrokerFailure:
        raise
    except (KeyError, TypeError, ValueError):
        raise BrokerFailure("bad_frame") from None
    timeout_ms = frame.get("timeoutMs")
    if timeout_ms is not None:
        require_code(type(timeout_ms) is int and 1 <= timeout_ms <= 480000, "bad_frame")
    token = INFER_TIMEOUT.set(timeout_ms / 1000) if timeout_ms is not None else None
    try:
        output = await infer(dict(model="gpt-6.3-astra", reasoning={"effort": "high"},
                                  store=False, stream=True, instructions=frame["guide"],
                                  input=history, tools=functions, parallel_tool_calls=False))
    finally:
        if token is not None:
            INFER_TIMEOUT.reset(token)
    return action(output, allowed)


@dataclass
class Exchange:
    turn: Admission
    checks: asyncio.Queue
    generating: bool


class Typing:
    def __init__(self, step, request, active):
        require_code(isinstance(step, str), "bad_frame")
        try:
            self.step = str(UUID(step))
        except (TypeError, ValueError):
            raise BrokerFailure("bad_frame") from None
        self.transport = request.transport
        self.inference = asyncio.current_task()
        self.active = active
        self.expected = 1
        self.sending = None

    def close(self):
        if self.sending:
            self.sending.cancel()

    async def send(self, data, dialogue):
        turn = self.active.turn
        require_code(self.active is dialogue.active and turn.sid == data["turn"]
                     and turn.adapter.active is turn and data["instance"] == dialogue.instance,
                     "session_changed")
        require_code(not turn.task.cancelling() and not self.inference.cancelling()
                     and not self.inference.done() and self.transport and not self.transport.is_closing()
                     and data["step"] == self.step and type(data["sequence"]) is int
                     and data["sequence"] == self.expected and type(data["expires"]) is int
                     and 0 < data["expires"] - time.time() * 1000 <= 500
                     and self.sending is None, "bad_frame")
        self.sending = asyncio.current_task()
        self.expected = None
        try:
            async with asyncio.timeout(1):
                result = await dialogue.typing_api("sendChatAction",
                                                   dict(chat_id=turn.adapter.owner, action="typing"))
                require_code(result is True, "bad_frame")
                self.expected = data["sequence"] + 1
                return True
        except asyncio.CancelledError:
            if dialogue.typing is self or dialogue.active is not self.active:
                raise
            return "closed"
        finally:
            self.sending = None


class Dialogue:
    def __init__(self, config, site, infer, *, dedicated=None, typing_api=None, poll_wait=asyncio.sleep,
                 poll_health=None):
        self.poll_wait = poll_wait
        self.poll_health = poll_health
        self.config, self.site, self.infer = config, site, infer
        self.dedicated = dedicated
        self.typing_api = typing_api
        self.typing = None
        self.instance = str(uuid4())
        self.dashboard_instance = self.instance
        self.after = 0
        self.mode = None
        self.active = self.continuation = self.seen = None

    def interrupt(self):
        self.stop_typing()
        self.instance = str(uuid4())
        self.continuation = None

    async def switch(self, turn, deliver):
        self.interrupt()
        result = await self.exchange(turn)
        require(result["mode"] == turn.text[1:] and set(result) == {"mode", "continuation", "boundary"})
        require(str(UUID(result["boundary"])) == result["boundary"])
        continuation = str(UUID(result["continuation"]))
        approval = await self.exchange(turn, confirm=continuation)
        require(approval.get("approved") is True)
        turn.verify()
        try:
            mid = await deliver(CONFIRMATION[turn.text], after=int(turn.message))
            turn.verify()
        except Exception:
            raise DeliveryUnknown() from None
        self.after = mid
        self.mode = turn.text
        self.seen, self.continuation = time.monotonic(), continuation

    async def ask(self, turn, deliver):
        turn.verify()
        if self.dedicated and turn.text in SWITCHES:
            try:
                async with asyncio.timeout(120):
                    return await self.switch(turn, deliver)
            except TimeoutError:
                raise DeliveryUnknown() from None
        if self.mode in ("pending", "/incognito") and not self.continuation:
            raise PrivateFailure("restart")
        self.seen = time.monotonic()
        sending = False
        try:
            async with asyncio.timeout(600):
                result = await self.exchange(turn)
                require(self.mode != "/incognito" or "evidence" not in result)
                continuation = result["continuation"]
                delivery = [(chunk, {}) for chunk in parts(result["answer"])]
                if self.dedicated and "evidence" in result:
                    delivery[-1][1]["keyboard"] = source_keyboard(self.config["host"], result["evidence"])
                for chunk, options in delivery:
                    if sending:
                        await asyncio.sleep(1)
                    approval = await self.exchange(turn, confirm=continuation)
                    require(approval.get("approved") is True)
                    turn.verify()
                    sending = True
                    await deliver(chunk, **options)
                turn.verify()
                self.seen, self.continuation = time.monotonic(), continuation
        except Exception as error:
            if sending:
                raise DeliveryUnknown() from None
            if isinstance(error, TimeoutError):
                raise PrivateFailure("timeout") from None
            raise

    async def request_turn(self, turn, fields):
        target = dict(turn=turn.sid)
        try:
            result = await self.site(TELEGRAM, dict(target, **fields))
            if "turnId" not in result:
                return result
            require(not fields and turn.text not in SWITCHES and set(result) == {"turnId", "pollAfterMs"})
            target["turnId"] = str(UUID(result["turnId"]))
            delay = result["pollAfterMs"]
            require(type(delay) is int and 2000 <= delay <= 3000)
            while True:
                await self.poll_wait(delay / 1000)
                result = await self.site(TELEGRAM, dict(target, action="poll"))
                if "error" in result:
                    raise PrivateFailure(result["error"])
                if result.get("status") == "completed":
                    return result
                require(result == {"status": "running"})
        except BaseException:
            if not fields and turn.text not in SWITCHES:
                with suppress(Exception):
                    async with asyncio.timeout(2):
                        await self.site(TELEGRAM, dict(target, action="cancel"))
            raise

    async def exchange(self, turn, **fields):
        turn.verify()
        checks = asyncio.Queue()
        self.active = Exchange(turn, checks, generating="confirm" not in fields and turn.text not in SWITCHES)
        request = asyncio.create_task(self.request_turn(turn, fields))
        pending = None
        try:
            while not request.done():
                pending = asyncio.create_task(checks.get())
                await asyncio.wait((pending, request), return_when=asyncio.FIRST_COMPLETED)
                turn.verify()
                if pending.done() and not pending.result().done():
                    pending.result().set_result(turn.text)
            turn.verify()
            result = request.result()
            if "error" in result:
                raise PrivateFailure(result["error"])
            return result
        finally:
            self.active = None
            self.stop_typing()
            if pending:
                pending.cancel()
            request.cancel()
            await asyncio.gather(request, return_exceptions=True)

    async def inspect(self, host, sid):
        cfg = self.config
        live = dict(environment=host, owner=cfg["owner"], instance=self.instance)
        if host == "dashboard":
            require_code(sid is None, "bad_frame")
            return dict(live, instance=self.dashboard_instance, binding="dashboard:" + cfg["host"])
        require_code(host == "telegram" and (self.dedicated or cfg.get("private_default") is True), "bad_frame")
        bot = self.dedicated or cfg["local"].split(":")[0]
        live["binding"] = ":".join(map(str, (cfg["owner"], cfg["agent"], cfg["telegram"], bot)))
        if sid is None:
            require_code(self.seen is not None and time.monotonic() - self.seen < 600, "session_changed")
            return live
        require_code(bool(self.active and self.active.turn.sid == sid), "session_changed")
        check = asyncio.get_running_loop().create_future()
        self.active.checks.put_nowait(check)
        try:
            async with asyncio.timeout(2):
                text = await check
        except TimeoutError:
            raise BrokerFailure("inspect_timeout") from None
        live.update(turn=sid, multipart=True)
        if self.dedicated and text in SWITCHES:
            return dict(live, reset=text[1:])
        live["question"] = text
        if self.continuation:
            live["continuation"] = self.continuation
        return live

    def stop_typing(self):
        if self.typing:
            self.typing.close()
            self.typing = None

    async def handle(self, request):
        try:
            try:
                data = await request.json()
            except web.HTTPRequestEntityTooLarge:
                raise BrokerFailure("request_too_large") from None
            except (ValueError, UnicodeDecodeError):
                raise BrokerFailure("bad_frame") from None
            require_code(isinstance(data, dict) and isinstance(data.get("environment"), str), "bad_frame")
            host, sid = data["environment"], data.get("turn")
            if "sequence" in data or "expires" in data or ("step" in data and "input" not in data):
                require_code("input" not in data and "sequence" in data and "expires" in data and
                             all(isinstance(data.get(k), str) and data[k] for k in ("turn", "instance", "step")),
                             "bad_frame")
            elif "input" in data:
                require_code(host == "dashboard" or bool(sid), "bad_frame")
            live = await self.inspect(host, sid)
            capable = (host == "telegram" and sid and self.dedicated and self.typing_api
                       and self.active and self.active.turn.sid == sid)
            if "sequence" in data:
                require_code(capable and self.typing and request.transport and not request.transport.is_closing()
                             and not asyncio.current_task().cancelling(), "bad_frame")
                try:
                    return web.json_response(await self.typing.send(data, self))
                except BrokerFailure:
                    raise
                except (KeyError, TypeError, ValueError):
                    raise BrokerFailure("bad_frame") from None
            if "input" not in data:
                if capable and data.get("supportsTyping") is True:
                    live["typing"] = True
                if capable and data.get("supportsSourceLinks") is True:
                    live["sourceLinks"] = True
                return web.json_response(live)
            require_code(data.get("instance") == live["instance"] and "reset" not in live, "session_changed")
            indicator = None
            if capable and "step" in data and self.active.generating:
                require_code(self.typing is None, "bad_frame")
                indicator = self.typing = Typing(data["step"], request, self.active)
            try:
                result = await respond(self.infer, data["input"])
            finally:
                if indicator and self.typing is indicator:
                    self.stop_typing()
            require_code(await self.inspect(host, sid) == live, "session_changed")
            try:
                payload = json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
            except (TypeError, ValueError, UnicodeEncodeError):
                raise BrokerFailure("encode_error") from None
            return web.Response(body=payload, content_type="application/json", charset="utf-8")
        except BrokerFailure as failure:
            code = failure.code if failure.code in BROKER_ERROR_CODES else "unexpected"
            return web.json_response({"errorCode": code}, status=403)
        except Exception:
            return web.json_response({"errorCode": "unexpected"}, status=403)

    async def health(self, request):
        raw = self.poll_health() if self.poll_health else {}
        age = finite_seconds(raw.get("lastPollSuccessAgeSeconds"))
        kind = raw.get("lastPollErrorKind")

        def count(key):
            value = raw.get(key)
            return max(0, value) if type(value) is int else 0

        return web.json_response(dict(
            dedicatedPollAlive=bool(raw.get("dedicatedPollAlive", False)),
            lastPollSuccessAgeSeconds=float(age) if age is not None else None,
            consecutivePollErrors=count("consecutivePollErrors"),
            totalPollRecoveries=count("totalPollRecoveries"),
            lastPollErrorKind=kind if isinstance(kind, str) and kind in POLL_ERROR_KINDS else None))

    async def serve(self, app):
        path = Path(self.config["brain_socket"])
        folder = path.parent.lstat()
        require(path.is_absolute() and stat.S_ISDIR(folder.st_mode)
                and folder.st_uid == os.getuid() and not folder.st_mode & 0o027)
        private = web.Application(client_max_size=CONVERSATION_REQUEST_LIMIT)
        private.router.add_post("/conversation", self.handle)
        private.router.add_get("/health", self.health, allow_head=False)
        runner = web.AppRunner(private, access_log=None, handler_cancellation=True)
        await runner.setup()
        try:
            await web.UnixSite(runner, str(path)).start()
            path.chmod(0o660)
            yield
        finally:
            await runner.cleanup()
