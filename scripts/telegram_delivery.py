"""Protected plain-text delivery through one pinned Bot API client."""

import asyncio
import re
from uuid import UUID

from wcwidth import iter_graphemes


class DeliveryUnknown(Exception):
    pass


def parts(text):
    if not text or len(text.encode("utf-16-le")) > 65536:
        raise ValueError("Invalid answer")
    chunks = []
    while len(text) > 4096:
        end = line = space = 0
        for cluster in iter_graphemes(text):
            if end + len(cluster) > 4096:
                break
            end += len(cluster)
            if end >= 2048 and cluster.isspace():
                space = end
                if "\n" in cluster:
                    line = end
        cut = line or space or end
        if not cut:
            raise ValueError("Oversized grapheme")
        chunks.append(text[:cut])
        text = text[cut:]
    chunks.append(text)
    if any(not chunk.strip() for chunk in chunks):
        raise ValueError("Empty part")
    return chunks


def is_bot(actor, bot):
    return (actor.get("is_bot") is True and type(actor.get("id")) is int
            and str(actor["id"]) == bot)


def source_keyboard(host, evidence):
    locale = evidence["locale"]
    sources = evidence["sources"]
    if not re.fullmatch(r"[a-z0-9.-]+", host) or locale not in ("ar", "en") or not 1 <= len(sources) <= 11:
        raise ValueError("Invalid sources")
    root = f"https://{host}/admin?read=source&locale={locale}#source="
    rows = []
    for source in sources:
        key = source["key"]
        if str(UUID(key)) != key or set(source) != {"key", "label", "detail"}:
            raise ValueError("Invalid source")
        rows.append([dict(text=source["label"], url=root + key)])
    return dict(inline_keyboard=rows)


class ProtectedSend:
    def __init__(self, api, owner, bot):
        self.api, self.owner, self.bot = api, owner, bot
        self.last = 0

    async def __call__(self, text, *, keyboard=None, after=None):
        if not 0 < len(text) <= 4096:
            raise ValueError("Invalid message")
        try:
            async with asyncio.timeout(10):
                data = dict(chat_id=self.owner, text=text, protect_content=True,
                            link_preview_options={"is_disabled": True})
                if keyboard:
                    data["reply_markup"] = keyboard
                sent = await self.api("sendMessage", data)
            chat, mid = sent["chat"], sent["message_id"]
            if after is not None and (
                    mid <= after or sent["text"] != text or sent.get("link_preview_options") != {"is_disabled": True}
                    or any(k.startswith("forward_") or k in ("quote", "reply_to_message", "external_reply",
                                                             "edit_date", "message_thread_id", "via_bot")
                           for k in sent)):
                raise DeliveryUnknown()
            if (type(mid) is int and mid > self.last and chat["type"] == "private"
                    and type(chat["id"]) is int and str(chat["id"]) == self.owner
                    and is_bot(sent["from"], self.bot) and sent["text"].strip() == text.strip()
                    and sent["has_protected_content"] is True
                    and sent.get("reply_markup") == keyboard
                    and sent.get("link_preview_options", {"is_disabled": True}).get("is_disabled") is True):
                self.last = mid
                return mid
        except Exception:
            raise DeliveryUnknown() from None
        raise DeliveryUnknown()
