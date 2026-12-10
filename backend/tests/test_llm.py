import json

import httpx
import pytest

from app.config import Settings
from app.llm import LLMError, LocalLLM, complete


def _client_factory(handler):
    real = httpx.AsyncClient

    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    return factory


@pytest.mark.parametrize("provider", ["ollama", "openai"])
def test_streams_both_providers(monkeypatch, provider):
    def handler(request: httpx.Request):
        body = json.loads(request.content)
        assert body["model"] == "m" and body["stream"] is True
        if provider == "openai":
            assert request.url.path == "/v1/chat/completions"
            lines = [f"data: {json.dumps({'choices': [{'delta': {'content': t}}]})}" for t in ("Hi ", "there")]
            text = "\n\n".join(lines + ["data: [DONE]"])
        else:
            assert request.url.path == "/api/chat"
            text = "\n".join(json.dumps({"message": {"content": t}}) for t in ("Hi ", "there"))
        return httpx.Response(200, text=text)

    monkeypatch.setattr(httpx, "AsyncClient", _client_factory(handler))
    llm = LocalLLM(Settings(llm_provider=provider, llm_model="m", llm_base_url="http://x"))
    import asyncio

    assert asyncio.run(complete(llm, [{"role": "user", "content": "hello"}])) == "Hi there"


def test_unreachable_server_raises_friendly_error(monkeypatch):
    def handler(request):
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(httpx, "AsyncClient", _client_factory(handler))
    llm = LocalLLM(Settings(llm_base_url="http://x"))
    import asyncio

    with pytest.raises(LLMError, match="Is Ollama running"):
        asyncio.run(complete(llm, []))
