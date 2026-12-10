"""Settings, read from environment variables (see .env.example)."""

import os
from dataclasses import dataclass, field


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=lambda: _env("DATABASE_URL", "sqlite:///./trainer.db"))
    # "ollama" talks to Ollama's native API; "openai" talks to any OpenAI-compatible
    # server (llama.cpp server, LM Studio, vLLM, ...).
    llm_provider: str = field(default_factory=lambda: _env("LLM_PROVIDER", "ollama"))
    llm_base_url: str = field(default_factory=lambda: _env("LLM_BASE_URL", "http://localhost:11434"))
    llm_model: str = field(default_factory=lambda: _env("LLM_MODEL", "llama3.1:8b"))
    llm_temperature: float = field(default_factory=lambda: float(_env("LLM_TEMPERATURE", "0.6")))
    llm_timeout_s: float = field(default_factory=lambda: float(_env("LLM_TIMEOUT_S", "300")))
    # Anyone with this code can create an account. If empty, only the very first account can be
    # created (the server owner's) and sign-up is closed after that.
    signup_code: str = field(default_factory=lambda: _env("SIGNUP_CODE", ""))
    token_ttl_days: int = field(default_factory=lambda: int(_env("TOKEN_TTL_DAYS", "90")))


settings = Settings()
