from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..db import get_session
from ..models import Workout, WorkoutCreate, WorkoutRead

router = APIRouter(prefix="/api/workouts", tags=["workouts"])


@router.get("", response_model=list[WorkoutRead])
def list_workouts(limit: int = 50, session: Session = Depends(get_session)):
    return session.exec(select(Workout).order_by(Workout.performed_at.desc()).limit(limit)).all()


@router.post("", response_model=WorkoutRead, status_code=201)
def create_workout(data: WorkoutCreate, session: Session = Depends(get_session)):
    workout = Workout(
        **data.model_dump(exclude={"exercises"}),
        exercises=[e.model_dump() for e in data.exercises],
    )
    session.add(workout)
    session.commit()
    session.refresh(workout)
    return workout


@router.delete("/{workout_id}", status_code=204)
def delete_workout(workout_id: int, session: Session = Depends(get_session)):
    workout = session.get(Workout, workout_id)
    if workout is None:
        raise HTTPException(404, "Workout not found")
    session.delete(workout)
    session.commit()
