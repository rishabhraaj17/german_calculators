"""Childcare in Munich: what a place costs and when care is needed.

City nurseries and city-funded ones: Gebührentabelle of the Landeshauptstadt München for 2027/28, +4 % on the
fee in each of 2028/29 and 2029/30 as announced; meals come on top. Other care types are rough market values.
"""

from datetime import date
from decimal import Decimal

from .elterngeld import cent

ZERO = Decimal(0)
# yearly income up to (None = above) -> monthly fee for a daily booking of over 3–4, 4–5, 5–6, 6–7, 7–8, 8–9, >9 h
KRIPPE_FEES = (
    (50_000, (0, 0, 0, 0, 0, 0, 0)),
    (60_000, (72, 89, 105, 123, 136, 146, 153)),
    (70_000, (104, 127, 152, 178, 199, 214, 226)),
    (80_000, (128, 160, 194, 225, 254, 272, 287)),
    (None, (147, 183, 220, 257, 290, 311, 330)),
)
KRIPPE_MEALS = Decimal(140)
YEARLY_INCREASE = Decimal("1.04")  # 2028/29 and 2029/30
BREAKS_AND_COMMUTE = Decimal("1.25")  # hours a day on top of the working hours
TAGESPFLEGE_FEE = Decimal(100)  # city-funded childminder: at most about this
PRIVATE_FEE = Decimal(1200)
NANNY_HOURLY = Decimal(19)
NANNY_EMPLOYER_COSTS = Decimal("1.2")


def default_start(birth: date) -> date:
    """The first 1 September (start of the Kita year) at least four months after the birth."""
    year = birth.year if birth.month <= 5 else birth.year + 1
    return date(year, 9, 1)


def monthly_fee(kind: str, hours: Decimal, on: date, *, income: Decimal, private_fee: Decimal | None = None,
                hourly_rate: Decimal | None = None) -> Decimal:
    """Fee in the month of `on` if both parents work at least `hours` a week."""
    if kind == "none" or hours <= 0:
        return ZERO
    if kind == "tagespflege":
        return TAGESPFLEGE_FEE
    if kind == "private":
        return PRIVATE_FEE if private_fee is None else private_fee
    if kind == "nanny":
        weekly = hours + 5 * BREAKS_AND_COMMUTE
        return cent(weekly * 52 / 12 * (hourly_rate or NANNY_HOURLY) * NANNY_EMPLOYER_COSTS)
    daily = hours / 5 + BREAKS_AND_COMMUTE
    column = sum(daily > limit for limit in range(4, 10))
    base = next(fees for upto, fees in KRIPPE_FEES if upto is None or income <= upto)[column]
    kita_year = on.year if on.month >= 9 else on.year - 1
    years = min(max(kita_year - 2027, 0), 2)
    return cent(base * YEARLY_INCREASE**years) + KRIPPE_MEALS
