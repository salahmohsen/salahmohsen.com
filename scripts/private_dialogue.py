"""The private socket admits only the site's bounded reading loop."""

import asyncio
import json
import os
import stat
import time
from pathlib import Path
from uuid import uuid4

from aiohttp import web

from telegram_brain import require

OPERATIONS = {"browse_originals", "search_originals", "reread_original"}


async def respond(infer, frame):
    tools = frame["tools"]
    require({t["name"] for t in tools} == OPERATIONS)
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
    items = [item for item in output if item["type"] != "reasoning"]
    require(len(items) == 1)
    item = items[0]
    if item["type"] == "function_call":
        require(item["name"] in OPERATIONS)
        return dict(call=item["call_id"], name=item["name"], input=json.loads(item["arguments"]))
    require(item["type"] == "message" and all(p["type"] == "output_text" for p in item["content"]))
    return dict(answer="".join(p["text"] for p in item["content"]))


class Dialogue:
    def __init__(self, config, site, infer):
        self.config, self.site, self.infer = config, site, infer
        self.instance = str(uuid4())
        self.active = self.continuation = self.seen = None

    async def ask(self, turn):
        turn.verify()
        self.seen = time.monotonic()
        checks = asyncio.Queue()
        self.active = (turn, checks)
        request = asyncio.create_task(self.site("archive/conversation/telegram", dict(turn=turn.sid)))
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
            self.continuation = result["continuation"]
            return result["answer"]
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
        require(host == "telegram" and cfg.get("private_default") is True)
        live["binding"] = ":".join(map(str, (cfg["owner"], cfg["agent"], cfg["telegram"],
                                             cfg["local"].split(":")[0])))
        if sid is None:
            require(self.seen is not None and time.monotonic() - self.seen < 600)
            return live
        require(self.active and self.active[0].sid == sid)
        check = asyncio.get_running_loop().create_future()
        self.active[1].put_nowait(check)
        async with asyncio.timeout(2):
            live.update(turn=sid, question=await check)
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
            return web.json_response(result)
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
