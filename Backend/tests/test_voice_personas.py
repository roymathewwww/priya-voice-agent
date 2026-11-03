import unittest
import os
import sys
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from tts import tts_edge
from tts import cloud_tts_client
from tts import tts_cartesia
from tts import tts_sarvam
from tts import tts_smallest
from tts import provider
from flows.runtime import RealEstateTTSProcessor, VoiceTurnState


class VoicePersonasTest(unittest.TestCase):
    def test_tts_processor_agent_id_propagation(self):
        turn_state = VoiceTurnState()
        tts = RealEstateTTSProcessor(turn_state=turn_state, agent_id="charon_agent")
        self.assertEqual(tts.agent_id, "charon_agent")

    def test_edge_tts_all_english_personas_use_india_locale(self):
        male_personas = [
            "Puck", "Charon", "Fenrir", "Mark", "Terrence", "Devansh",
            "Dhruv", "Karan", "Arjun", "Shubh", "Aditya", "Local_Male",
        ]
        female_personas = [
            "Kore", "Aoede", "Jessica", "Olivia", "Shreya", "Ishita",
            "Anika", "Divya", "Priya", "Neha", "Local_Female",
        ]

        for persona in male_personas:
            voice, _, _ = tts_edge._resolve_voice_params("en", custom_voice=persona)
            self.assertEqual(voice, "en-IN-PrabhatNeural", persona)

        for persona in female_personas:
            voice, _, _ = tts_edge._resolve_voice_params("en", custom_voice=persona)
            self.assertIn(
                voice,
                {"en-IN-NeerjaNeural", "en-IN-NeerjaExpressiveNeural"},
                persona,
            )

        # Old explicit foreign voices are also coerced at the final fallback.
        self.assertEqual(
            tts_edge._resolve_voice_params("en", custom_voice="en-US-GuyNeural")[0],
            "en-IN-PrabhatNeural",
        )
        self.assertEqual(
            tts_edge._resolve_voice_params("en", custom_voice="en-US-JennyNeural")[0],
            "en-IN-NeerjaExpressiveNeural",
        )

    def test_edge_personas_keep_moderate_distinct_prosody(self):
        charon = tts_edge._resolve_voice_params("en", custom_voice="Charon")
        fenrir = tts_edge._resolve_voice_params("en", custom_voice="Fenrir")
        puck = tts_edge._resolve_voice_params("en", custom_voice="Puck")

        self.assertNotEqual(charon[1:], fenrir[1:])
        self.assertNotEqual(charon[1:], puck[1:])
        for _, pitch, rate in (charon, fenrir, puck):
            self.assertLessEqual(abs(int(pitch.removesuffix("Hz"))), 5)
            self.assertLessEqual(abs(int(rate.removesuffix("%"))), 6)

    def test_edge_tts_hindi_marathi_persona_genders(self):
        # Male in Hindi
        hi_male_voice, hi_male_pitch, _ = tts_edge._resolve_voice_params(
            preferred_language="hi", custom_voice="Charon"
        )
        self.assertEqual(hi_male_voice, "hi-IN-MadhurNeural")
        self.assertLessEqual(abs(int(hi_male_pitch.removesuffix("Hz"))), 5)

        # Female in Hindi
        hi_fem_voice, _, _ = tts_edge._resolve_voice_params(
            preferred_language="hi", custom_voice="Kore"
        )
        self.assertEqual(hi_fem_voice, "hi-IN-SwaraNeural")

        # Male in Marathi
        mr_male_voice, _, _ = tts_edge._resolve_voice_params(
            preferred_language="mr", custom_voice="Fenrir"
        )
        self.assertEqual(mr_male_voice, "mr-IN-ManoharNeural")

        # Female in Marathi
        mr_fem_voice, _, _ = tts_edge._resolve_voice_params(
            preferred_language="mr", custom_voice="Kore"
        )
        self.assertEqual(mr_fem_voice, "mr-IN-AarohiNeural")

    def test_cartesia_voice_persona_gender_separation(self):
        indian_english_male = "1259b7e3-cb8a-43df-9446-30971a46b8b0"
        indian_english_female = "3b554273-4299-48b9-9aaf-eefd438e3941"

        for male_name in ["charon", "fenrir", "puck", "shubh", "devansh", "aditya", "arjun"]:
            vid = cloud_tts_client._resolve_cartesia_voice_id("en", custom_voice=male_name)
            self.assertEqual(vid, indian_english_male, male_name)

        for fem_name in ["kore", "shreya", "ishita", "anika", "neha", "priya"]:
            vid = cloud_tts_client._resolve_cartesia_voice_id("en", custom_voice=fem_name)
            self.assertEqual(vid, indian_english_female, fem_name)

        self.assertEqual(
            cloud_tts_client._resolve_cartesia_voice_id("hi", custom_voice="puck"),
            "fd2ada67-c2d9-4afe-b474-6386b87d8fc3",
        )
        self.assertEqual(
            cloud_tts_client._resolve_cartesia_voice_id("mr", custom_voice="kore"),
            "5c32dce6-936a-4892-b131-bafe474afe5f",
        )
        self.assertEqual(tts_cartesia._voice_for("en", "Charon"), indian_english_male)

    def test_cartesia_rejects_non_indian_voice_overrides(self):
        foreign_voice_id = "00000000-0000-0000-0000-000000000000"
        with patch.dict(os.environ, {"CARTESIA_VOICE_ID_EN": foreign_voice_id}):
            self.assertEqual(
                cloud_tts_client._resolve_cartesia_voice_id(
                    "en", voice_id=foreign_voice_id, custom_voice="kore"
                ),
                "3b554273-4299-48b9-9aaf-eefd438e3941",
            )

    def test_sarvam_speaker_gender_separation(self):
        self.assertEqual(tts_sarvam._resolve_speaker("shubh"), "shubh")
        self.assertEqual(tts_sarvam._resolve_speaker("aditya"), "aditya")
        self.assertEqual(tts_sarvam._resolve_speaker("charon"), "aditya")
        self.assertEqual(tts_sarvam._resolve_speaker("shreya"), "shreya")
        self.assertEqual(tts_sarvam._resolve_speaker("ishita"), "ishita")
        self.assertEqual(tts_sarvam._resolve_speaker("neha"), "neha")
        self.assertEqual(tts_sarvam._resolve_speaker("karan"), "rohan")

    def test_smallest_speaker_gender_separation(self):
        self.assertEqual(tts_smallest._resolve_speaker("devansh"), "devansh")
        self.assertIn(tts_smallest._resolve_speaker("charon"), tts_smallest.SMALLEST_MALE_VOICES)
        self.assertIn(tts_smallest._resolve_speaker("puck"), tts_smallest.SMALLEST_MALE_VOICES)
        self.assertEqual(tts_smallest._resolve_speaker("anika"), "anika")
        self.assertIn(tts_smallest._resolve_speaker("kore"), tts_smallest.SMALLEST_FEMALE_VOICES)

    def test_fake_s2s_provider_values_use_native_indian_tts(self):
        for legacy_provider in ("gemini", "ultravox", "local_pytorch"):
            self.assertEqual(provider._normalize_provider(legacy_provider), "sarvam")


if __name__ == "__main__":
    unittest.main()
