from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..auth import current_user
from ..coach import get_or_create_profile
from ..db import get_session
from ..models import Profile, ProfileUpdate, User, utcnow
from ..nutrition import Targets, compute_targets

router = APIRouter(prefix="/api/profile", tags=["profile"])


@router.get("", response_model=Profile)
def read_profile(user: User = Depends(current_user), session: Session = Depends(get_session)):
    return get_or_create_profile(session, user.id)


@router.put("", response_model=Profile)
def update_profile(data: ProfileUpdate, user: User = Depends(current_user), session: Session = Depends(get_session)):
    profile = get_or_create_profile(session, user.id)
    for key, value in data.model_dump().items():
        setattr(profile, key, value)
    profile.updated_at = utcnow()
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return profile


@router.get("/targets", response_model=Targets)
def read_targets(user: User = Depends(current_user), session: Session = Depends(get_session)):
    return compute_targets(get_or_create_profile(session, user.id))
