from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, delete, select

from ..coach import plan_prompt, system_prompt
from ..db import get_session
from ..llm import LLM, get_llm
from ..models import ChatMessage, ChatRequest, Plan, PlanKind, PlanRequest
from ..streaming import stream_and_save

router = APIRouter(prefix="/api", tags=["coach"])

HISTORY_TURNS = 20  # previous messages sent to the model


@router.get("/chat/history", response_model=list[ChatMessage])
def chat_history(session: Session = Depends(get_session)):
    return session.exec(select(ChatMessage).order_by(ChatMessage.id)).all()


@router.delete("/chat/history", status_code=204)
def clear_history(session: Session = Depends(get_session)):
    session.exec(delete(ChatMessage))
    session.commit()


@router.post("/chat")
def chat(req: ChatRequest, session: Session = Depends(get_session), llm: LLM = Depends(get_llm)):
    text = req.message.strip()
    if not text:
        raise HTTPException(400, "Message is empty")
    history = list(
        reversed(session.exec(select(ChatMessage).order_by(ChatMessage.id.desc()).limit(HISTORY_TURNS)).all())
    )
    messages = [{"role": "system", "content": system_prompt(session)}]
    messages += [{"role": m.role, "content": m.content} for m in history]
    messages.append({"role": "user", "content": text})

    session.add(ChatMessage(role="user", content=text))
    session.commit()

    return stream_and_save(llm, messages, lambda s, reply: s.add(ChatMessage(role="assistant", content=reply)))


@router.get("/plans/{kind}", response_model=Plan | None)
def latest_plan(kind: PlanKind, session: Session = Depends(get_session)):
    return session.exec(select(Plan).where(Plan.kind == kind).order_by(Plan.created_at.desc()).limit(1)).first()


@router.post("/plans/{kind}")
def generate_plan(
    kind: PlanKind, req: PlanRequest, session: Session = Depends(get_session), llm: LLM = Depends(get_llm)
):
    messages = [
        {"role": "system", "content": system_prompt(session)},
        {"role": "user", "content": plan_prompt(session, kind, req.extra_instructions)},
    ]
    return stream_and_save(llm, messages, lambda s, text: s.add(Plan(kind=kind, content=text)))
