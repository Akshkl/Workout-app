def test_offline_kit_is_compact_and_personal(client):
    client.put("/api/profile", json=client.get("/api/profile").json() | {"injuries": "sore shoulder"})
    kit = client.get("/api/coach/offline-kit").json()
    assert "sore shoulder" in kit["system_prompt"]
    assert len(kit["system_prompt"]) < 4000
    assert set(kit["plan_prompts"]) == {"workout", "diet"}


def test_sync_imports_once(client):
    batch = {
        "workouts": [{"client_id": "w1", "title": "Offline legs", "performed_at": "2026-12-01T10:00:00Z",
                      "exercises": [{"name": "Squat", "sets": [{"reps": 10}]}]}],
        "form_sessions": [{"client_id": "f1", "exercise": "Squat", "reps": 5, "avg_score": 80,
                           "ai_feedback": "Nice depth"}],
        "chat_messages": [
            {"client_id": "c2", "role": "assistant", "content": "Do squats", "created_at": "2026-12-01T10:00:05Z"},
            {"client_id": "c1", "role": "user", "content": "What now?", "created_at": "2026-12-01T10:00:00Z"},
        ],
        "plans": [{"client_id": "p1", "kind": "diet", "content": "Eat well"}],
    }
    r = client.post("/api/sync", json=batch)
    assert r.json()["added"] == {"workouts": 1, "form_sessions": 1, "chat_messages": 2, "plans": 1}
    # Retrying (e.g. the response was lost) must not duplicate anything.
    assert client.post("/api/sync", json=batch).json()["added"] == {
        "workouts": 0, "form_sessions": 0, "chat_messages": 0, "plans": 0}

    assert client.get("/api/workouts").json()[0]["title"] == "Offline legs"
    assert client.get("/api/form-sessions").json()[0]["ai_feedback"] == "Nice depth"
    assert [m["content"] for m in client.get("/api/chat/history").json()] == ["What now?", "Do squats"]
    assert client.get("/api/plans/diet").json()["content"] == "Eat well"
    # Offline data feeds the PC coach's context too.
    assert "Offline legs" in client.get("/api/coach/offline-kit").json()["system_prompt"]


def test_sync_requires_login(anon):
    assert anon.post("/api/sync", json={}).status_code == 401


def test_phone_feedback_saved(client):
    sid = client.post("/api/form-sessions", json={"exercise": "curl"}).json()["id"]
    r = client.put(f"/api/form-sessions/{sid}/feedback", json={"text": "Elbows in"})
    assert r.json()["ai_feedback"] == "Elbows in"
