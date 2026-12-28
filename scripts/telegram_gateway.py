"""Run under the isolated broker account, from the immutable project root."""

import asyncio
import fcntl
import json
import logging
import os
import re
import signal
import ssl
import sys
import time
import zlib
from collections.abc import Callable
from contextlib import AsyncExitStack, aclosing
from pathlib import Path

from aiohttp import (
    ClientConnectionError,
    ClientError,
    ClientPayloadError,
    ClientResponseError,
    ClientSSLError,
    ClientSession,
    ClientTimeout,
    DummyCookieJar,
    FormData,
    InvalidURL,
    ServerTimeoutError,
    web,
)
from aiohttp.http_exceptions import HttpProcessingError, LineTooLong
from telegram import Bot

from archive_worker import CODEX, subscription
from telegram_brain import Brain, Partner, STOP, require
from private_dialogue import BrokerFailure, Dialogue, INFER_TIMEOUT, TELEGRAM, require_code
from telegram_dedicated import Dedicated
from telegram_delivery import ProtectedSend, is_bot
from telegram_proxy import Proxy, RateLimit
from telegram_transport import BrainRequest, dedicated_api

POLL_FAILURE = web.AppKey("poll_failure", asyncio.Event)
POLL_SHUTDOWN = web.AppKey("poll_shutdown", Callable[[], None])
POLL_ON_EXIT = web.AppKey("poll_on_exit", list[Callable[[], None]])


SSE_LINE_LIMIT = 4 * 1024 * 1024
SSE_STREAM_LIMIT = 16 * 1024 * 1024
SSE_READ_CHUNK_SIZE = 64 * 1024
INFER_TOTAL_TIMEOUT = 480.0
INFER_RETRY_BACKOFF = 2.0
MIN_RETRY_AFTER_BACKOFF = 1.0
TRANSIENT_INFER_ERRORS = frozenset({
    "upstream_network",
    "upstream_http_5xx",
    "upstream_http_429",
    "stream_incomplete",
})


def checked(response):
    require_code(isinstance(response, dict) and response.get("status") == "completed"
                 and response.get("model") == "gpt-6.3-astra"
                 and response.get("service_tier") in (None, "default", "standard")
                 and response.get("store", False) is False and response.get("error") is None
                 and isinstance(response.get("reasoning", {}), dict)
                 and response.get("reasoning", {}).get("effort", "high") == "high", "bad_response_shape")
    output = response.get("output")
    require_code(isinstance(output, list), "bad_response_shape")
    for item in output:
        require_code(isinstance(item, dict) and item.get("type") in ("message", "function_call", "reasoning"),
                     "bad_response_shape")
        if item["type"] != "reasoning":
            require_code(item.get("status", "completed") == "completed", "bad_response_shape")
    require_code(any(item["type"] in ("message", "function_call") for item in output), "empty_decision")
    return response


async def iter_sse_lines(content, *, line_limit=SSE_LINE_LIMIT, stream_limit=SSE_STREAM_LIMIT):
    buf = bytearray()
    total = 0
    async for chunk in content.iter_chunked(SSE_READ_CHUNK_SIZE):
        pos = 0
        while pos < len(chunk):
            nl = chunk.find(b"\n", pos)
            end = len(chunk) if nl < 0 else nl + 1
            piece_len = end - pos
            line_room = line_limit - len(buf)
            stream_room = stream_limit - total - len(buf)
            if piece_len > line_room or piece_len > stream_room:
                raise BrokerFailure("stream_bytes_too_large" if stream_room < line_room else "stream_line_too_large")
            if nl < 0:
                buf.extend(chunk[pos:])
                break
            total += len(buf) + piece_len
            if buf:
                buf.extend(chunk[pos:end])
                raw = bytes(buf)
                buf = bytearray()
            else:
                raw = chunk[pos:end]
            pos = end
            yield raw
    if buf:
        raise BrokerFailure("stream_parse")


async def completed(response):
    if response.status == 429:
        raise BrokerFailure("upstream_http_429")
    if 500 <= response.status <= 599:
        raise BrokerFailure("upstream_http_5xx")
    if 400 <= response.status <= 499:
        raise BrokerFailure("upstream_http_4xx")
    require_code(response.status == 200, "bad_response_shape")
    media = response.headers.getall("Content-Type", [])
    require_code(len(media) <= 1, "stream_parse")
    if media:
        require_code(media[0].partition(";")[0].strip().lower() in ("text/event-stream", "application/octet-stream"),
                     "stream_parse")
    name = event = None
    async with aclosing(iter_sse_lines(response.content)) as lines:
        async for raw in lines:
            try:
                line = raw[:-1].removesuffix(b"\r").decode("utf-8")
            except UnicodeDecodeError:
                raise BrokerFailure("stream_parse") from None
            if line.startswith(":"):
                continue
            if line.startswith("event:"):
                require_code(name is None, "stream_parse")
                name = line[6:].removeprefix(" ")
            elif line.startswith("data: "):
                require_code(event is None, "stream_parse")
                try:
                    event = json.loads(line[6:])
                except ValueError:
                    raise BrokerFailure("stream_parse") from None
                require_code(isinstance(event, dict) and isinstance(event.get("type"), str)
                             and event["type"].startswith("response."), "stream_parse")
            else:
                require_code(not line, "stream_parse")
                if name is not None:
                    require_code(event is not None and name == event["type"], "stream_parse")
                if event is not None:
                    require_code(event.get("error") is None and event["type"] != "response.failed", "bad_response_shape")
                    if event["type"] == "response.incomplete":
                        raise BrokerFailure("stream_incomplete")
                    if event["type"] == "response.completed":
                        return checked(event.get("response"))
                name = event = None
    if name is not None:
        require_code(name.startswith("response."), "stream_parse")
        if event is not None:
            require_code(name == event["type"], "stream_parse")
        require_code(name != "response.failed", "bad_response_shape")
    if event is not None:
        require_code(event.get("error") is None and event["type"] != "response.failed", "bad_response_shape")
    raise BrokerFailure("stream_incomplete")


def subscription_headers():
    from agent.codex_headers import codex_cloudflare_headers
    from hermes_cli.auth import resolve_codex_runtime_credentials

    subscription(resolve_codex_runtime_credentials(read_only=True))
    token = subscription(resolve_codex_runtime_credentials())
    headers = codex_cloudflare_headers(token)
    headers.update({"Authorization": "Bearer " + token, "Accept": "text/event-stream"})
    return headers


async def infer(
    http,
    body,
    *,
    url=CODEX + "/responses",
    header_factory=subscription_headers,
    sleep=asyncio.sleep,
    monotonic=time.monotonic,
    total_timeout=None,
    retry_backoff=INFER_RETRY_BACKOFF,
):
    if total_timeout is None:
        budget = INFER_TIMEOUT.get()
        total_timeout = min(INFER_TOTAL_TIMEOUT, budget) if budget is not None else INFER_TOTAL_TIMEOUT
    else:
        total_timeout = min(INFER_TOTAL_TIMEOUT, total_timeout)
    deadline = monotonic() + total_timeout
    for attempt in range(2):
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise BrokerFailure("upstream_timeout") from None
        try:
            async with asyncio.timeout(remaining):
                try:
                    headers = await asyncio.get_running_loop().run_in_executor(None, header_factory)
                except Exception:
                    raise BrokerFailure("upstream_auth") from None
                async with http.post(url, headers=headers, json=body, timeout=ClientTimeout(total=remaining),
                                     allow_redirects=False) as response:
                    result = await completed(response)
        except BrokerFailure as error:
            failure = error
        except LineTooLong:
            raise BrokerFailure("stream_line_too_large") from None
        except (TimeoutError, ServerTimeoutError):
            raise BrokerFailure("upstream_timeout") from None
        except (ClientSSLError, ssl.SSLError):
            raise BrokerFailure("upstream_network") from None
        except InvalidURL:
            raise BrokerFailure("unexpected") from None
        except (ClientResponseError, HttpProcessingError):
            raise BrokerFailure("stream_parse") from None
        except ClientPayloadError as error:
            if isinstance(error.__cause__, (HttpProcessingError, zlib.error)):
                raise BrokerFailure("stream_parse") from None
            failure = BrokerFailure("upstream_network")
        except (ClientConnectionError, OSError):
            failure = BrokerFailure("upstream_network")
        except ClientError:
            raise BrokerFailure("unexpected") from None
        else:
            allowed = {tool["name"] for tool in body["tools"]}
            tools = result.get("tools", [])
            require_code(isinstance(tools, list) and all(
                isinstance(tool, dict) and tool.get("type") == "function"
                and isinstance(tool.get("name"), str) and tool["name"] in allowed for tool in tools
            ), "bad_response_shape")
            return result
        if attempt or failure.code not in TRANSIENT_INFER_ERRORS:
            raise failure from None
        task = asyncio.current_task()
        if task and task.cancelling():
            raise asyncio.CancelledError()
        if deadline - monotonic() <= retry_backoff + MIN_RETRY_AFTER_BACKOFF:
            raise failure from None
        await sleep(retry_backoff)
        if deadline - monotonic() < MIN_RETRY_AFTER_BACKOFF:
            raise failure from None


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
                              stream_byte_limit=SSE_STREAM_LIMIT, stream_line_limit=SSE_LINE_LIMIT, tools=0)))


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


def telegram_api(http, bot):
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

    return api


async def configure(home, cfg, enabled, api, private_api, site, model):
    owner, bot = cfg["telegram"], cfg["local"].split(":")[0]
    mode = cfg.get("telegram_mode", "shared")
    require(mode in ("shared", "separate", "hold"))
    separate = None
    if enabled and mode == "separate":
        separate = cfg["brain_bot_id"]
        require(cfg.get("private_default", False) is False and cfg["brain_socket"]
                and re.fullmatch(r"[1-9][0-9]+", separate) and separate != bot
                and re.fullmatch(separate + ":[A-Za-z0-9_-]+", cfg["brain_bot"])
                and is_bot(await api("getMe", {}), bot)
                and is_bot(await private_api("getMe", {}), separate))
    shared = enabled and mode == "shared"
    dialogue = None
    brain = None
    if shared:
        if cfg.get("brain_socket"):
            dialogue = Dialogue(cfg, site, model)
        brain = Brain(owner, Partner(cfg, site, model), ProtectedSend(api, owner, bot),
                      dialogue if cfg.get("private_default") is True else None)
    proxy = Proxy(home / ".brain.sqlite", cfg, api, brain, separate=separate)
    dedicated = None
    if enabled and not shared and cfg.get("brain_socket"):
        dialogue = Dialogue(dict(cfg, private_default=False), site, model, dedicated=proxy.dedicated,
                            typing_api=private_api if separate else None)
        if separate:
            dedicated = Dedicated(home, owner, separate, private_api, dialogue)
            dialogue.poll_health = dedicated.health
    return proxy, dialogue, dedicated


def lock_broker(home, resources):
    directory = os.open(home, os.O_RDONLY | os.O_DIRECTORY)
    resources.callback(os.close, directory)
    fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)


async def gateway(enabled):
    home = Path.home()
    cfg = json.loads((home / ".brain.json").read_text())
    bot, owner = cfg["bot"], cfg["telegram"]
    require(re.fullmatch(r"[1-9]\d{0,19}", owner) and re.fullmatch(r"[1-9]\d+:[\w-]+", bot)
            and re.fullmatch(bot.split(":")[0] + ":[0-9a-f]{64}", cfg["local"])
            and bot != cfg["local"] and re.fullmatch(r"[a-z0-9.-]+", cfg["host"]))
    resources = AsyncExitStack()
    http = await resources.enter_async_context(client())

    async def site(path, body):
        headers = {"Authorization": "agents API-Key " + cfg["reader"],
                   "Accept": "application/json, text/event-stream"}
        async with http.post("https://" + cfg["host"] + "/api/" + path, json=body,
                             headers=headers, allow_redirects=False) as r:
            if path == TELEGRAM and r.status == 409:
                return dict(error=(await r.json())["error"])
            result = await r.json()
            if path == TELEGRAM:
                require(isinstance(result, dict))
                require(r.status == (202 if "turnId" in result else 200))
            else:
                require(r.status == 200)
            return result

    async def model(body):
        return (await infer(http, body))["output"]

    try:
        lock_broker(home, resources)
        private_api = None
        if enabled and cfg.get("telegram_mode") == "separate":
            private = Bot(cfg["brain_bot"], request=BrainRequest(), get_updates_request=BrainRequest())
            resources.push_async_callback(private.shutdown)
            private_api = dedicated_api(private)
        proxy, dialogue, dedicated = await configure(
            home, cfg, enabled, telegram_api(http, bot), private_api, site, model)
    except BaseException:
        await resources.aclose()
        raise

    return broker_app(proxy, dialogue, dedicated, resources)


def broker_app(proxy, dialogue, dedicated, resources):
    async def start(app):
        if not proxy.hold and proxy.notice == 0:
            await proxy.prompt("" if proxy.private_default else STOP)

    async def shutdown(app):
        await proxy.stop()
        proxy.db.close()
        await resources.aclose()

    app = web.Application(client_max_size=52 * 1024 * 1024)
    app.router.add_post("/bot{token}/{method}", proxy.handle)
    app.router.add_get("/file/bot{token}/{method:.+}", proxy.handle, allow_head=False)
    if dialogue:
        app.cleanup_ctx.append(dialogue.serve)
    if dedicated:
        fatal = asyncio.Event()
        callbacks = []
        app[POLL_FAILURE] = fatal
        app[POLL_SHUTDOWN] = dedicated.begin_shutdown
        app[POLL_ON_EXIT] = callbacks

        def on_poll_exit():
            for callback in list(callbacks):
                callback()
            fatal.set()

        dedicated.on_poll_exit = on_poll_exit
        app.cleanup_ctx.append(dedicated.serve)
    app.on_startup.append(start)
    app.on_cleanup.append(shutdown)
    return app


async def serve_gateway(app, *, host="127.0.0.1", port=8645, stop_event=None, install_signals=True):
    runner = web.AppRunner(app, access_log=None)
    stop = stop_event or asyncio.Event()
    fatal = app.get(POLL_FAILURE)
    begin_shutdown = app.get(POLL_SHUTDOWN)
    callbacks = app.get(POLL_ON_EXIT)
    loop = asyncio.get_running_loop()
    signals = []
    waiters = []
    reason = None

    def latch(kind):
        nonlocal reason
        if reason is None:
            reason = kind

    def on_signal():
        latch("stop")
        stop.set()

    def on_fatal():
        latch("fatal")

    if callbacks is not None:
        callbacks.append(on_fatal)
    fatal_exit = False
    try:
        if install_signals:
            for sig in (signal.SIGINT, signal.SIGTERM):
                loop.add_signal_handler(sig, on_signal)
                signals.append(sig)
        await runner.setup()
        await web.TCPSite(runner, host, port).start()
        if stop.is_set() and (fatal is None or not fatal.is_set()):
            latch("stop")
        elif fatal is not None and fatal.is_set() and not stop.is_set():
            latch("fatal")
        stop_waiter = asyncio.create_task(stop.wait())
        stop_waiter.add_done_callback(lambda task: None if task.cancelled() else latch("stop"))
        waiters.append(stop_waiter)
        if fatal is not None:
            fatal_waiter = asyncio.create_task(fatal.wait())
            fatal_waiter.add_done_callback(lambda task: None if task.cancelled() else latch("fatal"))
            waiters.append(fatal_waiter)
        await asyncio.wait(waiters, return_when=asyncio.FIRST_COMPLETED)
        fatal_exit = reason == "fatal"
        if not fatal_exit and begin_shutdown is not None:
            begin_shutdown()
    finally:
        for waiter in waiters:
            waiter.cancel()
        await asyncio.gather(*waiters, return_exceptions=True)
        try:
            await runner.cleanup()
        finally:
            if callbacks is not None and on_fatal in callbacks:
                callbacks.remove(on_fatal)
            for sig in signals:
                loop.remove_signal_handler(sig)
    if fatal_exit:
        raise RuntimeError("Dedicated poll stopped")


async def run_gateway(enabled):
    await serve_gateway(await gateway(enabled))


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        if sys.argv[1:] == ["probe"]:
            asyncio.run(probe())
        elif sys.argv[1:] in (["serve"], ["filter"]):
            asyncio.run(run_gateway(sys.argv[1] == "serve"))
        else:
            raise ValueError()
    except Exception:
        raise SystemExit("Telegram broker stopped.") from None
