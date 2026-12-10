from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .db import init_db
from .llm import LLM, get_llm
from .routers import coach, form, profile, workouts


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="Personal Trainer API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)
for r in (profile.router, workouts.router, form.router, coach.router):
    app.include_router(r)


@app.get("/api/health")
async def health(llm: LLM = Depends(get_llm)):
    return {"ok": True, "llm": await llm.status()}
