"""Stream an LLM reply to the client and store it once complete."""

from collections.abc import AsyncIterator, Callable

from fastapi.responses import StreamingResponse
from sqlmodel import Session

from . import db
from .llm import LLM, LLMError, Message

# Sent in-band when generation fails part-way; the frontend looks for it.
ERROR_MARKER = "\n\n[[coach-error]] "


def stream_and_save(llm: LLM, messages: list[Message], on_done: Callable[[Session, str], None]) -> StreamingResponse:
    async def gen() -> AsyncIterator[str]:
        parts: list[str] = []
        try:
            async for chunk in llm.stream_chat(messages):
                parts.append(chunk)
                yield chunk
        except LLMError as e:
            yield ERROR_MARKER + str(e)
            return
        text = "".join(parts).strip()
        if text:
            with Session(db.engine) as session:
                on_done(session, text)
                session.commit()

    return StreamingResponse(
        gen(),
        # text/event-stream stops proxies such as Cloudflare Tunnel from buffering the reply.
        media_type="text/event-stream; charset=utf-8",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )
