"""Endpoints for the phone's offline mode: download what the on-phone coach needs, upload what
was created while this server was unreachable."""

from fastapi import APIRouter, Depends
from sqlmodel import Session, SQLModel, select

from ..auth import current_user
from ..coach import plan_prompt, system_prompt
from ..db import get_session
from ..models import ChatMessage, FormSession, Plan, PlanKind, SyncRequest, User, Workout

router = APIRouter(prefix="/api", tags=["sync"])


@router.get("/coach/offline-kit")
def offline_kit(user: User = Depends(current_user), session: Session = Depends(get_session)):
    return {
        "system_prompt": system_prompt(session, user.id, compact=True),
        "plan_prompts": {k.value: plan_prompt(session, user.id, k) for k in PlanKind},
    }


def _exists(session: Session, table: type[SQLModel], user_id: int, client_id: str) -> bool:
    query = select(table).where(table.user_id == user_id, table.client_id == client_id)
    return session.exec(query).first() is not None


@router.post("/sync")
def sync(req: SyncRequest, user: User = Depends(current_user), session: Session = Depends(get_session)):
    """Import offline-created items in one transaction. Items already imported are skipped."""
    added = {"workouts": 0, "form_sessions": 0, "chat_messages": 0, "plans": 0}

    def keep(data: dict) -> dict:
        return {k: v for k, v in data.items() if v is not None}

    for w in req.workouts:
        if not _exists(session, Workout, user.id, w.client_id):
            data = w.model_dump(exclude={"exercises"})
            session.add(Workout(**keep(data), user_id=user.id, exercises=[e.model_dump() for e in w.exercises]))
            added["workouts"] += 1
    for f in req.form_sessions:
        if not _exists(session, FormSession, user.id, f.client_id):
            session.add(FormSession(**keep(f.model_dump()), user_id=user.id))
            added["form_sessions"] += 1
    for m in sorted(req.chat_messages, key=lambda m: (m.created_at is None, m.created_at)):
        if m.role in ("user", "assistant") and not _exists(session, ChatMessage, user.id, m.client_id):
            session.add(ChatMessage(**keep(m.model_dump()), user_id=user.id))
            added["chat_messages"] += 1
    for p in req.plans:
        if not _exists(session, Plan, user.id, p.client_id):
            session.add(Plan(**keep(p.model_dump()), user_id=user.id))
            added["plans"] += 1
    session.commit()
    return {"added": added}
