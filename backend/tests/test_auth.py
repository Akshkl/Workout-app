from dataclasses import replace

from app import auth

from .conftest import signup


def as_user(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_requires_login(anon):
    assert anon.get("/api/profile").status_code == 401
    assert anon.get("/api/profile", headers=as_user("bogus")).status_code == 401
    assert anon.get("/api/health").status_code == 200  # public


def test_first_signup_open_then_closed(anon):
    assert anon.get("/api/auth/config").json() == {"signup_open": True, "signup_code_required": False}
    token = signup(anon, "Owner")
    me = anon.get("/api/auth/me", headers=as_user(token)).json()
    assert me["username"] == "owner"
    assert anon.get("/api/profile", headers=as_user(token)).json()["name"] == "Owner"
    assert anon.get("/api/auth/config").json()["signup_open"] is False
    r = anon.post("/api/auth/signup", json={"username": "intruder", "password": "password123"})
    assert r.status_code == 403


def test_signup_code(anon, monkeypatch):
    monkeypatch.setattr(auth, "settings", replace(auth.settings, signup_code="family"))
    assert anon.get("/api/auth/config").json() == {"signup_open": True, "signup_code_required": True}
    r = anon.post("/api/auth/signup", json={"username": "sam", "password": "password123", "signup_code": "nope"})
    assert r.status_code == 403
    signup(anon, "sam", code="family")
    signup(anon, "kim", code="family")
    r = anon.post("/api/auth/signup", json={"username": "SAM", "password": "password123", "signup_code": "family"})
    assert r.status_code == 409


def test_validation(anon):
    bad = [{"username": "a", "password": "password123"}, {"username": "valid", "password": "short"}]
    for body in bad:
        assert anon.post("/api/auth/signup", json=body).status_code == 400


def test_login_logout_and_rate_limit(anon):
    signup(anon, "alex", password="password123")
    r = anon.post("/api/auth/login", json={"username": "ALEX", "password": "password123"})
    assert r.status_code == 200
    token = r.json()["token"]
    assert anon.get("/api/auth/me", headers=as_user(token)).status_code == 200
    assert anon.post("/api/auth/logout", headers=as_user(token)).status_code == 204
    assert anon.get("/api/auth/me", headers=as_user(token)).status_code == 401

    codes = [anon.post("/api/auth/login", json={"username": "alex", "password": "wrong"}).status_code
             for _ in range(6)]
    assert codes == [401] * 5 + [429]


def test_users_cannot_see_each_others_data(anon, monkeypatch):
    monkeypatch.setattr(auth, "settings", replace(auth.settings, signup_code="c"))
    a, b = as_user(signup(anon, "anna", code="c")), as_user(signup(anon, "ben", code="c"))
    wid = anon.post("/api/workouts", json={"title": "Anna legs"}, headers=a).json()["id"]
    fid = anon.post("/api/form-sessions", json={"exercise": "squat"}, headers=a).json()["id"]
    anon.post("/api/chat", json={"message": "hello"}, headers=a)

    assert anon.get("/api/workouts", headers=b).json() == []
    assert anon.get("/api/form-sessions", headers=b).json() == []
    assert anon.get("/api/chat/history", headers=b).json() == []
    assert anon.delete(f"/api/workouts/{wid}", headers=b).status_code == 404
    assert anon.post(f"/api/form-sessions/{fid}/feedback", headers=b).status_code == 404
    anon.delete("/api/chat/history", headers=b)
    assert len(anon.get("/api/chat/history", headers=a).json()) == 2
    assert anon.get("/api/profile", headers=b).json()["name"] == "ben"
