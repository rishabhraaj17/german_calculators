"""Tax class changes by month (§ 39 Abs. 6 EStG) flow into the monthly figures."""

from decimal import Decimal as D

from tests.test_2027 import body, client

SWITCH = [{"month": "2027-03", "classes": ["V", "III"]}, {"month": "2027-10", "classes": ["IV", "IV"]}]


def analyse(**extra):
    r = client.post("/api/analyse", json={**body(), "today": "2026-12-25", **extra})
    assert r.status_code == 200, r.text
    return r.json()


def net(result, lm, parent):
    return D(result["plan"]["rows"][lm - 1]["parents"][parent].get("net_pay", "0"))


def test_salary_in_the_month_plan_follows_the_class_in_force():
    base, changed = analyse(), analyse(class_changes=SWITCH)
    assert net(changed, 3, 1) > net(base, 3, 1)  # other parent in III while the mother has no salary
    assert net(changed, 10, 1) == net(base, 10, 1)  # back on IV/IV
    assert changed["plan"]["classes"][2] == ["V", "III"]
    assert changed["plan"]["classes"][9] == ["IV", "IV"]
    assert base["plan"]["classes"][2] == ["IV", "IV"]
    assert D(changed["plan"]["household_net_24"]) > D(base["plan"]["household_net_24"])


def test_change_after_the_reference_months_leaves_the_benefits_alone():
    base, changed = analyse(), analyse(class_changes=SWITCH)
    assert changed["mutterschutz"]["total"] == base["mutterschutz"]["total"]
    assert changed["plan"]["household_total"] == base["plan"]["household_total"]


def test_class_iii_in_a_reference_month_raises_mutterschaftsgeld():
    base, changed = analyse(), analyse(class_changes=[{"month": "2027-01", "classes": ["III", "V"]},
                                                      {"month": "2027-02", "classes": ["IV", "IV"]}])
    assert D(changed["mutterschutz"]["total"]) > D(base["mutterschutz"]["total"])


def test_effect_compares_with_unchanged_classes_month_by_month():
    effect = analyse(class_changes=SWITCH)["social"]["tax_class"]["changes"]
    months = {m["month"]: m for m in effect["months"]}
    assert D(months["2027-03"]["difference"]) > 0  # before the birth, so only visible here
    assert months["2027-03"]["classes"] == ["V", "III"]
    assert D(effect["total_difference"]) == sum(D(m["difference"]) for m in effect["months"])
    assert analyse()["social"]["tax_class"]["changes"] is None


def test_tax_class_phases_show_the_entered_changes():
    phases = analyse(class_changes=SWITCH)["social"]["tax_class"]["phases"]
    assert [(p["from"], p["classes"]) for p in phases] == [
        ("2026-12", ["IV", "IV"]), ("2027-03", ["V", "III"]), ("2027-10", ["IV", "IV"])]


def test_only_real_combinations_are_accepted():
    r = client.post("/api/analyse", json={**body(), "class_changes": [{"month": "2027-03", "classes": ["III", "III"]}]})
    assert r.status_code == 422
