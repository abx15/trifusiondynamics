import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Provide placeholder env so config/embeddings import without real keys.
os.environ.setdefault("GEMINI_API_KEY", "")
os.environ.setdefault("OPENAI_API_KEY", "")
os.environ.setdefault("ANTHROPIC_API_KEY", "")
os.environ.setdefault("MONGODB_URL", "")
os.environ.setdefault("DATABASE_URL", "")

from app.services.knowledge import chunk_text  # noqa: E402
from app.services.agent import build_messages, AGENCYOS_SYSTEM_PROMPT  # noqa: E402
from app.services.llm_client import _real_key, _LazyLLMClient  # noqa: E402


class TestChunking(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(chunk_text(""), [])
        self.assertEqual(chunk_text("   \n\n  "), [])

    def test_short_text_single_chunk(self):
        self.assertEqual(chunk_text("hello world"), ["hello world"])

    def test_paragraphs_respected(self):
        text = "Para one.\n\nPara two.\n\nPara three."
        chunks = chunk_text(text)
        self.assertEqual(len(chunks), 1)

    def test_long_text_splits(self):
        para = "word " * 400  # ~2000 chars > CHUNK_SIZE
        chunks = chunk_text(para)
        self.assertGreater(len(chunks), 1)
        for c in chunks:
            self.assertLessEqual(len(c), 1200 + 200)  # chunk + overlap tolerance

    def test_overlap_preserves_context(self):
        text = ("a" * 1300) + "\n\n" + ("b" * 1300)
        chunks = chunk_text(text)
        self.assertGreaterEqual(len(chunks), 2)


class TestAgentPrompt(unittest.TestCase):
    def test_system_prompt_mentions_modules(self):
        for term in ["Helpdesk", "roles", "knowledge", "client", "tickets"]:
            self.assertIn(term.lower(), AGENCYOS_SYSTEM_PROMPT.lower())

    def test_build_messages_adds_user_context(self):
        history, system = build_messages(
            "hi", [], None, {"role": "admin", "orgName": "Acme"}
        )
        self.assertEqual(history, [])
        self.assertIn("admin", system)
        self.assertIn("Acme", system)

    def test_build_messages_returns_history_and_system(self):
        history_in = [
            {"role": "user", "content": "q1"},
            {"role": "assistant", "content": "a1"},
        ]
        history, system = build_messages("hi", history_in, None, None)
        self.assertEqual(history, history_in)
        self.assertIn("agencyos", system.lower())


class TestKeyFiltering(unittest.TestCase):
    def test_placeholder_filtered(self):
        for v in ["your-key", "YOUR_API_KEY", "replace-me", "change-me-in-production", "", None]:
            self.assertIsNone(_real_key(v))

    def test_real_key_kept(self):
        self.assertEqual(_real_key("sk-ant-abc123"), "sk-ant-abc123")
        self.assertEqual(_real_key("  AIzaSyRealKey  "), "AIzaSyRealKey")


class TestLazyClient(unittest.TestCase):
    def test_no_providers_raises_clear_error(self):
        client = _LazyLLMClient()
        client._instance = None
        # All env keys are placeholders → LLMClient() must raise RuntimeError
        with self.assertRaises(RuntimeError) as ctx:
            client.providers
        self.assertIn("No LLM provider", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
