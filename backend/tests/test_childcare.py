"""Childcare planning until the third birthday: what the month plan earns with and without care."""

from decimal import Decimal as D

from tests.test_2027 import body, client

LMS = 36


def timeline(months: dict[int, str]) -> list[str]:
    return [months.get(lm, "none") for lm in range(1, LMS + 1)]


def hours(months: dict[int, int]) -> list[int | None]:
    return [months.get(lm) for lm in range(1, LMS + 1)]


# mother at home for LM1–6, then 24 h (LM7–10) and 32 h (LM11–12) with ElterngeldPlus; other parent full time
PLAN = {"timeline": [timeline({**{lm: "basis" for lm in range(1, 7)}, **{lm: "plus_tz" for lm in range(7, 13)}}),
                     timeline({1: "basis", 2: "basis"})],
        "hours": [hours({**{lm: 24 for lm in range(7, 11)}, 11: 32, 12: 32}), hours({})]}


def analyse(payload=None, **extra):
    r = client.post("/api/analyse", json={**(payload or body()), **PLAN, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def care(payload=None, plan_extra=None, **childcare):
    return analyse(payload, childcare=childcare, **(plan_extra or {}))["childcare"]


def row(c, lm):
    return c["rows"][lm - 1]


def total(c, key):
    return sum(D(r[key]) for r in c["rows"])


def plan_income(result, lm):
    return sum(D(c["total_net"]) for c in result["plan"]["rows"][lm - 1]["parents"])


def test_default_is_a_city_nursery_from_the_first_september_after_four_months():
    c = analyse()["childcare"]
    assert (c["type"], c["start"], len(c["rows"])) == ("krippe", "2027-09", LMS)
    assert care(body(birth="2027-07-10"))["start"] == "2028-09"


def test_capacity_is_both_full_time_salaries_every_month():
    c, result = care(), analyse()
    after_plan = plan_income(result, 20)  # both at 40 h, no Elterngeld
    assert D(row(c, 20)["capacity"]) == after_plan
    assert D(row(c, 3)["capacity"]) == D(row(c, 8)["capacity"]) > plan_income(result, 3)


def test_city_nursery_fee_follows_the_hours_both_parents_work():
    c = care()  # 90 000 € gross a year: regular fee; 1.25 h a day for breaks and commute
    assert row(c, 5)["fee"] == "0"  # before September 2027
    assert D(row(c, 8)["fee"]) == 257 + 140  # 24 h -> over 6 up to 7 h a day
    assert D(row(c, 11)["fee"]) == 290 + 140  # 32 h -> over 7 up to 8 h
    assert D(row(c, 20)["fee"]) == D("343.20") + 140  # 40 h -> over 9 h, 4 % dearer from September 2028
    assert D(row(c, 6)["fee"]) == 257 + 140  # settling in before the parent is back


def test_city_nursery_fee_is_reduced_for_lower_incomes():
    low = body(gross_a=2000)
    low["parents"][1]["monthly_gross"] = 3000  # 60 000 € a year
    assert D(row(care(low), 11)["fee"]) == 136 + 140


def test_city_nursery_fee_rises_four_percent_each_september_after_2028():
    c = care()
    assert D(row(c, 17)["fee"]) == 330 + 140  # July/August 2028: still 2027/28
    assert D(row(c, 19)["fee"]) == D("343.20") + 140  # from September 2028
    assert D(row(c, 31)["fee"]) == D("356.93") + 140  # from September 2029: another 4 %


def test_with_childcare_keeps_the_month_plan_and_takes_off_the_fees():
    c, result = care(), analyse()
    for lm in (3, 8, 20):
        assert D(row(c, lm)["with"]) == plan_income(result, lm) - D(row(c, lm)["fee"])
    t = c["totals"]
    assert D(t["with"]["fees"]) == total(c, "fee")
    assert D(t["with"]["left"]) == total(c, "with") == D(t["with"]["income"]) - D(t["with"]["fees"])


def test_without_childcare_one_parent_stays_home_and_elterngeld_is_recalculated():
    c = care(stays_home=0)
    assert row(c, 8)["hours_without"] == ["0", "40"]
    assert row(c, 20)["hours_without"] == ["0", "40"]
    # the same months entered by hand: ElterngeldPlus without work, no salary
    by_hand = client.post("/api/analyse", json={
        **body(), "timeline": [timeline({**{lm: "basis" for lm in range(1, 7)}, **{lm: "plus" for lm in range(7, 13)}}),
                               PLAN["timeline"][1]],
        "hours": [hours({lm: 0 for lm in range(13, LMS + 1)}), PLAN["hours"][1]]}).json()
    for lm in (8, 11, 20):
        assert D(row(c, lm)["without"]) == plan_income(by_hand, lm)


def test_the_parent_who_stays_home_defaults_to_the_better_choice():
    auto, first, second = care(), care(stays_home=0), care(stays_home=1)
    best = max(first, second, key=lambda c: D(c["totals"]["without"]["income"]))
    assert auto["stays_home"] == best["stays_home"]
    assert auto["totals"]["without"] == best["totals"]["without"]


def test_gap_and_bridge_add_up():
    t = care()["totals"]
    assert D(t["with"]["lost"]) == D(t["capacity"]) - D(t["with"]["left"])
    assert D(t["without"]["lost"]) == D(t["capacity"]) - D(t["without"]["income"])
    assert D(t["bridged"]) == D(t["with"]["left"]) - D(t["without"]["income"]) > 0


def test_a_later_start_means_one_parent_stays_home_until_then():
    c = care(start="2028-09", stays_home=0)
    assert row(c, 8)["hours"] == ["0", "40"] and row(c, 8)["fee"] == "0"
    assert row(c, 20)["hours"] == ["40", "40"] and D(row(c, 20)["fee"]) > 0
    assert D(c["totals"]["bridged"]) < D(care(stays_home=0)["totals"]["bridged"])


def test_no_childcare_is_the_same_as_without():
    c = care(type="none")
    assert total(c, "fee") == 0
    assert all(r["with"] == r["without"] for r in c["rows"])
    assert D(c["totals"]["bridged"]) == 0


def test_childminder_private_and_nanny_costs():
    assert D(row(care(type="tagespflege"), 20)["fee"]) == 100
    assert D(row(care(type="private", monthly_fee=900), 20)["fee"]) == 900
    # 24 h at work + 5 × 1.25 h = 30.25 h a week × 52/12 × 20 € × 1.2 employer costs
    assert D(row(care(type="nanny", hourly_rate=20), 8)["fee"]) == D("3146.00")


def test_a_single_parent_without_childcare_cannot_work():
    single = {"birth_date": "2027-03-15", "household": "single", "today": "2026-12-25",
              "parents": [{"label": "Anna", "birthing_parent": True, "monthly_gross": 4000,
                           "plan": {"basis_months": 12}}]}
    r = client.post("/api/analyse", json=single).json()["childcare"]
    assert row(r, 20)["hours_without"] == ["0"] and row(r, 20)["hours"] == ["40"]


def test_start_month_must_be_a_month():
    r = client.post("/api/analyse", json={**body(), "childcare": {"start": "September"}})
    assert r.status_code == 422


def test_working_from_home_means_nobody_stops_work_without_childcare():
    c, result = care(work_from_home=True), analyse()
    assert c["stays_home"] is None
    for lm in (8, 20):
        assert row(c, lm)["hours_without"] == row(c, lm)["hours"]
        assert D(row(c, lm)["without"]) == plan_income(result, lm)
    assert D(c["totals"]["bridged"]) == -D(c["totals"]["with"]["fees"])  # care only costs, it wins nothing back


def test_working_from_home_cuts_nothing_before_care_starts():
    c = care(work_from_home=True, start="2028-09")
    assert row(c, 8)["hours"] == ["24", "40"] and row(c, 8)["fee"] == "0"
