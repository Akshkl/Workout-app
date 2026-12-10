"""Builds the coach's knowledge of the user: profile, targets, training and form history."""

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from .models import FormSession, Plan, PlanKind, Profile, Workout
from .nutrition import compute_targets

PERSONA = """You are "Coach", a knowledgeable, encouraging personal trainer and nutrition coach \
working one-on-one with the user. You know their profile, their training log and the results \
of camera-based form checks (shown below). Use that data: refer to specific numbers and trends, \
and adapt to their goal, experience, equipment, schedule and injuries.

Guidelines:
- Be concrete: exercises with sets x reps, rest, tempo or RPE; meals with portions and macros.
- Progress gradually (progressive overload) and include warm-ups and recovery.
- Respect injuries and limitations: choose safe alternatives and suggest seeing a physician or \
physiotherapist for pain, medical conditions or anything beyond general fitness guidance.
- Use the calorie and macro targets given below; don't recompute them.
- If key information is missing, ask a short follow-up question.
- Keep answers focused and use Markdown (headings, lists, tables) when it helps."""

PERSONA_COMPACT = """You are "Coach", an encouraging personal trainer and nutrition coach. Use the user's data \
below. Be concrete (sets x reps, rest, portions) and brief. Use the given calorie targets. For pain, injuries or \
medical issues, give safe options and suggest seeing a professional. Use Markdown."""

GOAL_LABEL = {
    "lose_fat": "lose fat",
    "build_muscle": "build muscle",
    "maintain": "maintain current physique",
    "improve_fitness": "improve general fitness",
}


def get_or_create_profile(session: Session, user_id: int) -> Profile:
    query = select(Profile).where(Profile.user_id == user_id)
    profile = session.exec(query).first()
    if profile is None:
        session.add(Profile(user_id=user_id))
        try:
            session.commit()
        except IntegrityError:  # another request created it first
            session.rollback()
        profile = session.exec(query).first()
    return profile


def _fmt_sets(sets: list[dict]) -> str:
    parts = []
    for s in sets:
        if s.get("reps") is not None:
            w = s.get("weight_kg")
            parts.append(f"{s['reps']}" + (f"@{w:g}kg" if w else ""))
        elif s.get("duration_s"):
            parts.append(f"{s['duration_s']}s")
    return ", ".join(parts) or "-"


def build_context(session: Session, user_id: int, compact: bool = False) -> str:
    p = get_or_create_profile(session, user_id)
    t = compute_targets(p)
    lines = [
        "## User profile",
        f"- Name: {p.name or 'unknown'}; age {p.age}; sex {p.sex.value}",
        f"- Height {p.height_cm:g} cm; weight {p.weight_kg:g} kg; BMI {t.bmi}",
        f"- Goal: {GOAL_LABEL[p.goal.value]}; experience: {p.experience.value}; "
        f"activity level: {p.activity_level.value.replace('_', ' ')}",
        f"- Availability: {p.days_per_week} days/week, ~{p.session_minutes} min/session",
        f"- Equipment: {p.equipment or 'not specified'}",
        f"- Injuries/limitations: {p.injuries or 'none reported'}",
        f"- Diet preferences/restrictions: {p.diet_preferences or 'none reported'}",
    ]
    if p.notes:
        lines.append(f"- Other notes: {p.notes}")
    lines += [
        "",
        "## Daily nutrition targets (calculated)",
        f"- BMR {t.bmr_kcal} kcal; maintenance (TDEE) {t.tdee_kcal} kcal",
        f"- Target {t.target_kcal} kcal: protein {t.protein_g} g, carbs {t.carbs_g} g, "
        f"fat {t.fat_g} g; water ~{t.water_l} L",
    ]

    recent_workouts = select(Workout).where(Workout.user_id == user_id).order_by(Workout.performed_at.desc())
    workouts = session.exec(recent_workouts.limit(4 if compact else 10)).all()
    lines += ["", "## Recent workouts (newest first)"]
    if not workouts:
        lines.append("- None logged yet.")
    for w in workouts:
        meta = ", ".join(
            x for x in [f"{w.duration_min} min" if w.duration_min else "", f"RPE {w.rpe}" if w.rpe else ""] if x
        )
        lines.append(f"- {w.performed_at:%Y-%m-%d} {w.title}" + (f" ({meta})" if meta else ""))
        for ex in w.exercises:
            lines.append(f"  - {ex.get('name')}: {_fmt_sets(ex.get('sets', []))}")
        if w.notes:
            lines.append(f"  - Notes: {w.notes}")

    recent_forms = select(FormSession).where(FormSession.user_id == user_id).order_by(FormSession.created_at.desc())
    forms = session.exec(recent_forms.limit(3 if compact else 5)).all()
    lines += ["", "## Recent camera form checks (newest first)"]
    if not forms:
        lines.append("- None yet.")
    for f in forms:
        issues = ", ".join(f"{k} ({v}x)" for k, v in f.issues.items()) or "no issues detected"
        lines.append(
            f"- {f.created_at:%Y-%m-%d} {f.exercise}: {f.reps} reps, form score {f.avg_score:.0f}/100; {issues}"
        )

    for kind in PlanKind:
        plan = session.exec(
            select(Plan).where(Plan.user_id == user_id, Plan.kind == kind).order_by(Plan.created_at.desc()).limit(1)
        ).first()
        if plan:
            excerpt = plan.content[: 600 if compact else 2500]
            lines += ["", f"## Current {kind.value} plan (created {plan.created_at:%Y-%m-%d})", excerpt]

    return "\n".join(lines)


def system_prompt(session: Session, user_id: int, compact: bool = False) -> str:
    """compact=True trims history for the small on-phone model, which has a 4k-token context."""
    persona = PERSONA_COMPACT if compact else PERSONA
    return f"{persona}\n\n# What you know about the user\n\n{build_context(session, user_id, compact)}"


PLAN_PROMPTS = {
    PlanKind.workout: """Create my personalised weekly training plan. Requirements:
- Exactly {days} training days per week, each fitting in ~{minutes} minutes, using only my equipment.
- For each day: a warm-up, then exercises with sets x reps (or time), rest periods and target RPE, then a cool-down.
- Account for my experience level, my goal, any injuries, my recent workouts and form-check issues \
(include corrective cues or drills for those issues).
- End with how to progress over the next 4 weeks.
Format in Markdown with a heading per day.""",
    PlanKind.diet: """Create my personalised daily nutrition plan. Requirements:
- Hit my calculated calorie and macro targets (state them at the top).
- Respect my diet preferences and restrictions.
- Give a sample day of meals (breakfast, lunch, dinner, snacks) with portions and approximate kcal/protein \
for each, plus 2 alternatives per meal.
- Include timing around workouts, hydration and a short grocery list.
Format in Markdown.""",
}


def plan_prompt(session: Session, user_id: int, kind: PlanKind, extra: str = "") -> str:
    p = get_or_create_profile(session, user_id)
    text = PLAN_PROMPTS[kind].format(days=p.days_per_week, minutes=p.session_minutes)
    if extra.strip():
        text += f"\n\nAdditional instructions from me: {extra.strip()}"
    return text


def form_feedback_prompt(f: FormSession) -> str:
    reps = "\n".join(
        f"- Rep {i + 1}: score {r.get('score', '?')}, issues: {', '.join(r.get('issues', [])) or 'none'}"
        for i, r in enumerate(f.rep_details[:30])
    )
    return f"""I just finished a camera form check for **{f.exercise}**.
Results from pose analysis: {f.reps} reps in {f.duration_s:.0f}s, average form score {f.avg_score:.0f}/100.
Issue counts: {f.issues or 'none'}
Per-rep breakdown:
{reps or '- no reps detected'}

Give me short, practical feedback: what I did well, the 1-3 most important fixes with clear cues, \
a drill or regression for each fix if useful, and what to focus on next session. Keep it under 200 words."""
