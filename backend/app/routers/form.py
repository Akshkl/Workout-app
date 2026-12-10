from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..coach import form_feedback_prompt, system_prompt
from ..db import get_session
from ..llm import LLM, get_llm
from ..models import FormSession, FormSessionCreate
from ..streaming import stream_and_save

router = APIRouter(prefix="/api/form-sessions", tags=["form"])


@router.get("", response_model=list[FormSession])
def list_form_sessions(limit: int = 20, session: Session = Depends(get_session)):
    return session.exec(select(FormSession).order_by(FormSession.created_at.desc()).limit(limit)).all()


@router.post("", response_model=FormSession, status_code=201)
def create_form_session(data: FormSessionCreate, session: Session = Depends(get_session)):
    fs = FormSession(**data.model_dump())
    session.add(fs)
    session.commit()
    session.refresh(fs)
    return fs


@router.post("/{session_id}/feedback")
def form_feedback(session_id: int, session: Session = Depends(get_session), llm: LLM = Depends(get_llm)):
    fs = session.get(FormSession, session_id)
    if fs is None:
        raise HTTPException(404, "Form session not found")
    messages = [
        {"role": "system", "content": system_prompt(session)},
        {"role": "user", "content": form_feedback_prompt(fs)},
    ]

    def save(s: Session, text: str) -> None:
        row = s.get(FormSession, session_id)
        if row is not None:
            row.ai_feedback = text
            s.add(row)

    return stream_and_save(llm, messages, save)
