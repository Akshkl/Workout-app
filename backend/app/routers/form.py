from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from ..auth import current_user
from ..coach import form_feedback_prompt, system_prompt
from ..db import get_session
from ..llm import LLM, get_llm
from ..models import FormSession, FormSessionCreate, User
from ..streaming import stream_and_save

router = APIRouter(prefix="/api/form-sessions", tags=["form"])


@router.get("", response_model=list[FormSession])
def list_form_sessions(limit: int = 20, user: User = Depends(current_user), session: Session = Depends(get_session)):
    query = (
        select(FormSession).where(FormSession.user_id == user.id).order_by(FormSession.created_at.desc()).limit(limit)
    )
    return session.exec(query).all()


@router.post("", response_model=FormSession, status_code=201)
def create_form_session(
    data: FormSessionCreate, user: User = Depends(current_user), session: Session = Depends(get_session)
):
    fs = FormSession(**data.model_dump(), user_id=user.id)
    session.add(fs)
    session.commit()
    session.refresh(fs)
    return fs


@router.post("/{session_id}/feedback")
def form_feedback(
    session_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    llm: LLM = Depends(get_llm),
):
    fs = session.get(FormSession, session_id)
    if fs is None or fs.user_id != user.id:
        raise HTTPException(404, "Form session not found")
    messages = [
        {"role": "system", "content": system_prompt(session, user.id)},
        {"role": "user", "content": form_feedback_prompt(fs)},
    ]

    def save(s: Session, text: str) -> None:
        row = s.get(FormSession, session_id)
        if row is not None:
            row.ai_feedback = text
            s.add(row)

    return stream_and_save(llm, messages, save)


class FeedbackText(BaseModel):
    text: str


@router.put("/{session_id}/feedback", response_model=FormSession)
def set_feedback(
    session_id: int, body: FeedbackText, user: User = Depends(current_user), session: Session = Depends(get_session)
):
    """Store feedback written by the phone's backup coach."""
    fs = session.get(FormSession, session_id)
    if fs is None or fs.user_id != user.id:
        raise HTTPException(404, "Form session not found")
    fs.ai_feedback = body.text
    session.add(fs)
    session.commit()
    session.refresh(fs)
    return fs
