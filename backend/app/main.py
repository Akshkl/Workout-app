from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import auth
from .db import init_db
from .llm import LLM, get_llm
from .routers import coach, form, profile, sync, workouts


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="Personal Trainer API", lifespan=lifespan)
# Any origin may call the API: requests are authorised with a bearer token, not cookies, so a
# foreign site gains nothing. This lets the GitHub Pages app (or a local dev server) reach it.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
for r in (auth.router, profile.router, workouts.router, form.router, coach.router, sync.router):
    app.include_router(r)


@app.get("/api/health")
async def health(llm: LLM = Depends(get_llm)):
    status = await llm.status()
    # Public endpoint: report only whether the coach is usable, not server details.
    return {
        "ok": True,
        "llm": {k: status.get(k) for k in ("provider", "model", "reachable", "model_available")},
    }
