import asyncio
from typing import Optional

import anthropic
from google import genai
import openai

from ..config import settings

_PLACEHOLDER_MARKERS = ("your-", "your_", "replace", "change-me", "xxx", "<")


def _real_key(value: Optional[str]) -> Optional[str]:
    """Treat empty/placeholder env values as 'not configured'."""
    if not value:
        return None
    v = value.strip()
    if not v or v.lower().startswith(_PLACEHOLDER_MARKERS):
        return None
    return v

# Provider preference order — first configured provider is tried first,
# remaining configured providers act as fallbacks if a call fails.
_PROVIDER_ORDER = ["gemini", "anthropic", "openai"]

_DEFAULT_MODELS = {
    "gemini": "gemini-1.5-flash",
    "anthropic": "claude-3-5-haiku-latest",
    "openai": "gpt-4o-mini",
}


class LLMClient:
    """Multi-provider LLM client with automatic failover.

    Each provider is only used when its API key is configured. Chat calls go
    through `_chat_provider`, which walks the configured providers in order so
    a single broken key doesn't take down the whole service.
    """

    def __init__(self):
        self.providers: list[str] = []

        gemini_key = _real_key(settings.gemini_api_key)
        if gemini_key:
            self.gemini_client = genai.Client(api_key=gemini_key)
            self.providers.append("gemini")

        anthropic_key = _real_key(settings.anthropic_api_key)
        if anthropic_key:
            self.anthropic = anthropic.Anthropic(
                api_key=anthropic_key,
                timeout=60.0,
                max_retries=2,
            )
            self.providers.append("anthropic")

        openai_key = _real_key(settings.openai_api_key)
        if openai_key:
            self.openai_client = openai.OpenAI(
                api_key=openai_key,
                timeout=60.0,
                max_retries=2,
            )
            self.providers.append("openai")

        if not self.providers:
            raise RuntimeError(
                "No LLM provider API key configured. "
                "Set at least one of: GEMINI_API_KEY, ANTHROPIC_API_KEY, or OPENAI_API_KEY."
            )

        self.provider = self.providers[0]

    # ------------------------------------------------------------------ #
    # Public API                                                           #
    # ------------------------------------------------------------------ #

    async def chat(
        self,
        message: str,
        history: Optional[list[dict]] = None,
        system_prompt: Optional[str] = None,
    ) -> dict:
        """Agent chat. Returns {"reply": str, "provider": str}."""
        messages = self._normalize_history(history)
        messages.append({"role": "user", "content": message})
        reply, provider = await self._chat_with_failover(messages, system_prompt)
        return {"reply": reply, "provider": provider}

    async def generate_proposal(self, requirements: str) -> str:
        prompt = (
            "Write a detailed business proposal based on the following "
            f"requirements:\n\n{requirements}"
        )
        return await self._generate(prompt)

    async def audit_website(self, scraped_data: dict) -> dict:
        prompt = (
            "Audit the following website data and return a JSON object with "
            "'score' (0-100), 'findings' (dict), and 'recommendations' (list "
            f"of dicts with 'title' and 'priority'). Data:\n\n{scraped_data}"
        )
        response = await self._generate(prompt)
        return self._parse_json(response, {"score": 50, "findings": {}, "recommendations": []})

    async def write_email(self, context: str, tone: str) -> dict:
        prompt = (
            f"Write an email based on this context:\n{context}\n\nTone: {tone}\n\n"
            "Return JSON with 'subject' and 'body' fields."
        )
        response = await self._generate(prompt)
        return self._parse_json(response, {"subject": "Email Subject", "body": response})

    async def summarize_meeting(self, transcript: str) -> dict:
        prompt = (
            "Summarize the following meeting transcript. Return JSON with "
            "'summary' (string) and 'actionItems' (list of dicts with 'task', "
            f"'assignee', 'dueDate').\n\nTranscript:\n{transcript}"
        )
        response = await self._generate(prompt)
        return self._parse_json(response, {"summary": response, "actionItems": []})

    # ------------------------------------------------------------------ #
    # Internals                                                            #
    # ------------------------------------------------------------------ #

    @staticmethod
    def _normalize_history(history: Optional[list]) -> list[dict]:
        """Accept dicts or plain strings; keep only valid user/assistant turns."""
        messages: list[dict] = []
        if not history:
            return messages
        for item in history[-20:]:  # bound context window
            if isinstance(item, dict):
                role = item.get("role")
                content = item.get("content")
            elif isinstance(item, str):
                role, content = "user", item
            else:
                continue
            if role in ("user", "assistant") and isinstance(content, str) and content.strip():
                messages.append({"role": role, "content": content})
        return messages

    async def _chat_with_failover(
        self, messages: list[dict], system_prompt: Optional[str]
    ) -> tuple[str, str]:
        errors: list[str] = []
        for provider in self.providers:
            try:
                reply = await asyncio.to_thread(
                    self._chat_provider, provider, messages, system_prompt
                )
                return reply, provider
            except Exception as exc:  # noqa: BLE001 - failover must catch all
                errors.append(f"{provider}: {exc}")
        raise RuntimeError(f"All LLM providers failed. {' | '.join(errors)}")

    def _chat_provider(
        self, provider: str, messages: list[dict], system_prompt: Optional[str]
    ) -> str:
        system = system_prompt or settings.agent_system_prompt or None

        if provider == "gemini":
            # Gemini history uses 'model' instead of 'assistant'.
            contents = [
                {
                    "role": "model" if m["role"] == "assistant" else "user",
                    "parts": [{"text": m["content"]}],
                }
                for m in messages
            ]
            response = self.gemini_client.models.generate_content(
                model=_DEFAULT_MODELS["gemini"],
                contents=contents,
                config={
                    "system_instruction": system
                    or "You are a helpful assistant.",
                },
            )
            return response.text or ""

        if provider == "anthropic":
            api_messages = [
                {
                    "role": "assistant" if m["role"] == "assistant" else "user",
                    "content": m["content"],
                }
                for m in messages
            ]
            # Anthropic requires alternating roles starting with user; merge runs.
            api_messages = self._merge_roles(api_messages)
            kwargs = {
                "model": _DEFAULT_MODELS["anthropic"],
                "max_tokens": 2048,
                "messages": api_messages,
            }
            if system:
                kwargs["system"] = system
            response = self.anthropic.messages.create(**kwargs)
            return "".join(
                block.text for block in response.content if block.type == "text"
            )

        if provider == "openai":
            api_messages = [{"role": "system", "content": system or "You are a helpful assistant."}]
            api_messages += [
                {"role": m["role"], "content": m["content"]} for m in messages
            ]
            response = self.openai_client.chat.completions.create(
                model=_DEFAULT_MODELS["openai"],
                messages=api_messages,
                max_tokens=2048,
            )
            return response.choices[0].message.content or ""

        raise RuntimeError(f"Unknown LLM provider: {provider}")

    @staticmethod
    def _merge_roles(messages: list[dict]) -> list[dict]:
        """Anthropic requires strictly alternating user/assistant messages."""
        merged: list[dict] = []
        for m in messages:
            if merged and merged[-1]["role"] == m["role"]:
                merged[-1]["content"] += "\n\n" + m["content"]
            else:
                merged.append(dict(m))
        # Anthropic rejects a conversation ending on an assistant turn.
        while merged and merged[-1]["role"] == "assistant":
            merged.pop()
        if merged and merged[0]["role"] == "assistant":
            merged.pop(0)
        return merged or [{"role": "user", "content": "Hello"}]

    async def _generate(self, prompt: str) -> str:
        """Single-turn generation with the same failover behaviour as chat."""
        reply, _ = await self._chat_with_failover(
            [{"role": "user", "content": prompt}], None
        )
        return reply

    @staticmethod
    def _parse_json(response: str, fallback: dict) -> dict:
        import json
        import re

        try:
            match = re.search(r"\{.*\}", response, re.DOTALL)
            return json.loads(match.group(0) if match else response)
        except Exception:  # noqa: BLE001
            return fallback


class _LazyLLMClient:
    """Defers provider init until first use so the service boots even with
    missing/placeholder keys; the request then fails with a clear error."""

    _instance: Optional[LLMClient] = None

    def _get(self) -> LLMClient:
        if self._instance is None:
            self._instance = LLMClient()
        return self._instance

    def __getattr__(self, name: str):
        return getattr(self._get(), name)


llm_client = _LazyLLMClient()
