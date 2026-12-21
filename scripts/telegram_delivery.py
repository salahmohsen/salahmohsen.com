"""Protected plain-text delivery through one pinned Bot API client."""

import asyncio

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


class ProtectedSend:
    def __init__(self, api, owner, bot):
        self.api, self.owner, self.bot = api, owner, bot
        self.last = 0

    async def __call__(self, text):
        if not 0 < len(text) <= 4096:
            raise ValueError("Invalid message")
        try:
            async with asyncio.timeout(10):
                sent = await self.api("sendMessage", dict(chat_id=self.owner, text=text,
                                      protect_content=True, link_preview_options={"is_disabled": True}))
            chat, mid = sent["chat"], sent["message_id"]
            if (type(mid) is int and mid > self.last and chat["type"] == "private"
                    and type(chat["id"]) is int and str(chat["id"]) == self.owner
                    and is_bot(sent["from"], self.bot) and sent["text"].strip() == text.strip()
                    and sent["has_protected_content"] is True
                    and sent.get("link_preview_options", {"is_disabled": True}).get("is_disabled") is True):
                self.last = mid
                return mid
        except Exception:
            raise DeliveryUnknown() from None
        raise DeliveryUnknown()
