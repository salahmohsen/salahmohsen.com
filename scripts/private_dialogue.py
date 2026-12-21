"""The private socket admits only the site's bounded reading loop."""

import asyncio
import json
import os
import stat
import time
from pathlib import Path
from uuid import uuid4

from aiohttp import web

from telegram_brain import PrivateFailure, require
from telegram_delivery import DeliveryUnknown, parts

OPERATIONS = {"browse_originals", "search_originals", "reread_original"}
TELEGRAM = "archive/conversation/telegram"


def action(output, allowed):
    result = None
    for item in output:
        if item["type"] == "reasoning":
            continue
        require(result is None)
        if item["type"] == "function_call":
            require(item["name"] in allowed)
            result = dict(call=item["call_id"], name=item["name"], input=json.loads(item["arguments"]))
            continue
        require(item["type"] == "message" and item.get("role", "assistant") == "assistant")
        parts = item["content"]
        require(isinstance(parts, list) and all(p["type"] == "output_text" for p in parts))
        text = "".join(p["text"] for p in parts)
        require(text.strip())
        if item.get("phase") == "commentary":
            require(item.get("role") == "assistant")
            continue
        require(item.get("phase") in (None, "final_answer"))
        result = dict(answer=text)
    require(result is not None)
    return result


async def respond(infer, frame):
    tools = frame["tools"]
    allowed = {t["name"] for t in tools}
    final = frame.get("final", False)
    if final is True:
        require(tools == [] and frame["steps"])
    else:
        require(final is False and allowed == OPERATIONS and len(tools) == len(OPERATIONS))
    history = [dict(role=m["role"], content=m["text"]) for m in frame["messages"]]
    for step in frame["steps"]:
        require(step["name"] in OPERATIONS)
        history.extend([
            dict(type="function_call", name=step["name"], call_id=step["call"],
                 arguments=json.dumps(step["input"], ensure_ascii=False)),
            dict(type="function_call_output", call_id=step["call"],
                 output=json.dumps(step["result"], ensure_ascii=False))])
    output = await infer(dict(model="gpt-6.3-astra", reasoning={"effort": "high"},
                              store=False, stream=True, instructions=frame["guide"],
                              input=history, tools=[dict(type="function", **t) for t in tools],
                              parallel_tool_calls=False))
    return action(output, allowed)


class Dialogue:
    def __init__(self, config, site, infer, *, dedicated=None):
        self.config, self.site, self.infer = config, site, infer
        self.dedicated = dedicated
        self.instance = str(uuid4())
        self.active = self.continuation = self.seen = None

    async def ask(self, turn, deliver):
        turn.verify()
        self.seen = time.monotonic()
        sending = False
        try:
            async with asyncio.timeout(120):
                result = await self.exchange(turn)
                continuation = result["continuation"]
                for chunk in parts(result["answer"]):
                    if sending:
                        await asyncio.sleep(1)
                    approval = await self.exchange(turn, confirm=continuation)
                    require(approval.get("approved") is True)
                    turn.verify()
                    sending = True
                    await deliver(chunk)
                turn.verify()
                self.continuation = continuation
        except Exception as error:
            if sending:
                raise DeliveryUnknown() from None
            if isinstance(error, TimeoutError):
                raise PrivateFailure("timeout") from None
            raise

    async def exchange(self, turn, **fields):
        turn.verify()
        checks = asyncio.Queue()
        self.active = (turn, checks)
        request = asyncio.create_task(self.site(TELEGRAM, dict(turn=turn.sid, **fields)))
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
            if pending:
                pending.cancel()
            request.cancel()
            await asyncio.gather(request, return_exceptions=True)

    async def inspect(self, host, sid):
        cfg = self.config
        live = dict(environment=host, owner=cfg["owner"], instance=self.instance)
        if host == "dashboard":
            require(sid is None)
            return dict(live, binding="dashboard:" + cfg["host"])
        require(host == "telegram" and (self.dedicated or cfg.get("private_default") is True))
        bot = self.dedicated or cfg["local"].split(":")[0]
        live["binding"] = ":".join(map(str, (cfg["owner"], cfg["agent"], cfg["telegram"], bot)))
        if sid is None:
            require(self.seen is not None and time.monotonic() - self.seen < 600)
            return live
        require(self.active and self.active[0].sid == sid)
        check = asyncio.get_running_loop().create_future()
        self.active[1].put_nowait(check)
        async with asyncio.timeout(2):
            live.update(turn=sid, question=await check, multipart=True)
        if self.continuation:
            live["continuation"] = self.continuation
        return live

    async def handle(self, request):
        try:
            data = await request.json()
            host, sid = data["environment"], data.get("turn")
            live = await self.inspect(host, sid)
            if "input" not in data:
                return web.json_response(live)
            require(data["instance"] == self.instance and (host == "dashboard" or sid))
            result = await respond(self.infer, data["input"])
            require(await self.inspect(host, sid) == live)
            return web.json_response(result, dumps=lambda data: json.dumps(data, ensure_ascii=False))
        except Exception:
            return web.json_response({}, status=403)

    async def serve(self, app):
        path = Path(self.config["brain_socket"])
        folder = path.parent.lstat()
        require(path.is_absolute() and stat.S_ISDIR(folder.st_mode)
                and folder.st_uid == os.getuid() and not folder.st_mode & 0o027)
        private = web.Application(client_max_size=400000)
        private.router.add_post("/conversation", self.handle)
        runner = web.AppRunner(private, access_log=None, handler_cancellation=True)
        await runner.setup()
        try:
            await web.UnixSite(runner, str(path)).start()
            path.chmod(0o660)
            yield
        finally:
            await runner.cleanup()
