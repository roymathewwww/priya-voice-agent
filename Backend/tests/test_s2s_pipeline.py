"""
Unit tests for End-to-End Speech-to-Speech (S2S) Pipeline Engine & Voice Persona Modulation.
"""

import unittest
import asyncio
from s2s.s2s_engine import create_s2s_engine, GeminiMultimodalLiveS2S, S2SPipelineTask, apply_s2s_voice_persona


class S2SPipelineTest(unittest.IsolatedAsyncioTestCase):
    async def test_s2s_engine_creation(self):
        engine = create_s2s_engine("gemini", voice_persona="Puck")
        self.assertIsInstance(engine, GeminiMultimodalLiveS2S)
        self.assertEqual(engine.model_name, "gemini-2.0-flash-exp")
        self.assertEqual(engine.voice_persona, "Puck")

    async def test_s2s_audio_stream_processing(self):
        engine = create_s2s_engine("gemini", voice_persona="Kore")
        await engine.connect()
        self.assertTrue(engine.is_connected)

        # Send 1600 bytes of mock PCM audio input
        mock_input_audio = b"\x00\x01\x02\x03" * 400
        output_frames = []

        async for frame in engine.process_audio_stream(mock_input_audio):
            output_frames.append(frame)

        self.assertGreater(len(output_frames), 0)
        self.assertGreater(len(output_frames[0]), 0)
        self.assertIsInstance(output_frames[0], bytes)

        await engine.close()
        self.assertFalse(engine.is_connected)

    async def test_s2s_distinct_voice_personas(self):
        pcm_in = b"\x10\x00\x20\x00\x30\x00\x40\x00" * 100
        kore_out = apply_s2s_voice_persona(pcm_in, "Kore")
        charon_out = apply_s2s_voice_persona(pcm_in, "Charon")

        self.assertNotEqual(kore_out, charon_out, "Kore (Female) and Charon (Deep Male) must produce distinct voice audio")
        self.assertGreater(len(kore_out), 0)
        self.assertGreater(len(charon_out), 0)

    async def test_s2s_pipeline_task(self):
        class MockWebSocket:
            def __init__(self):
                self.sent_bytes = []
                self.sent_json = []

            async def send_bytes(self, data: bytes):
                self.sent_bytes.append(data)

            async def send_json(self, data: dict):
                self.sent_json.append(data)

        engine = create_s2s_engine("gemini", voice_persona="Charon")
        mock_ws = MockWebSocket()
        task = S2SPipelineTask(engine=engine, websocket=mock_ws)

        await task.start()
        self.assertTrue(task.is_running)

        mock_input_audio = b"\x01\x02\x03\x04" * 10
        await task.handle_user_audio_frame(mock_input_audio)

        self.assertGreater(len(mock_ws.sent_bytes), 0)
        self.assertGreater(len(mock_ws.sent_bytes[0]), 0)

        await task.stop()
        self.assertFalse(task.is_running)


if __name__ == "__main__":
    unittest.main()
