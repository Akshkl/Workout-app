from collections.abc import AsyncIterator

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine
from sqlmodel.pool import StaticPool

from app import auth, db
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
def anon(monkeypatch, fake_llm):
    """A client that is not logged in, on a fresh in-memory database."""
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    monkeypatch.setattr(db, "engine", engine)
    from app import models  # noqa: F401

    SQLModel.metadata.create_all(engine)

    def session_override():
        with Session(engine) as s:
            yield s

    app.dependency_overrides[get_session] = session_override
    app.dependency_overrides[get_llm] = lambda: fake_llm
    auth._failures.clear()
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def signup(c: TestClient, username: str, password: str = "correct-horse", code: str = "") -> str:
    r = c.post("/api/auth/signup", json={"username": username, "password": password, "signup_code": code})
    assert r.status_code == 201, r.text
    return r.json()["token"]


@pytest.fixture
def client(anon):
    """A client logged in as the first user, "alex"."""
    anon.headers["Authorization"] = f"Bearer {signup(anon, 'Alex')}"
    return anon
