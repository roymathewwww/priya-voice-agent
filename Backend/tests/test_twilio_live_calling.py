"""Live Twilio calling: everything that can be verified without a Twilio account.

A fake Twilio client stands in for the SDK, so these tests never place real
calls or need credentials.
"""

import asyncio
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from db import db_manager
from telephony import twilio_service
from telephony.dial_policy import CallingWindow, DialSettings, load_calling_window
from telephony.phone_utils import mask_phone, normalize_e164

LIVE_ENV = {
    "TWILIO_ACCOUNT_SID": "AC" + "1" * 32,
    "TWILIO_AUTH_TOKEN": "test-auth-token",
    "WEBHOOK_BASE_URL": "https://voice.example.com",
    "TWILIO_MACHINE_DETECTION": "",
    "CALLING_WINDOW_ENFORCED": "false",
    "FEATURE_TELEPHONY_TENANT_NUMBERS": "true",
}
NO_TWILIO_ENV = {
    "TWILIO_ACCOUNT_SID": "",
    "TWILIO_AUTH_TOKEN": "",
    "TWILIO_API_KEY_SID": "",
    "TWILIO_API_KEY_SECRET": "",
    "WEBHOOK_BASE_URL": "",
}


# ── Reference μ-law implementation (the previous per-sample loop) ─────────────

_REF_TABLE = [0, 0, 1, 1] + [2] * 4 + [3] * 8 + [4] * 16 + [5] * 32 + [6] * 64 + [7] * 128


def _ref_encode(sample: int) -> int:
    sign = 0x80 if sample < 0 else 0
    if sign:
        sample = -sample
    sample = min(sample, 32635) + 0x84
    exponent = _REF_TABLE[sample >> 7]
    mantissa = (sample >> (exponent + 3)) & 0x0F
    return ~(sign | (exponent << 4) | mantissa) & 0xFF


def _ref_decode(byte: int) -> int:
    byte = ~byte & 0xFF
    sign, exponent, mantissa = byte & 0x80, (byte >> 4) & 0x07, byte & 0x0F
    sample = (mantissa << (exponent + 3)) + (0x21 << exponent) - 33
    return -sample if sign else sample


# ── Fake Twilio SDK ───────────────────────────────────────────────────────────

class _FakeCalls:
    def __init__(self, client):
        self.client = client

    def create(self, **kwargs):
        self.client.created.append(kwargs)
        return SimpleNamespace(sid=f"CA{len(self.client.created):032d}", status="queued")

    def __call__(self, sid):
        client = self.client

        class _Call:
            def update(self, **kwargs):
                client.updates.append((sid, kwargs))
                return SimpleNamespace(sid=sid)

            def fetch(self):
                return SimpleNamespace(sid=sid, status="in-progress", duration=None, price=None,
                                       price_unit="USD", answered_by=None, direction="outbound-api",
                                       start_time=None, end_time=None)

        return _Call()


class FakeTwilioClient:
    def __init__(self):
        self.created = []
        self.updates = []
        self.calls = _FakeCalls(self)
        account = SimpleNamespace(status="active", type="Full", friendly_name="Test account")
        self.api = SimpleNamespace(v2010=SimpleNamespace(accounts=lambda sid: SimpleNamespace(fetch=lambda: account)))


class PhoneNumberTest(unittest.TestCase):
    def test_indian_local_formats_become_e164(self):
        for raw in ("9876543210", "09876543210", "+91 98765 43210", "919876543210", "0091-98765-43210", "98765 43210"):
            self.assertEqual(normalize_e164(raw, "IN"), "+919876543210", raw)

    def test_indian_number_starting_with_91_is_not_mistaken_for_country_code(self):
        self.assertEqual(normalize_e164("9123456789", "IN"), "+919123456789")

    def test_other_countries_and_invalid_input(self):
        self.assertEqual(normalize_e164("+1 (415) 555-0100"), "+14155550100")
        self.assertEqual(normalize_e164("4155550100", "US"), "+14155550100")
        self.assertEqual(normalize_e164("1 415 555 0100", "US"), "+14155550100")
        for raw in ("", "12345", "abc", "+12", None):
            self.assertIsNone(normalize_e164(raw, "IN"), raw)
        self.assertEqual(mask_phone("+919876543210"), "****3210")


class AudioCodecTest(unittest.TestCase):
    def test_vectorised_ulaw_matches_reference_loop(self):
        from telephony.twilio_handler import pcm16_to_ulaw, ulaw_to_pcm16

        samples = np.arange(-32767, 32768, 7, dtype=np.int16)
        encoded = pcm16_to_ulaw(samples.tobytes())
        self.assertEqual(list(encoded), [_ref_encode(int(s)) for s in samples])

        all_bytes = bytes(range(256))
        decoded = np.frombuffer(ulaw_to_pcm16(all_bytes), dtype=np.int16)
        self.assertEqual(list(decoded), [_ref_decode(b) for b in all_bytes])

    def test_streaming_downsampler_is_seamless_across_chunks(self):
        from telephony.twilio_handler import _Downsampler

        t = np.arange(24000) / 24000.0
        tone = (8000 * np.sin(2 * np.pi * 440 * t)).astype(np.int16)
        whole = _Downsampler(24000, 8000).process(tone.tobytes())
        chunked_sampler = _Downsampler(24000, 8000)
        pieces, start = [], 0
        for size in (1000, 2047, 3, 4800, 5000, 11150):
            pieces.append(chunked_sampler.process(tone[start:start + size].tobytes()))
            start += size
        self.assertEqual(b"".join(pieces), whole)
        self.assertEqual(len(whole) // 2, 8000)


class PolicyTest(unittest.TestCase):
    def test_calling_window_in_india_time(self):
        window = CallingWindow(enforced=True, start=datetime(2026, 1, 1, 9).time(), end=datetime(2026, 1, 1, 21).time(), timezone_name="Asia/Kolkata")
        ten_am_ist = datetime(2026, 10, 7, 4, 30, tzinfo=timezone.utc)   # 10:00 IST
        ten_pm_ist = datetime(2026, 10, 7, 16, 30, tzinfo=timezone.utc)  # 22:00 IST
        self.assertTrue(window.is_open(ten_am_ist))
        self.assertFalse(window.is_open(ten_pm_ist))
        self.assertEqual(window.seconds_until_open(ten_pm_ist), 11 * 3600)

    def test_calling_window_env_and_overnight(self):
        with patch.dict(os.environ, {"CALLING_WINDOW": "22:00-06:00", "CALLING_TIMEZONE": "+05:30", "CALLING_WINDOW_ENFORCED": "true"}):
            window = load_calling_window()
        self.assertTrue(window.is_open(datetime(2026, 10, 7, 17, 30, tzinfo=timezone.utc)))  # 23:00
        self.assertFalse(window.is_open(datetime(2026, 10, 7, 6, 30, tzinfo=timezone.utc)))  # 12:00
        with patch.dict(os.environ, {"CALLING_WINDOW_ENFORCED": "false"}):
            self.assertTrue(load_calling_window().is_open(datetime(2026, 10, 7, 20, 0, tzinfo=timezone.utc)))

    def test_dial_settings_are_bounded(self):
        settings = DialSettings.from_dict({"maxConcurrentCalls": 99, "retries": -4, "callerNumberId": "num-1"})
        self.assertEqual(settings.max_concurrent_calls, 10)
        self.assertEqual(settings.retries, 0)
        self.assertEqual(settings.to_dict()["callerNumberId"], "num-1")


class TwilioServiceTest(unittest.TestCase):
    def setUp(self):
        twilio_service.reset_client_cache()
        self.fake = FakeTwilioClient()
        self.client_patch = patch.object(twilio_service, "_make_client", lambda cfg: self.fake)
        self.client_patch.start()

    def tearDown(self):
        self.client_patch.stop()
        twilio_service.reset_client_cache()

    def test_config_reports_what_is_missing(self):
        with patch.dict(os.environ, NO_TWILIO_ENV):
            cfg = twilio_service.load_config()
            self.assertFalse(cfg.configured)
            self.assertFalse(cfg.webhook_public)
            with self.assertRaises(twilio_service.TwilioNotConfigured):
                twilio_service.get_client(cfg)
        with patch.dict(os.environ, {**LIVE_ENV, "WEBHOOK_BASE_URL": "http://localhost:8000"}):
            self.assertFalse(twilio_service.load_config().webhook_public)

    def test_create_call_sets_webhooks_limits_and_rate(self):
        with patch.dict(os.environ, {**LIVE_ENV, "TWILIO_MACHINE_DETECTION": "enable", "TWILIO_CALLS_PER_SECOND": "30"}):
            result = asyncio.run(twilio_service.create_call(to="+919876543210", from_="+14155550100", call_id="abc123", time_limit=300))
        params = self.fake.created[0]
        self.assertEqual(result["status"], "queued")
        self.assertEqual(params["url"], "https://voice.example.com/telephony/twiml/abc123")
        self.assertEqual(params["status_callback"], "https://voice.example.com/telephony/twilio/status/abc123")
        self.assertIn("completed", params["status_callback_event"])
        self.assertEqual(params["time_limit"], 300)
        self.assertEqual(params["machine_detection"], "Enable")
        self.assertEqual(params["async_amd_status_callback"], "https://voice.example.com/telephony/twilio/amd/abc123")

    def test_create_call_refuses_a_private_webhook(self):
        with patch.dict(os.environ, {**LIVE_ENV, "WEBHOOK_BASE_URL": "http://localhost:8000"}):
            with self.assertRaises(twilio_service.TwilioError) as ctx:
                asyncio.run(twilio_service.create_call(to="+919876543210", from_="+14155550100", call_id="x"))
        self.assertIn("WEBHOOK_BASE_URL", ctx.exception.friendly)
        self.assertEqual(self.fake.created, [])

    def test_twilio_errors_become_plain_language(self):
        from twilio.base.exceptions import TwilioRestException

        def boom(**kwargs):
            raise TwilioRestException(400, "/Calls", "Permission to call +91... has not been enabled", code=21215)

        self.fake.calls.create = boom
        with patch.dict(os.environ, {**LIVE_ENV, "TWILIO_CALLS_PER_SECOND": "30"}):
            with self.assertRaises(twilio_service.TwilioError) as ctx:
                asyncio.run(twilio_service.create_call(to="+919876543210", from_="+14155550100", call_id="x"))
        self.assertEqual(ctx.exception.code, 21215)
        self.assertIn("geo permissions", ctx.exception.friendly)

    def test_webhook_signature_validation(self):
        from twilio.request_validator import RequestValidator

        params = {"CallSid": "CA1", "CallStatus": "busy"}
        url = "https://voice.example.com/telephony/twilio/status/abc"
        signature = RequestValidator("test-auth-token").compute_signature(url, params)
        with patch.dict(os.environ, LIVE_ENV):
            self.assertTrue(twilio_service.validate_webhook("/telephony/twilio/status/abc", params, signature))
            self.assertFalse(twilio_service.validate_webhook("/telephony/twilio/status/abc", {**params, "CallStatus": "completed"}, signature))
            self.assertFalse(twilio_service.validate_webhook("/telephony/twilio/status/abc", params, None))
        with patch.dict(os.environ, {**LIVE_ENV, "TWILIO_VALIDATE_SIGNATURES": "false"}):
            self.assertTrue(twilio_service.validate_webhook("/telephony/twilio/status/abc", params, None))

    def test_twiml_uses_parameters_not_a_query_string(self):
        from telephony.twilio_handler import build_twiml

        twiml = build_twiml("wss://voice.example.com/telephony/stream/abc", {"callId": "abc", "clientId": 'a"b', "empty": ""})
        self.assertIn('<Stream url="wss://voice.example.com/telephony/stream/abc">', twiml)
        self.assertIn('<Parameter name="clientId" value="a&quot;b"/>', twiml)
        self.assertNotIn("empty", twiml)
        self.assertNotIn("?", twiml.split("<Stream", 1)[1].split(">", 1)[0])


class _DatabaseTestCase(unittest.TestCase):
    def setUp(self):
        self._original_db_path = db_manager.DB_PATH
        self._tmp = tempfile.TemporaryDirectory()
        db_manager.DB_PATH = Path(self._tmp.name) / "platform.db"
        db_manager._init_schema()
        self.db = db_manager.DatabaseManager()
        asyncio.run(self.db.create_client("acme", {"name": "Acme Realty", "email": "ops@acme.example", "plan": "assigned"}))
        twilio_service.reset_client_cache()
        self.fake = FakeTwilioClient()
        self._patches = [patch.object(twilio_service, "_make_client", lambda cfg: self.fake)]
        for item in self._patches:
            item.start()

    def tearDown(self):
        for item in self._patches:
            item.stop()
        twilio_service.reset_client_cache()
        db_manager.DB_PATH = self._original_db_path
        self._tmp.cleanup()

    def add_company_number(self, phone="+14155550100"):
        number = asyncio.run(self.db.add_phone_number({"phone": phone, "sid": "PN1", "provider": "twilio", "client_id": None}))
        asyncio.run(self.db.upsert_phone_number_route(number_id=number["id"], client_id="acme", metadata={"source": "test"}))
        return number


class WebhookEndpointTest(_DatabaseTestCase):
    def setUp(self):
        super().setUp()
        import main
        from fastapi.testclient import TestClient
        from ws_hub import call_registry

        self.main = main
        self.registry = call_registry
        self.client = TestClient(main.app)

    def _signed_post(self, path, form):
        from twilio.request_validator import RequestValidator

        signature = RequestValidator(LIVE_ENV["TWILIO_AUTH_TOKEN"]).compute_signature(LIVE_ENV["WEBHOOK_BASE_URL"] + path, form)
        return self.client.post(path, data=form, headers={"X-Twilio-Signature": signature})

    def test_outbound_twiml_streams_even_with_tenant_numbers_enabled(self):
        # Regression: the old handler looked up "To" (the lead's number) and returned 403.
        self.registry.register("call-1", {"call_id": "call-1", "campaign_id": "camp", "client_id": "acme"})
        try:
            with patch.dict(os.environ, LIVE_ENV):
                response = self._signed_post("/telephony/twiml/call-1", {"CallSid": "CA9", "To": "+919876543210", "From": "+14155550100"})
            self.assertEqual(response.status_code, 200)
            self.assertIn('<Stream url="wss://voice.example.com/telephony/stream/call-1">', response.text)
            self.assertIn('<Parameter name="clientId" value="acme"/>', response.text)
            self.assertEqual(self.registry.get("call-1")["call_sid"], "CA9")
        finally:
            self.registry.clear("call-1")

    def test_unknown_call_hangs_up_and_bad_signature_is_rejected(self):
        with patch.dict(os.environ, LIVE_ENV):
            response = self._signed_post("/telephony/twiml/nope", {"CallSid": "CA1"})
            self.assertIn("<Hangup/>", response.text)
            forged = self.client.post("/telephony/twilio/status/nope", data={"CallStatus": "completed"}, headers={"X-Twilio-Signature": "forged"})
            self.assertEqual(forged.status_code, 403)

    def test_busy_status_records_outcome_and_wakes_the_dialer(self):
        asyncio.run(self.db.upsert_campaign("camp", {"name": "Camp", "status": "Active", "client_id": "acme", "telephony_provider": "twilio"}))
        asyncio.run(self.db.create_telephony_call({"id": "call-2", "client_id": "acme", "campaign_id": "camp", "to_number": "+919876543210", "lead_name": "Riya"}))
        self.registry.register("call-2", {
            "call_id": "call-2", "campaign_id": "camp", "client_id": "acme", "lead_uid": "camp_9876543210",
            "lead_name": "Riya", "lead_phone": "9876543210", "awaited": True,
        })
        try:
            with patch.dict(os.environ, LIVE_ENV):
                ringing = self._signed_post("/telephony/twilio/status/call-2", {"CallSid": "CA2", "CallStatus": "ringing"})
                busy = self._signed_post("/telephony/twilio/status/call-2", {"CallSid": "CA2", "CallStatus": "busy", "CallDuration": "0"})
            self.assertEqual((ringing.status_code, busy.status_code), (204, 204))
            call = asyncio.run(self.db.get_telephony_call("call-2"))
            self.assertEqual((call["status"], call["outcome"], call["call_sid"]), ("busy", "busy", "CA2"))
            results = asyncio.run(self.db.get_results_for_campaign("camp"))
            self.assertEqual([r["status"] for r in results], ["Busy"])
            self.assertEqual(self.registry.get("call-2")["final_status"], "busy")
        finally:
            self.registry.clear("call-2")

    def test_campaign_start_refuses_twilio_until_ready(self):
        asyncio.run(self.db.upsert_campaign("camp-live", {"name": "Live", "status": "Pending", "client_id": "acme", "telephony_provider": "twilio"}))
        with patch.dict(os.environ, NO_TWILIO_ENV):
            response = self.client.post("/api/campaigns/start", json={"campaignId": "camp-live", "agentId": "default", "telephonyProvider": "twilio", "clientId": "acme"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("Twilio isn't connected yet", response.json()["detail"])
        self.assertIn("WEBHOOK_BASE_URL", response.json()["detail"])
        self.assertEqual(asyncio.run(self.db.get_campaign("camp-live"))["status"], "Pending")

    def test_status_endpoint_lists_blockers_without_secrets(self):
        with patch.dict(os.environ, NO_TWILIO_ENV):
            status = self.client.get("/api/telephony/status?clientId=acme").json()
        self.assertFalse(status["configured"])
        self.assertIn("credentials_missing", status["blockers"])
        self.assertIn("webhook_not_public", status["blockers"])
        self.assertFalse(status["client"]["ready"])
        self.add_company_number()
        with patch.dict(os.environ, LIVE_ENV):
            status = self.client.get("/api/telephony/status?clientId=acme").json()
        self.assertTrue(status["ready_for_live_calls"])
        self.assertTrue(status["client"]["ready"])
        self.assertEqual(status["account"]["type"], "Full")
        self.assertNotIn("test-auth-token", json.dumps(status))


class DialerTest(_DatabaseTestCase):
    def test_campaign_dials_with_concurrency_retries_and_outcomes(self):
        from telephony import dialer
        from ws_hub import call_registry

        self.add_company_number()
        asyncio.run(self.db.upsert_campaign("camp-d", {"name": "Dialer", "status": "Active", "client_id": "acme", "telephony_provider": "twilio"}))
        asyncio.run(self.db.upsert_leads("camp-d", [
            {"name": "Asha", "phone": "9876543210"},      # no answer, then answered on retry
            {"name": "Ben", "phone": "+1 415 555 0199"},  # busy twice
            {"name": "Cal", "phone": "12345"},           # not a phone number
        ]))
        plan = {"+919876543210": ["no-answer", "completed"], "+14155550199": ["busy", "busy"]}
        live = {"now": 0, "max": 0}

        async def fake_create_call(*, to, from_, call_id, time_limit=None, cfg=None):
            live["now"] += 1
            live["max"] = max(live["max"], live["now"])
            status = plan[to].pop(0)

            async def finish():
                await asyncio.sleep(0.05)
                if status == "completed":  # what the stream handler does for an answered call
                    call_registry.update(call_id, stream_started=True, result_persisted=True)
                live["now"] -= 1
                await dialer.apply_call_status(call_id, {"CallSid": f"CA-{call_id}", "CallStatus": status, "CallDuration": "42" if status == "completed" else "0"})

            asyncio.get_running_loop().create_task(finish())
            return {"call_sid": f"CA-{call_id}", "status": "queued"}

        settings = DialSettings(max_concurrent_calls=2, retries=1, retry_delay_s=0)
        with patch.dict(os.environ, LIVE_ENV), \
             patch.object(twilio_service, "create_call", fake_create_call), \
             patch.object(dialer.DialSettings, "from_dict", classmethod(lambda cls, data=None: settings)):
            asyncio.run(dialer.run_twilio_campaign("camp-d", "default", "acme", resolve_schema=lambda agent: "Updated_Real_Estate_Agent.json"))

        campaign = asyncio.run(self.db.get_campaign("camp-d"))
        calls = asyncio.run(self.db.list_telephony_calls(campaign_id="camp-d"))
        results = asyncio.run(self.db.get_results_for_campaign("camp-d"))
        self.assertEqual(campaign["status"], "Done")
        self.assertEqual(len(calls), 4)
        self.assertLessEqual(live["max"], 2)
        self.assertEqual(sorted(r["status"] for r in results), ["Busy", "Invalid number"])
        self.assertEqual(sorted(c["outcome"] for c in calls), ["busy", "busy", "completed", "no_answer"])
        self.assertTrue(all(c["from_number"] == "+14155550100" for c in calls))

    def test_campaign_without_a_company_number_fails_clearly(self):
        from telephony import dialer

        asyncio.run(self.db.upsert_campaign("camp-x", {"name": "No number", "status": "Active", "client_id": "acme", "telephony_provider": "twilio"}))
        asyncio.run(self.db.upsert_leads("camp-x", [{"name": "Asha", "phone": "9876543210"}]))
        with patch.dict(os.environ, LIVE_ENV):
            problems, caller = asyncio.run(dialer.preflight(client_id="acme"))
            asyncio.run(dialer.run_twilio_campaign("camp-x", "default", "acme", resolve_schema=lambda agent: "x.json"))
        self.assertIsNone(caller)
        self.assertIn("no Twilio phone number", problems[0])
        self.assertEqual(asyncio.run(self.db.get_campaign("camp-x"))["status"], "Failed")
        self.assertEqual(self.fake.created, [])


class TwilioSinkTest(unittest.TestCase):
    def test_media_uses_stream_sid_barge_in_clears_and_hangup_waits_for_mark(self):
        from pipecat.frames.frames import AudioRawFrame, EndFrame
        from pipecat.processors.frame_processor import FrameDirection

        from flows.runtime import BargeInFrame
        from telephony.twilio_handler import TwilioSink

        class FakeSocket:
            def __init__(self):
                self.sent, self.closed = [], False

            async def send_text(self, text):
                self.sent.append(json.loads(text))

            async def close(self, code=1000):
                self.closed = True

        async def scenario():
            ws = FakeSocket()
            sink = TwilioSink(ws)
            audio = AudioRawFrame(audio=np.zeros(2400, dtype=np.int16).tobytes(), sample_rate=24000, num_channels=1)
            await sink.process_frame(audio, FrameDirection.DOWNSTREAM)
            self.assertEqual(ws.sent, [])  # held until Twilio's "start" event
            await sink.set_stream_sid("MZ123")
            self.assertEqual(ws.sent[0]["event"], "media")
            self.assertEqual(ws.sent[0]["streamSid"], "MZ123")

            await sink.process_frame(BargeInFrame(gen_id=0), FrameDirection.DOWNSTREAM)
            self.assertEqual(ws.sent[-1], {"event": "clear", "streamSid": "MZ123"})

            sink.last_audio_sent_at = 0  # nothing still streaming out of TTS
            await sink.process_frame(EndFrame(), FrameDirection.DOWNSTREAM)
            for _ in range(50):
                if ws.sent[-1].get("event") == "mark":
                    break
                await asyncio.sleep(0.01)
            mark = ws.sent[-1]["mark"]["name"]
            self.assertFalse(ws.closed)
            sink.on_mark(mark)  # Twilio confirms the goodbye was played
            for _ in range(50):
                if ws.closed:
                    break
                await asyncio.sleep(0.01)
            self.assertTrue(ws.closed)

        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()
