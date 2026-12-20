"""Run under the isolated broker account, from the immutable project root."""

import asyncio
import json
import logging
import re
import sys
from pathlib import Path

from aiohttp import ClientSession, ClientTimeout, DummyCookieJar, FormData, web

from archive_worker import CODEX, subscription
from telegram_brain import Brain, Partner, STOP, require
from private_dialogue import Dialogue, TELEGRAM
from telegram_proxy import Proxy, RateLimit


def checked(response):
    require(isinstance(response, dict) and response.get("status") == "completed"
            and response.get("model") == "gpt-6.3-astra"
            and response.get("service_tier") in (None, "default", "standard")
            and response.get("store", False) is False and response.get("error") is None
            and isinstance(response.get("reasoning", {}), dict)
            and response.get("reasoning", {}).get("effort", "high") == "high")
    output = response.get("output")
    require(isinstance(output, list))
    for item in output:
        require(isinstance(item, dict) and item.get("type") in ("message", "function_call", "reasoning"))
        if item["type"] != "reasoning":
            require(item.get("status", "completed") == "completed")
    require(any(item["type"] in ("message", "function_call") for item in output))
    return response


async def completed(response):
    media = response.headers.getall("Content-Type", [])
    require(response.status == 200 and len(media) <= 1)
    if media:
        require(media[0].partition(";")[0].strip().lower() in ("text/event-stream", "application/octet-stream"))
    total = 0
    name = event = None
    async for raw in response.content:
        total += len(raw)
        require(total <= 1024 * 1024 and raw.endswith(b"\n"))
        line = raw[:-1].removesuffix(b"\r").decode("utf-8")
        if line.startswith(":"):
            continue
        if line.startswith("event:"):
            require(name is None)
            name = line[6:].removeprefix(" ")
        elif line.startswith("data: "):
            require(event is None)
            event = json.loads(line[6:])
            require(isinstance(event, dict) and isinstance(event.get("type"), str)
                    and event["type"].startswith("response.") and event.get("error") is None
                    and event["type"] not in ("response.failed", "response.incomplete"))
        else:
            require(not line)
            if name is not None:
                require(event is not None and name == event["type"])
            if event is not None and event["type"] == "response.completed":
                return checked(event.get("response"))
            name = event = None
    raise ValueError("Incomplete")


def subscription_headers():
    from agent.codex_headers import codex_cloudflare_headers
    from hermes_cli.auth import resolve_codex_runtime_credentials

    subscription(resolve_codex_runtime_credentials(read_only=True))
    token = subscription(resolve_codex_runtime_credentials())
    headers = codex_cloudflare_headers(token)
    headers.update({"Authorization": "Bearer " + token, "Accept": "text/event-stream"})
    return headers


async def infer(http, body):
    headers = await asyncio.get_running_loop().run_in_executor(None, subscription_headers)
    async with http.post(CODEX + "/responses", headers=headers, json=body,
                         allow_redirects=False) as response:
        result = await completed(response)
        allowed = {tool["name"] for tool in body["tools"]}
        require(all(tool.get("type") == "function" and tool.get("name") in allowed
                    for tool in result.get("tools", [])))
        return result


def client():
    return ClientSession(cookie_jar=DummyCookieJar(), timeout=ClientTimeout(total=120),
                         read_bufsize=1024 * 1024, trust_env=False)


async def probe():
    async with client() as http:
        response = await infer(http, dict(model="gpt-6.3-astra", reasoning={"effort": "high"},
                                          input=[dict(role="user", content="Return exactly OK")],
                                          instructions="Reply with OK only.", tools=[],
                                          parallel_tool_calls=False, store=False, stream=True))
        items = [item for item in response["output"] if item["type"] != "reasoning"]
        require(len(items) == 1 and items[0]["type"] == "message"
                and len(items[0]["content"]) == 1 and items[0]["content"][0]["text"] == "OK"
                and not response.get("tools"))
        limit = response.get("max_output_tokens")
        require(limit is None or type(limit) is int)
        print(json.dumps(dict(model=response["model"], status="completed", output="OK",
                              requested_effort="high", reported_effort=response.get("reasoning", {}).get("effort"),
                              requested_tier=None, reported_tier=response.get("service_tier"),
                              requested_store=False, reported_store=response.get("store"),
                              requested_token_cap=None, reported_token_cap=limit,
                              stream_byte_limit=1048576, tools=0)))


async def telegram_result(response, *, download=False):
    if response.status == 429:
        delay = (await response.json())["parameters"]["retry_after"]
        require(type(delay) is int and delay > 0)
        raise RateLimit(delay)
    require(response.status == 200)
    if download:
        return await response.read()
    result = await response.json()
    require(result["ok"] is True)
    return result["result"]


async def gateway(enabled):
    home = Path.home()
    cfg = json.loads((home / ".brain.json").read_text())
    bot, owner = cfg["bot"], cfg["telegram"]
    require(re.fullmatch(r"[1-9]\d{0,19}", owner) and re.fullmatch(r"[1-9]\d+:[\w-]+", bot)
            and re.fullmatch(bot.split(":")[0] + ":[0-9a-f]{64}", cfg["local"])
            and bot != cfg["local"] and re.fullmatch(r"[a-z0-9.-]+", cfg["host"]))
    http = client()

    async def api(method, data):
        root = "https://api.telegram.org/"
        if method == "file":
            async with http.get(root + "file/bot" + bot + "/" + data, allow_redirects=False) as r:
                return await telegram_result(r, download=True)
        form = isinstance(data, FormData) or all(isinstance(v, str) for v in data.values())
        kwargs = {"data": data} if form else {"json": data}
        async with http.post(root + "bot" + bot + "/" + method, allow_redirects=False,
                             **kwargs) as r:
            return await telegram_result(r)

    async def site(path, body):
        headers = {"Authorization": "agents API-Key " + cfg["reader"],
                   "Accept": "application/json, text/event-stream"}
        async with http.post("https://" + cfg["host"] + "/api/" + path, json=body,
                             headers=headers, allow_redirects=False) as r:
            if path == TELEGRAM and r.status == 409:
                return dict(error=(await r.json())["error"])
            require(r.status == 200)
            return await r.json()

    async def model(body):
        return (await infer(http, body))["output"]

    async def deliver(text):
        await api("sendMessage", dict(chat_id=owner, text=text, protect_content=True,
                                      link_preview_options={"is_disabled": True}))

    dialogue = Dialogue(cfg, site, model) if enabled and cfg.get("brain_socket") else None
    private = dialogue if cfg.get("private_default") is True else None
    brain = Brain(owner, Partner(cfg, site, model), deliver, private) if enabled else None
    proxy = Proxy(home / ".brain.sqlite", cfg, api, brain)

    async def start(app):
        if proxy.notice == 0:
            await proxy.prompt("" if proxy.private_default else STOP)

    async def shutdown(app):
        await proxy.stop()
        proxy.db.close()
        await http.close()

    app = web.Application(client_max_size=52 * 1024 * 1024)
    app.router.add_post("/bot{token}/{method}", proxy.handle)
    app.router.add_get("/file/bot{token}/{method:.+}", proxy.handle, allow_head=False)
    if dialogue:
        app.cleanup_ctx.append(dialogue.serve)
    app.on_startup.append(start)
    app.on_cleanup.append(shutdown)
    return app


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        if sys.argv[1:] == ["probe"]:
            asyncio.run(probe())
        elif sys.argv[1:] in (["serve"], ["filter"]):
            web.run_app(gateway(sys.argv[1] == "serve"), host="127.0.0.1", port=8645,
                        access_log=None, print=None)
        else:
            raise ValueError()
    except Exception:
        raise SystemExit("Telegram broker stopped.") from None
