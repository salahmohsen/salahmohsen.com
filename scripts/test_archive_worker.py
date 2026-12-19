import json
import unittest

from archive_worker import cycle, request_body, result, signed, subscription


class WorkerTest(unittest.TestCase):
    def test_one_reading_without_ticket_or_tools(self):
        key = "ab" * 32
        calls = []
        ticket = "private-ticket"

        def archive(command):
            calls.append(command)
            if command["action"] == "next":
                return {"ticket": ticket, "focus": {"body": "بداية."}, "claims": [], "context": []}
            return {"ok": True}

        def infer(payload):
            self.assertNotIn(ticket, json.dumps(payload))
            self.assertNotIn(key, json.dumps(payload))
            self.assertEqual(payload["model"], "gpt-6.3-astra")
            self.assertEqual(payload["reasoning"]["effort"], "high")
            self.assertNotIn("service_tier", payload)
            self.assertFalse(payload["store"])
            self.assertEqual(payload["tools"], [])
            return {"claimsToCreate": []}

        cycle(archive, infer)
        self.assertEqual(calls, [{"action": "next"}, {"action": "finish", "ticket": ticket,
                           "output": {"claimsToCreate": []}}])
        self.assertNotIn(key, json.dumps(signed(key, calls[0])))

    def test_idle_and_oversize(self):
        cycle(lambda command: {"idle": True}, self.fail)
        with self.assertRaises(ValueError):
            request_body({"focus": "x" * 40000})

    def test_reject_fallback(self):
        with self.assertRaises(ValueError):
            subscription({"provider": "openai", "auth_mode": "api_key"})
        with self.assertRaises(ValueError):
            subscription({"provider": "openai-codex", "auth_mode": "chatgpt",
                          "base_url": "https://example.org", "source": "hermes-auth-store"})

    def test_completed_stream_only(self):
        lines = [b'data: {"type":"response.output_text.delta","delta":"{}"}']
        with self.assertRaises(ValueError):
            result(lines)
        end = b'data: {"type":"response.completed","response":{"status":"completed"}}'
        self.assertEqual(result([*lines, end]), {})
        with self.assertRaises(ValueError):
            result([*lines, b'data: {"type":"response.failed"}', end])


if __name__ == "__main__":
    unittest.main()
