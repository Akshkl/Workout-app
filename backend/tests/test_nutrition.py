from app.models import ActivityLevel, Goal, ProfileBase, Sex
from app.nutrition import compute_targets


def test_mifflin_st_jeor_male_moderate_maintain():
    p = ProfileBase(age=30, sex=Sex.male, height_cm=180, weight_kg=80,
                    activity_level=ActivityLevel.moderate, goal=Goal.maintain)
    t = compute_targets(p)
    # 10*80 + 6.25*180 - 5*30 + 5 = 1780
    assert t.bmr_kcal == 1780
    assert t.tdee_kcal == round(1780 * 1.55)
    assert t.target_kcal == t.tdee_kcal
    assert t.protein_g == 128
    assert abs(t.protein_g * 4 + t.fat_g * 9 + t.carbs_g * 4 - t.target_kcal) < 15


def test_fat_loss_deficit_has_floor():
    p = ProfileBase(age=60, sex=Sex.female, height_cm=150, weight_kg=45,
                    activity_level=ActivityLevel.sedentary, goal=Goal.lose_fat)
    assert compute_targets(p).target_kcal == 1200
