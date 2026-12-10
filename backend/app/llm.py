"""Minimal streaming client for a local LLM (Ollama or any OpenAI-compatible server)."""

import json
from collections.abc import AsyncIterator
from typing import Protocol

import httpx

from .config import Settings, settings

Message = dict[str, str]  # {"role": "system" | "user" | "assistant", "content": str}


class LLMError(RuntimeError):
    pass


class LLM(Protocol):
    def stream_chat(self, messages: list[Message]) -> AsyncIterator[str]: ...

    async def status(self) -> dict: ...


class LocalLLM:
    def __init__(self, cfg: Settings = settings):
        self.cfg = cfg
        self.base = cfg.llm_base_url.rstrip("/")

    async def stream_chat(self, messages: list[Message]) -> AsyncIterator[str]:
        if self.cfg.llm_provider == "openai":
            url = f"{self.base}/v1/chat/completions"
            body = {
                "model": self.cfg.llm_model,
                "messages": messages,
                "stream": True,
                "temperature": self.cfg.llm_temperature,
            }
        else:
            url = f"{self.base}/api/chat"
            body = {
                "model": self.cfg.llm_model,
                "messages": messages,
                "stream": True,
                "options": {"temperature": self.cfg.llm_temperature},
            }
        try:
            async with httpx.AsyncClient(timeout=self.cfg.llm_timeout_s) as client:
                async with client.stream("POST", url, json=body) as resp:
                    if resp.status_code != 200:
                        detail = (await resp.aread()).decode(errors="replace")[:300]
                        raise LLMError(f"LLM server returned {resp.status_code}: {detail}")
                    async for line in resp.aiter_lines():
                        chunk = self._parse_line(line)
                        if chunk:
                            yield chunk
        except httpx.HTTPError as e:
            raise LLMError(
                f"Could not reach the local model at {self.base} ({e.__class__.__name__}). "
                "Is Ollama running?"
            ) from e

    def _parse_line(self, line: str) -> str:
        line = line.strip()
        if not line:
            return ""
        if self.cfg.llm_provider == "openai":
            if not line.startswith("data:"):
                return ""
            data = line[5:].strip()
            if data == "[DONE]":
                return ""
            delta = json.loads(data)["choices"][0].get("delta", {})
            return delta.get("content") or ""
        obj = json.loads(line)
        if "error" in obj:
            raise LLMError(obj["error"])
        return obj.get("message", {}).get("content", "")

    async def status(self) -> dict:
        info = {"provider": self.cfg.llm_provider, "base_url": self.base, "model": self.cfg.llm_model}
        path = "/v1/models" if self.cfg.llm_provider == "openai" else "/api/tags"
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(self.base + path)
                r.raise_for_status()
                data = r.json()
        except (httpx.HTTPError, ValueError) as e:
            return {**info, "reachable": False, "model_available": False, "error": str(e)}
        if self.cfg.llm_provider == "openai":
            names = [m.get("id", "") for m in data.get("data", [])]
        else:
            names = [m.get("name", "") for m in data.get("models", [])]
        wanted = self.cfg.llm_model
        available = any(n == wanted or n == f"{wanted}:latest" or n.split(":")[0] == wanted for n in names)
        return {**info, "reachable": True, "model_available": available, "models": names}


_llm: LLM = LocalLLM()


def get_llm() -> LLM:
    return _llm


async def complete(llm: LLM, messages: list[Message]) -> str:
    return "".join([c async for c in llm.stream_chat(messages)])
