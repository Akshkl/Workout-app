"""Deterministic nutrition targets, so the LLM never has to do arithmetic.

BMR uses the Mifflin-St Jeor equation; TDEE applies a standard activity multiplier.
"""

from pydantic import BaseModel

from .models import ActivityLevel, Goal, ProfileBase, Sex

ACTIVITY_MULTIPLIER = {
    ActivityLevel.sedentary: 1.2,
    ActivityLevel.light: 1.375,
    ActivityLevel.moderate: 1.55,
    ActivityLevel.active: 1.725,
    ActivityLevel.very_active: 1.9,
}

# Calorie adjustment relative to maintenance.
GOAL_CALORIE_FACTOR = {
    Goal.lose_fat: 0.80,
    Goal.build_muscle: 1.10,
    Goal.maintain: 1.0,
    Goal.improve_fitness: 1.0,
}

# Protein in grams per kg of body weight.
GOAL_PROTEIN_G_PER_KG = {
    Goal.lose_fat: 2.0,
    Goal.build_muscle: 1.8,
    Goal.maintain: 1.6,
    Goal.improve_fitness: 1.6,
}

FAT_SHARE = 0.25  # share of calories from fat
MIN_CALORIES = {Sex.male: 1500, Sex.female: 1200, Sex.other: 1350}


class Targets(BaseModel):
    bmi: float
    bmr_kcal: int
    tdee_kcal: int
    target_kcal: int
    protein_g: int
    fat_g: int
    carbs_g: int
    water_l: float


def bmr(p: ProfileBase) -> float:
    base = 10 * p.weight_kg + 6.25 * p.height_cm - 5 * p.age
    offset = {Sex.male: 5, Sex.female: -161, Sex.other: -78}[p.sex]
    return base + offset


def compute_targets(p: ProfileBase) -> Targets:
    b = bmr(p)
    tdee = b * ACTIVITY_MULTIPLIER[p.activity_level]
    target = max(tdee * GOAL_CALORIE_FACTOR[p.goal], MIN_CALORIES[p.sex])
    protein = p.weight_kg * GOAL_PROTEIN_G_PER_KG[p.goal]
    fat = target * FAT_SHARE / 9
    carbs = max((target - protein * 4 - fat * 9) / 4, 0)
    return Targets(
        bmi=round(p.weight_kg / (p.height_cm / 100) ** 2, 1),
        bmr_kcal=round(b),
        tdee_kcal=round(tdee),
        target_kcal=round(target),
        protein_g=round(protein),
        fat_g=round(fat),
        carbs_g=round(carbs),
        water_l=round(p.weight_kg * 0.035, 1),
    )
