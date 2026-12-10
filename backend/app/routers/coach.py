from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, delete, select

from ..auth import current_user
from ..coach import plan_prompt, system_prompt
from ..db import get_session
from ..llm import LLM, get_llm
from ..models import ChatMessage, ChatRequest, Plan, PlanKind, PlanRequest, User
from ..streaming import stream_and_save

router = APIRouter(prefix="/api", tags=["coach"])

HISTORY_TURNS = 20  # previous messages sent to the model


@router.get("/chat/history", response_model=list[ChatMessage])
def chat_history(user: User = Depends(current_user), session: Session = Depends(get_session)):
    return session.exec(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.id)).all()


@router.delete("/chat/history", status_code=204)
def clear_history(user: User = Depends(current_user), session: Session = Depends(get_session)):
    session.exec(delete(ChatMessage).where(ChatMessage.user_id == user.id))
    session.commit()


@router.post("/chat")
def chat(
    req: ChatRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    llm: LLM = Depends(get_llm),
):
    text = req.message.strip()
    if not text:
        raise HTTPException(400, "Message is empty")
    recent = select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.id.desc())
    history = list(reversed(session.exec(recent.limit(HISTORY_TURNS)).all()))
    messages = [{"role": "system", "content": system_prompt(session, user.id)}]
    messages += [{"role": m.role, "content": m.content} for m in history]
    messages.append({"role": "user", "content": text})

    session.add(ChatMessage(user_id=user.id, role="user", content=text))
    session.commit()

    user_id = user.id
    return stream_and_save(
        llm, messages, lambda s, reply: s.add(ChatMessage(user_id=user_id, role="assistant", content=reply))
    )


@router.get("/plans/{kind}", response_model=Plan | None)
def latest_plan(kind: PlanKind, user: User = Depends(current_user), session: Session = Depends(get_session)):
    query = select(Plan).where(Plan.user_id == user.id, Plan.kind == kind).order_by(Plan.created_at.desc())
    return session.exec(query.limit(1)).first()


@router.post("/plans/{kind}")
def generate_plan(
    kind: PlanKind,
    req: PlanRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    llm: LLM = Depends(get_llm),
):
    messages = [
        {"role": "system", "content": system_prompt(session, user.id)},
        {"role": "user", "content": plan_prompt(session, user.id, kind, req.extra_instructions)},
    ]
    user_id = user.id
    return stream_and_save(llm, messages, lambda s, text: s.add(Plan(user_id=user_id, kind=kind, content=text)))
