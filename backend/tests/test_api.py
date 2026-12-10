def test_profile_roundtrip_and_targets(client):
    r = client.get("/api/profile")
    assert r.status_code == 200 and r.json()["id"] == 1
    body = r.json() | {"name": "Alex", "weight_kg": 82, "goal": "build_muscle", "injuries": "left knee"}
    r = client.put("/api/profile", json=body)
    assert r.json()["name"] == "Alex"
    t = client.get("/api/profile/targets").json()
    assert t["target_kcal"] > t["tdee_kcal"]


def test_workouts_crud(client):
    w = {"title": "Legs", "rpe": 8, "exercises": [{"name": "Squat", "sets": [{"reps": 5, "weight_kg": 100}]}]}
    r = client.post("/api/workouts", json=w)
    assert r.status_code == 201
    wid = r.json()["id"]
    assert client.get("/api/workouts").json()[0]["exercises"][0]["sets"][0]["weight_kg"] == 100
    assert client.delete(f"/api/workouts/{wid}").status_code == 204
    assert client.get("/api/workouts").json() == []


def test_chat_streams_saves_and_uses_context(client, fake_llm):
    client.put("/api/profile", json=client.get("/api/profile").json() | {"injuries": "bad left knee"})
    client.post("/api/workouts", json={"title": "Push day", "exercises": [{"name": "Bench", "sets": [{"reps": 8}]}]})
    client.post("/api/form-sessions", json={"exercise": "squat", "reps": 5, "avg_score": 70,
                                            "issues": {"Go deeper": 3}})
    r = client.post("/api/chat", json={"message": "What should I train today?"})
    assert r.status_code == 200
    assert "chest up" in r.text
    system = fake_llm.calls[0][0]["content"]
    assert "bad left knee" in system and "Push day" in system and "Go deeper (3x)" in system
    history = client.get("/api/chat/history").json()
    assert [m["role"] for m in history] == ["user", "assistant"]

    client.post("/api/chat", json={"message": "And tomorrow?"})
    assert len(fake_llm.calls[1]) == 1 + 3  # system + 2 history + new message
    assert client.delete("/api/chat/history").status_code == 204
    assert client.get("/api/chat/history").json() == []


def test_llm_error_is_reported_inline_and_not_saved(client, fake_llm):
    fake_llm.fail = True
    r = client.post("/api/chat", json={"message": "hi"})
    assert "[[coach-error]] model offline" in r.text
    assert [m["role"] for m in client.get("/api/chat/history").json()] == ["user"]


def test_plan_generation_saved(client):
    assert client.get("/api/plans/workout").json() is None
    r = client.post("/api/plans/workout", json={"extra_instructions": "no running"})
    assert r.status_code == 200
    plan = client.get("/api/plans/workout").json()
    assert "chest up" in plan["content"]


def test_form_session_feedback(client, fake_llm):
    r = client.post("/api/form-sessions", json={
        "exercise": "pushup", "reps": 2, "duration_s": 20, "avg_score": 75,
        "issues": {"Keep your body straight": 1},
        "rep_details": [{"score": 100, "issues": []}, {"score": 50, "issues": ["Keep your body straight"]}],
    })
    sid = r.json()["id"]
    r = client.post(f"/api/form-sessions/{sid}/feedback")
    assert r.status_code == 200
    assert "pushup" in fake_llm.calls[0][1]["content"]
    assert client.get("/api/form-sessions").json()[0]["ai_feedback"].startswith("Great work")
    assert client.post("/api/form-sessions/999/feedback").status_code == 404


def test_health(client):
    assert client.get("/api/health").json()["llm"]["reachable"] is True
