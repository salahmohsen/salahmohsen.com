import asyncio
import json

from telegram.request import HTTPXRequest
from telegram_brain import require


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def invalid_number(value):
    raise ValueError("Invalid JSON number")


async def omit_cookies(request):
    request.headers.pop("cookie", None)


async def check_response(response):
    require(response.status_code == 200 and "set-cookie" not in response.headers
            and response.headers.get("content-type", "").partition(";")[0].strip().lower() == "application/json")


class BrainRequest(HTTPXRequest):
    """Reject ambiguous envelopes before PTB extracts the result."""

    def __init__(self):
        super().__init__(read_timeout=120, httpx_kwargs={
            "trust_env": False, "follow_redirects": False,
            "event_hooks": {"request": [omit_cookies], "response": [check_response]},
        })

    @staticmethod
    def parse_json_payload(payload):
        envelope = json.loads(payload.decode(), object_pairs_hook=unique_object, parse_constant=invalid_number)
        require(isinstance(envelope, dict) and envelope.get("ok") is True and set(envelope) == {"ok", "result"})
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
