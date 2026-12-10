from collections.abc import AsyncIterator

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine
from sqlmodel.pool import StaticPool

from app import db
from app.db import get_session
from app.llm import LLMError, get_llm
from app.main import app


class FakeLLM:
    def __init__(self):
        self.calls: list[list[dict]] = []
        self.reply = "Great work. Keep your chest up."
        self.fail = False

    async def stream_chat(self, messages) -> AsyncIterator[str]:
        self.calls.append(messages)
        if self.fail:
            raise LLMError("model offline")
        for word in self.reply.split(" "):
            yield word + " "

    async def status(self):
        return {"reachable": True, "model_available": True}


@pytest.fixture
def fake_llm():
    return FakeLLM()


@pytest.fixture
def client(monkeypatch, fake_llm):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    monkeypatch.setattr(db, "engine", engine)
    from app import models  # noqa: F401

    SQLModel.metadata.create_all(engine)

    def session_override():
        with Session(engine) as s:
            yield s

    app.dependency_overrides[get_session] = session_override
    app.dependency_overrides[get_llm] = lambda: fake_llm
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
