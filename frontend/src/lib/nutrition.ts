/**
 * Nutrition targets for phone-only mode.
 * Mirrors backend/app/nutrition.py; keep the two in step.
 */
import type { Profile, Targets } from "./types";

const ACTIVITY: Record<Profile["activity_level"], number> = {
  sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9,
};
const GOAL_FACTOR: Record<Profile["goal"], number> = {
  lose_fat: 0.8, build_muscle: 1.1, maintain: 1.0, improve_fitness: 1.0,
};
const PROTEIN_G_PER_KG: Record<Profile["goal"], number> = {
  lose_fat: 2.0, build_muscle: 1.8, maintain: 1.6, improve_fitness: 1.6,
};
const MIN_KCAL: Record<Profile["sex"], number> = { male: 1500, female: 1200, other: 1350 };
const SEX_OFFSET: Record<Profile["sex"], number> = { male: 5, female: -161, other: -78 };
const FAT_SHARE = 0.25;

export function computeTargets(p: Profile): Targets {
  const bmr = 10 * p.weight_kg + 6.25 * p.height_cm - 5 * p.age + SEX_OFFSET[p.sex];
  const tdee = bmr * ACTIVITY[p.activity_level];
  const target = Math.max(tdee * GOAL_FACTOR[p.goal], MIN_KCAL[p.sex]);
  const protein = p.weight_kg * PROTEIN_G_PER_KG[p.goal];
  const fat = (target * FAT_SHARE) / 9;
  const carbs = Math.max((target - protein * 4 - fat * 9) / 4, 0);
  return {
    bmi: Math.round((p.weight_kg / (p.height_cm / 100) ** 2) * 10) / 10,
    bmr_kcal: Math.round(bmr),
    tdee_kcal: Math.round(tdee),
    target_kcal: Math.round(target),
    protein_g: Math.round(protein),
    fat_g: Math.round(fat),
    carbs_g: Math.round(carbs),
    water_l: Math.round(p.weight_kg * 0.035 * 10) / 10,
  };
}
