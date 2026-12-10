from collections.abc import Iterator

from sqlmodel import Session, SQLModel, create_engine

from .config import settings

engine = create_engine(
    settings.database_url,
    connect_args={"check_same_thread": False} if settings.database_url.startswith("sqlite") else {},
)


def init_db() -> None:
    from . import models  # noqa: F401  (registers tables)

    SQLModel.metadata.create_all(engine)
    from .coach import get_or_create_profile

    with Session(engine) as session:
        get_or_create_profile(session)


def get_session() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
