import asyncio
import json
import math
import re
from contextlib import suppress

from telegram.error import TelegramError
from telegram.request import HTTPXRequest
from telegram_brain import require

RETRY_BODY_LIMIT = 65536


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def invalid_number(value):
    raise ValueError("Invalid JSON number")


async def omit_cookies(request):
    request.headers.pop("cookie", None)


class TelegramHTTPStatusError(TelegramError):
    def __init__(self, status_code: int, retry_after: int | float | None = None):
        self.status_code = status_code
        self.retry_after = retry_after
        super().__init__(f"HTTP {status_code}")


class TelegramProtocolError(TelegramError):
    def __init__(self):
        super().__init__("Invalid Telegram response")


def finite_seconds(value):
    if not isinstance(value, bool) and isinstance(value, (int, float)) and value >= 0:
        with suppress(OverflowError):
            if math.isfinite(value):
                return value
    return None


def is_json(response):
    return response.headers.get("content-type", "").partition(";")[0].strip().lower() == "application/json"


def extract_retry_after(response, payload):
    if payload and is_json(response):
        with suppress(ValueError, RecursionError, OverflowError):
            data = json.loads(payload.decode(), object_pairs_hook=unique_object, parse_constant=invalid_number)
            if isinstance(data, dict) and isinstance(data.get("parameters"), dict):
                delay = finite_seconds(data["parameters"].get("retry_after"))
                if delay is not None:
                    return delay
    raw = response.headers.get("retry-after")
    if raw:
        text = raw.strip()
        if re.fullmatch(r"\d+(?:\.\d+)?", text, re.ASCII):
            with suppress(ValueError, OverflowError):
                return finite_seconds(float(text) if "." in text else int(text))
    return None


async def retry_payload(response):
    declared = response.headers.get("content-length")
    if declared:
        with suppress(ValueError):
            if int(declared.strip()) >= RETRY_BODY_LIMIT:
                return None
    payload = bytearray()
    with suppress(Exception):
        async for chunk in response.aiter_bytes(chunk_size=8192):
            if len(payload) + len(chunk) >= RETRY_BODY_LIMIT:
                return None
            payload.extend(chunk)
        return payload
    return None


async def check_response(response):
    if response.status_code != 200:
        retry_after = None
        if response.status_code == 429:
            payload = await retry_payload(response) if is_json(response) else None
            retry_after = extract_retry_after(response, payload)
        raise TelegramHTTPStatusError(response.status_code, retry_after=retry_after) from None
    if "set-cookie" in response.headers or not is_json(response):
        raise TelegramProtocolError() from None


class BrainRequest(HTTPXRequest):
    """Reject ambiguous envelopes before PTB extracts the result."""

    def __init__(self):
        super().__init__(read_timeout=120, httpx_kwargs={
            "trust_env": False, "follow_redirects": False,
            "event_hooks": {"request": [omit_cookies], "response": [check_response]},
        })

    @staticmethod
    def parse_json_payload(payload):
        valid = False
        with suppress(UnicodeDecodeError, ValueError, RecursionError, OverflowError):
            envelope = json.loads(payload.decode(), object_pairs_hook=unique_object, parse_constant=invalid_number)
            valid = isinstance(envelope, dict) and envelope.get("ok") is True and set(envelope) == {"ok", "result"}
        if not valid:
            raise TelegramProtocolError()
        return envelope


def dedicated_api(bot):
    """Keep absent and null fields distinct until Brain checks the original result."""

    async def api(method, data):
        async with asyncio.timeout(120):
            if method == "getMe":
                await bot.initialize()
                return bot.bot.to_dict()
            if method == "sendChatAction":
                return await bot.send_chat_action(**data)
            require(method in ("getUpdates", "sendMessage"))
            return await bot.do_api_request(method, data)

    return api
