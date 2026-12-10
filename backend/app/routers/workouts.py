from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..auth import current_user
from ..db import get_session
from ..models import User, Workout, WorkoutCreate, WorkoutRead

router = APIRouter(prefix="/api/workouts", tags=["workouts"])


@router.get("", response_model=list[WorkoutRead])
def list_workouts(limit: int = 50, user: User = Depends(current_user), session: Session = Depends(get_session)):
    query = select(Workout).where(Workout.user_id == user.id).order_by(Workout.performed_at.desc()).limit(limit)
    return session.exec(query).all()


@router.post("", response_model=WorkoutRead, status_code=201)
def create_workout(data: WorkoutCreate, user: User = Depends(current_user), session: Session = Depends(get_session)):
    workout = Workout(
        **data.model_dump(exclude={"exercises"}),
        user_id=user.id,
        exercises=[e.model_dump() for e in data.exercises],
    )
    session.add(workout)
    session.commit()
    session.refresh(workout)
    return workout


@router.delete("/{workout_id}", status_code=204)
def delete_workout(workout_id: int, user: User = Depends(current_user), session: Session = Depends(get_session)):
    workout = session.get(Workout, workout_id)
    if workout is None or workout.user_id != user.id:
        raise HTTPException(404, "Workout not found")
    session.delete(workout)
    session.commit()
