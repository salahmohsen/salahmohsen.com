"""Protected plain-text delivery through one pinned Bot API client."""

import asyncio
import re
from uuid import UUID

from wcwidth import iter_graphemes

MESSAGE_LIMIT = 4096
ANSWER_LIMIT = 32768
SOURCE_LIMIT = 16

TOO_LONG = ("That paste exceeds 24,000 UTF-16 units. Send a shorter question.\n"
            "النص أطول من ٢٤٬٠٠٠ وحدة UTF-16. ابعت سؤال أقصر.")
TEMPORARY = ("Follow up within 10 minutes. Brain saves no chat and learns nothing from it. "
             "Telegram may keep messages. Delivery and security IDs remain.\n"
             "تقدر تكمّل خلال عشر دقايق. برين مش بيحفظ المحادثة ولا بيتعلّم منها. "
             "الرسائل ممكن تفضل في تيليجرام، ومعرّفات التوصيل والأمان بتفضل موجودة.")
CONFIRMATION = {
    "/new": ("Fresh temporary Brain chat. Incognito is off.\n"
             "بدأنا محادثة مؤقتة جديدة في برين. وضع التخفّي مقفول.\n" + TEMPORARY),
    "/incognito": ("Incognito is on. Only this chat, with the same read access. Send /new to leave.\n"
                   "وضع التخفّي شغّال. هنبدأ من غير الكلام اللي فات، بنفس إذن القراءة. ابعت /new عشان تخرج.\n" + TEMPORARY),
}


class DeliveryUnknown(Exception):
    pass


def parts(text):
    if not text or len(text.encode("utf-16-le")) > ANSWER_LIMIT * 2:
        raise ValueError("Invalid answer")
    chunks = []
    while len(text) > MESSAGE_LIMIT:
        end = line = space = 0
        for cluster in iter_graphemes(text):
            if end + len(cluster) > MESSAGE_LIMIT:
                break
            end += len(cluster)
            if end >= MESSAGE_LIMIT // 2 and cluster.isspace():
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
    if not re.fullmatch(r"[a-z0-9.-]+", host) or locale not in ("ar", "en") or not 1 <= len(sources) <= SOURCE_LIMIT:
        raise ValueError("Invalid sources")
    root = f"https://{host}/admin?read=source&locale={locale}#source="
    rows = []
    seen = set()
    for source in sources:
        key = source["key"]
        if key in seen or str(UUID(key)) != key or set(source) != {"key", "label", "detail"}:
            raise ValueError("Invalid source")
        seen.add(key)
        rows.append([dict(text=source["label"], url=root + key)])
    return dict(inline_keyboard=rows)


def fixed_receipt(sent, text):
    if text not in (*CONFIRMATION.values(), TOO_LONG) or sent["text"] != text:
        return False
    if sent.keys() - {"message_id", "from", "chat", "date", "text", "entities",
                      "has_protected_content", "link_preview_options"}:
        return False
    if "link_preview_options" in sent and sent["link_preview_options"] != {"is_disabled": True}:
        return False
    if "entities" not in sent:
        return True
    commands = [dict(type="bot_command", offset=len(text[:m.start()].encode("utf-16-le")) // 2, length=4)
                for m in re.finditer("/new", text)]
    return sent["entities"] == commands and all(
        type(e["offset"]) is int and type(e["length"]) is int for e in sent["entities"])


class ProtectedSend:
    def __init__(self, api, owner, bot):
        self.api, self.owner, self.bot = api, owner, bot
        self.last = 0

    async def __call__(self, text, *, keyboard=None, after=None):
        if not 0 < len(text) <= MESSAGE_LIMIT:
            raise ValueError("Invalid message")
        try:
            async with asyncio.timeout(10):
                data = dict(chat_id=self.owner, text=text, protect_content=True,
                            link_preview_options={"is_disabled": True})
                if keyboard:
                    data["reply_markup"] = keyboard
                sent = await self.api("sendMessage", data)
            chat, mid = sent["chat"], sent["message_id"]
            if after is not None and (mid <= after or not fixed_receipt(sent, text)):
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
