"""Take-home pay at 2027 contribution values, expected salary raise, and the earned Partnerschaftsbonus."""

from datetime import date
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient

from app.elterngeld import Erwerbsart, Steuerklasse
from app.main import app
from app.mutterschutz import estimate_net_monthly
from test_plan import COUPLE, ctx, run, tl

client = TestClient(app)


def net(gross, year, children=0):
    return estimate_net_monthly(D(gross), erwerbsart=Erwerbsart.ANGESTELLT, steuerklasse=Steuerklasse.IV,
                                faktor=D(1), kirchensteuer=False, kinderfreibetraege=D(0), kv_art="gkv_pflicht",
                                children_under_25=children, year=year)


# --- 2027 take-home: 2026 wage-tax program (no 2027 program yet), 2027 contribution values -----------------

def test_2027_childless_surcharge_is_0_9_percent():
    # 5 000 € is below both ceilings in both years: only the surcharge changes (0,6 -> 0,9 %)
    assert net(5000, 2026) - net(5000, 2027) == D("15.00")


@pytest.mark.parametrize("children, difference", [(0, "124.24"), (1, "101.74")])
def test_2027_ceilings_apply(children, difference):
    # RV/ALV ceiling 8 450 -> 8 850 € (10,6 % employee), KV/PV 5 812,50 -> 6 375 € (8,75 % + care insurance)
    assert net(10000, 2026, children) - net(10000, 2027, children) == pytest.approx(D(difference), abs=D("0.01"))


# --- expected raise ----------------------------------------------------------------------------------------

def body(raise_pct=0, raise_from=None, gross_a=3000, birth="2027-03-15", **extra_a):
    a = {"label": "Anna", "birthing_parent": True, "monthly_gross": gross_a, "raise_pct": raise_pct,
         "plan": {"basis_months": 12}, **extra_a}
    b = {"label": "Ben", "monthly_gross": 4500, "raise_pct": raise_pct, "plan": {"basis_months": 2}}
    if raise_from:
        a["raise_from"] = b["raise_from"] = raise_from
    return {"birth_date": birth, "household": "married", "today": "2026-12-25", "parents": [a, b]}


def analyse(**kw):
    r = client.post("/api/analyse", json=body(**kw))
    assert r.status_code == 200, r.text
    return r.json()


def test_raise_counts_for_elterngeld_only_in_the_assessment_months_it_applies():
    r = analyse(raise_pct=10, raise_from="2027-01")
    # mother: Feb 2026 – Jan 2027 (February 2027 is Mutterschutz) -> one raised month
    assert r["parents"][0]["netto"]["brutto"] == "3025.00"
    # father: Mar 2026 – Feb 2027 -> two raised months
    assert r["parents"][1]["netto"]["brutto"] == "4575.00"


def test_raise_defaults_to_january_of_the_birth_year():
    assert analyse(raise_pct=10)["parents"][0]["netto"]["brutto"] == "3025.00"


def test_2027_raise_leaves_the_cap_year_alone():
    assert analyse(raise_pct=10)["income_cap"]["zve_total"] == analyse()["income_cap"]["zve_total"]


def test_raise_in_the_reference_months_counts_for_all_of_mutterschaftsgeld():
    # § 21 Abs. 4 Nr. 1 MuSchG: effective within Nov 2026 – Jan 2027 -> the new pay applies to all 3 months
    raised = analyse(raise_pct=10, raise_from="2027-01")["mutterschutz"]
    assert raised["net_monthly"] == analyse(gross_a=3300)["mutterschutz"]["net_monthly"]


def test_raise_after_the_reference_months_counts_from_then_on():
    # § 21 Abs. 4 Nr. 2 MuSchG: effective 04/2027, inside the Schutzfrist -> higher pay from 1 April only
    base = D(analyse()["mutterschutz"]["total"])
    april = D(analyse(raise_pct=10, raise_from="2027-04")["mutterschutz"]["total"])
    january = D(analyse(raise_pct=10, raise_from="2027-01")["mutterschutz"]["total"])
    assert base < april < january


def test_entered_net_pay_is_scaled_by_the_raise():
    m = analyse(raise_pct=10, net_monthly=2000)["mutterschutz"]
    assert D(2000) < D(m["net_monthly"]) < D(2200)  # progression: net grows less than gross


def test_salary_in_the_plan_follows_the_raise_date():
    rows = analyse(raise_pct=10, raise_from="2027-07")["plan"]["rows"]
    gross_b = {row["lm"]: row["parents"][1].get("gross_pay") for row in rows}
    assert gross_b[2] == "4500.00"  # May 2027
    assert gross_b[6] == "4950.00"  # Sep 2027


def test_take_home_outlook_shows_today_2027_and_after_birth():
    p = analyse(raise_pct=10)["parents"][0]["take_home"]
    assert [x["gross"] for x in p] == ["3000.00", "3300.00", "3300.00"]
    assert [x["month"] for x in p] == ["2026-12", "2027-01", "2027-04"]
    assert D(p[2]["net"]) > D(p[1]["net"])  # no childless surcharge once the child is born


# --- Partnerschaftsbonus: earned from parallel 24–32 h months (§ 4b BEEG) ----------------------------------

def bonus(*ranges_a, hours=28):
    parents = [ctx("A", 2000, hours), ctx("B", 3000, hours)]
    plan = tl(a=[(1, 10, "basis"), *ranges_a], b=list(ranges_a))
    return run(plan, parents).budget["bonus"]


def test_no_bonus_without_parallel_months():
    b = bonus()
    assert (b["parallel"], b["earned"], b["claim"]) == ([], 0, None)


def test_a_single_parallel_month_earns_nothing():
    assert bonus((15, 15, "plus_tz"))["earned"] == 0


@pytest.mark.parametrize("months, earned", [(2, 2), (3, 3), (4, 4), (6, 4)])
def test_parallel_months_earn_that_many_bonus_months_up_to_four(months, earned):
    b = bonus((15, 14 + months, "plus_tz"))
    assert b["earned"] == earned
    assert b["claim"] == {"from": 15, "to": 14 + earned}


def test_hours_outside_24_to_32_earn_nothing():
    assert bonus((15, 18, "plus_tz"), hours=20)["earned"] == 0


def test_separate_blocks_do_not_add_up():
    # § 4b Abs. 3: consecutive months only
    assert bonus((13, 14, "plus_tz"), (20, 21, "plus_tz"))["earned"] == 2


def test_claimed_bonus_months_are_counted():
    b = bonus((15, 17, "bonus"))
    assert (b["earned"], b["claimed"], b["claim"]) == (3, 3, None)


def test_only_one_parent_working_part_time_earns_nothing():
    plan = tl(a=[(1, 12, "basis"), (15, 18, "plus_tz")], b=[(13, 14, "basis")])
    assert run(plan, [ctx("A", 2000, 28), ctx("B", 3000, 28)]).budget["bonus"]["earned"] == 0


def test_tax_class_card_uses_2027_contributions_from_january_2027():
    r = client.post("/api/analyse", json={**body(), "today": "2027-01-15"}).json()
    current = next(o for o in r["social"]["tax_class"]["options"] if o["current"])
    assert D(current["net_pay_now_per_month"]) == net(3000, 2027) + net(4500, 2027)
