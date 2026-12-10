"""Database tables and API schemas."""

from datetime import datetime, timezone
from enum import Enum
from typing import Any

from pydantic import BaseModel
from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Sex(str, Enum):
    male = "male"
    female = "female"
    other = "other"


class ActivityLevel(str, Enum):
    sedentary = "sedentary"
    light = "light"
    moderate = "moderate"
    active = "active"
    very_active = "very_active"


class Goal(str, Enum):
    lose_fat = "lose_fat"
    build_muscle = "build_muscle"
    maintain = "maintain"
    improve_fitness = "improve_fitness"


class Experience(str, Enum):
    beginner = "beginner"
    intermediate = "intermediate"
    advanced = "advanced"


# ---------- Users & auth ----------


class User(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True)
    password_hash: str
    created_at: datetime = Field(default_factory=utcnow)


class AuthToken(SQLModel, table=True):
    # Only a SHA-256 hash of the token is stored, so a leaked database can't be used to log in.
    token_hash: str = Field(primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    created_at: datetime = Field(default_factory=utcnow)


class Credentials(BaseModel):
    username: str
    password: str
    signup_code: str = ""


class UserRead(BaseModel):
    id: int
    username: str


class LoginResult(BaseModel):
    token: str
    user: UserRead


# ---------- Profile (one per user) ----------


class ProfileBase(SQLModel):
    name: str = ""
    age: int = Field(default=30, ge=10, le=100)
    sex: Sex = Sex.other
    height_cm: float = Field(default=170, ge=100, le=250)
    weight_kg: float = Field(default=70, ge=30, le=300)
    activity_level: ActivityLevel = ActivityLevel.moderate
    goal: Goal = Goal.improve_fitness
    experience: Experience = Experience.beginner
    days_per_week: int = Field(default=3, ge=1, le=7)
    session_minutes: int = Field(default=45, ge=10, le=180)
    equipment: str = ""
    injuries: str = ""
    diet_preferences: str = ""
    notes: str = ""


class Profile(ProfileBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", unique=True, index=True)
    updated_at: datetime = Field(default_factory=utcnow)


class ProfileUpdate(ProfileBase):
    pass


# ---------- Workouts ----------


class SetEntry(BaseModel):
    reps: int | None = None
    weight_kg: float | None = None
    duration_s: int | None = None


class ExerciseEntry(BaseModel):
    name: str
    sets: list[SetEntry] = []
    notes: str = ""


class WorkoutBase(SQLModel):
    performed_at: datetime = Field(default_factory=utcnow)
    title: str = "Workout"
    duration_min: int | None = None
    rpe: int | None = Field(default=None, ge=1, le=10)  # rate of perceived exertion
    notes: str = ""


class Workout(WorkoutBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    # Set for rows created offline on a phone; makes re-sending the same item harmless.
    client_id: str | None = Field(default=None, index=True)
    exercises: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON))


class WorkoutCreate(WorkoutBase):
    exercises: list[ExerciseEntry] = []


class WorkoutRead(WorkoutBase):
    id: int
    exercises: list[ExerciseEntry]


# ---------- Form-check sessions (computer vision results) ----------


class FormSessionBase(SQLModel):
    exercise: str
    reps: int = 0
    duration_s: float = 0
    avg_score: float = 0  # 0-100
    # issue message -> number of reps it occurred on
    issues: dict[str, int] = Field(default_factory=dict, sa_column=Column(JSON))
    # per rep: {"score": int, "issues": [str], "min_angle": float}
    rep_details: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON))


class FormSession(FormSessionBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    # Set for rows created offline on a phone; makes re-sending the same item harmless.
    client_id: str | None = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    ai_feedback: str | None = None


class FormSessionCreate(BaseModel):
    exercise: str
    reps: int = 0
    duration_s: float = 0
    avg_score: float = 0
    issues: dict[str, int] = {}
    rep_details: list[dict[str, Any]] = []


# ---------- Coach chat & plans ----------


class ChatMessage(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    # Set for rows created offline on a phone; makes re-sending the same item harmless.
    client_id: str | None = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    role: str  # "user" | "assistant"
    content: str


class ChatRequest(BaseModel):
    message: str


class PlanKind(str, Enum):
    workout = "workout"
    diet = "diet"


class Plan(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    # Set for rows created offline on a phone; makes re-sending the same item harmless.
    client_id: str | None = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=utcnow)
    kind: PlanKind
    content: str


class PlanRequest(BaseModel):
    extra_instructions: str = ""


# ---------- Offline sync ----------


class SyncWorkout(WorkoutCreate):
    client_id: str


class SyncFormSession(FormSessionCreate):
    client_id: str
    created_at: datetime | None = None
    ai_feedback: str | None = None


class SyncChatMessage(BaseModel):
    client_id: str
    role: str
    content: str
    created_at: datetime | None = None


class SyncPlan(BaseModel):
    client_id: str
    kind: PlanKind
    content: str
    created_at: datetime | None = None


class SyncRequest(BaseModel):
    workouts: list[SyncWorkout] = []
    form_sessions: list[SyncFormSession] = []
    chat_messages: list[SyncChatMessage] = []
    plans: list[SyncPlan] = []
