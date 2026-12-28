# Elterngeld Check

A calculator for parents in Germany who are expecting a child born in 2026 or 2027. From payslip figures it answers:

1. **Are we eligible for Elterngeld?** The income cap of 175.000 € taxable income (zvE) in the year before birth (§ 1 Abs. 8 BEEG).
2. **How much will we get, month by month?** Basiselterngeld, ElterngeldPlus, part-time work, Partnerschaftsbonus, Geschwisterbonus and multiples, with Mutterschaftsgeld credited.
3. **What can we still change, and by when?** Each suggestion names its legal basis, the amount and the deadline.

It also plans your months on Elterngeld and Elternzeit for both parents. It then shows what that plan means for take-home pay, vacation days, pension points and health insurance, and which parent should take what.

The tax side runs the official BMF wage-tax program and matches the BMF's own calculator in 314 of 314 reference cases. The Elterngeld side is checked against 4.000 results from the official federal Elterngeldrechner (details in [Why you can trust the numbers](#why-you-can-trust-the-numbers)).

> This is not legal or tax advice. Your Elterngeldstelle, Finanzamt, Krankenkasse and the Deutsche Rentenversicherung decide.

## What it covers

| Area | What you get | Legal basis |
|---|---|---|
| Eligibility | zvE from your Steuerbescheid or estimated from payslips, compared with the cap; how to get below it | § 1 BEEG, EStG |
| Elterngeld amount | Elterngeld-Netto, replacement rate, Basis and Plus amounts per parent | §§ 2–2f BEEG |
| Salary outlook | Take-home pay today, in January of the birth year and after the birth; an expected % raise flows into Elterngeld, Mutterschaftsgeld and the plan from its month on | § 2b BEEG, § 21 Abs. 4 MuSchG, SV values |
| Tax class | Elterngeld under IV/IV, III/V and V/III for your plan, and the last day to switch | § 2c Abs. 3 BEEG |
| Mutterschutz | Protection periods and Mutterschaftsgeld (Krankenkasse + employer top-up), credited day by day | MuSchG §§ 3, 19–21; § 3 BEEG |
| Month planner | Lebensmonate 1–36 per parent: Basis, Plus, Plus + part-time, Partnerschaftsbonus or Elternzeit only; rule checks, months left, earned Partnerschaftsbonus, presets | §§ 4–4c BEEG |
| Tax class changes | Married couples enter changes by month; salary figures, Mutterschaftsgeld, Elterngeld and the month-by-month difference follow | § 39 Abs. 6 EStG, § 2c Abs. 3 BEEG, § 21 MuSchG |
| How to apply (Munich) | Filing deadlines from the birth date; documents and where to get them, how to file, processing times and what the decision contains, for Mutterschaftsgeld, Elterngeld and Kindergeld | §§ 19–20 MuSchG, § 24i SGB V, § 7, § 16 BEEG, § 62 EStG; BAS, ZBFS, Familienkasse, Standesamt München |
| Part-time and pay | Weekly hours per month, employer salary pro rata, net pay, Elterngeld with income, total net per month and parent | § 2 Abs. 3 BEEG |
| Childcare (Munich) | Until the third birthday: nursery, childminder, private nursery, nanny or none, using the month plan's working hours; earning capacity, what is left with and without care, where to register | City fee tables 2027/28 (LH München) |
| Checklist | Your own Markdown to-do list on its own page: tick items; kept in the browser and included in Save, Export and Import; never sent to the server | – |
| Elternzeit | Periods, request deadline (7 weeks) and start of dismissal protection | §§ 15–18 BEEG |
| Vacation days | Days left per year if the employer reduces leave for Elternzeit | § 17 BEEG, § 24 MuSchG |
| Pension | Pension points with and without the child, Kindererziehungszeit, monthly pension effect | §§ 56–58, 70 SGB VI |
| Health insurance | Contributions per phase (statutory, voluntary, private) and how the child is insured | SGB V, SGB XI |
| Who takes what | Which parent should get the Kindererziehungszeit and insure the child, and which tax class pays | see above |

**Scope:** births from 01.01.2026 to 31.12.2027. Covers employees, civil servants and Minijob earners. Self-employed and mixed income follow other rules (§ 2b Abs. 2, 3 BEEG) and are not approximated.

**Your data stays with you:** nothing is stored on the server. You can save your numbers and month plan in your browser, or export them to a JSON file and import it later.

## Run it

### With Docker

```sh
docker compose up -d --build     # UI and API on http://localhost:8000
docker compose run --rm test     # full test suite
```

### Without Docker

```sh
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload    # http://localhost:8000
pytest -q
```

### On Vercel (free Hobby plan)

The repo deploys without changes: import it in the Vercel dashboard, or run `npx vercel` and then `npx vercel --prod`.

- **Page:** `public/` is served from Vercel's CDN, so page views don't run Python.
- **API:** `/api/*` runs as one Python 3.13 function in Frankfurt (`fra1`), with a 10 s limit. Tests, tools and docs stay out of the bundle (`vercel.json`, `.vercelignore`).
- **Cost per calculation:** about 15–45 ms CPU. Tax-program results are cached in memory, and the browser reuses its last 30 results. The Hobby plan includes 4 CPU-hours and 1 million function calls per month.
- **Licence terms:** Vercel's Hobby plan is for personal, non-commercial use only.

## API

`POST /api/analyse` takes the whole form as JSON and returns eligibility, amounts, the month plan, the social-insurance cards and recommendations. The schema is in [`backend/app/models.py`](backend/app/models.py); interactive docs are at `/docs` while the app runs.

## Why you can trust the numbers

| What | How it is verified |
|---|---|
| Wage tax, Soli, church-tax base | The **official BMF pseudocode** (`Lohnsteuer2025.xml`, `Lohnsteuer2026.xml`, checksum-pinned) runs in a small interpreter with exact decimal arithmetic, instead of hand-typed formulas. It matches the **BMF's own calculator in 314/314 reference cases** (`tests/test_pap_bmf.py`). |
| Elterngeld-Netto and amounts | Compared with **4.000 golden vectors generated by running the official BMFSFJ Elterngeldrechner source** (OpenCoDE, commit `05e1176`). Without Faktorverfahren, over 99,7 % match to the cent. Every remaining difference is a documented rounding artefact in the official code, and on the tax side the BMF confirms this engine (see below). |
| Legal rules | Unit tests pinned to the statute text and to the examples in the Richtlinien zum BEEG, e.g. the Steuerklasse rule in 2c.3.2.2. |

### Deviations found in the official calculator (commit `05e1176`)

All four were checked against a primary source. The first three are small (at most 10 cent per month); the fourth only affects gross pay between 538 € and 2.000 € a month:

1. **Faktorverfahren:** the official TypeScript port skips the BMF step `LSTJAHR = (ST × f).setScale(0, ROUND_DOWN)`, so its tax is slightly too high. The BMF calculator agrees with this engine in all 114 disputed cases.
2. **Floating point:** the official code computes the PAP and the cent rounding with JavaScript floats. Example: 1.375,10 € × 0,65 = 893,815 €. The Richtlinien round half up, which gives 893,82 €; the official code gives 893,81 €.
3. **KV-Zusatzbeitrag for 2027 births:** the official code still uses the 2025 average of 2,5 %. The Federal Ministry of Health announced **2,9 % for 2026** (BAnz AT 10.11.2025 B7), and this engine uses 2,9 %.
4. **Geringfügigkeitsgrenze:** the official code pins the Minijob limit to 538 € (01.01.2024) and calls this a temporary compromise in its own comments. This engine uses the limit of the year before birth: 556 € (2025) and 603 € (2026), § 8 Abs. 1a SGB IV. The Midijob factor F = 0,6667 follows from the BEEG flat rates (§ 2f Abs. 2) and is the same in both.

### Exact and estimated values

- **Exact** (given correct inputs): Elterngeld-Netto, monthly amounts, Bemessungszeitraum, tax-class deadline, plan validation.
- **Estimated, and marked as such:**
  - **zvE** derived from payslip figures, with a 5 % "verify" band around the cap. Use your Steuerbescheid whenever you have it.
  - **Take-home pay.** For 2027 it uses the 2027 contribution values with the 2026 wage-tax program, because no 2027 program is published and the 2027 tax reform is not passed (25.12.2026).
  - **Health-insurance contributions:** based on the average Zusatzbeitrag.
  - **Pension points after 2027:** use the 2027 figures (average earnings for 2027 are provisional).
- **Assumed:** the tax-class deadline is given with a buffer for a birth in the month before the expected one; the pension top-up until age 10 (§ 70 Abs. 3a SGB VI) assumes the pre-birth salary after the plan and needs 25 years of pension-relevant periods.

All legal research, with sources, is in [`docs/RESEARCH.md`](docs/RESEARCH.md).

## Project layout

```
backend/app/
  pap/            official BMF wage-tax programs (XML) and their interpreter
  elterngeld.py   Elterngeld-Netto and amounts (§§ 2, 2a, 2c, 2e, 2f, 4a BEEG)
  bemessung.py    Bemessungszeitraum, tax class rule and switch deadline (§§ 2b, 2c BEEG)
  eligibility.py  eligibility checks (§ 1 BEEG)
  zve.py          taxable-income estimate (EStG)
  mutterschutz.py Mutterschutz periods and Mutterschaftsgeld (MuSchG)
  plan.py         month planner and its rules (§§ 4, 4b, 4c BEEG)
  sozial.py       vacation, pension points, health insurance, who takes what
  advisor.py      recommendations with legal basis and deadline
  service.py      puts it together for POST /api/analyse
backend/tests/    unit tests, BMF reference cases, golden vectors
public/           the web page (no build step)
tools/            scripts that regenerate the golden vectors and BMF reference cases
docs/RESEARCH.md  legal research with sources
```

## Updating for a new year

When the BMF publishes the next `Lohnsteuer<year>.xml` (usually in November):

1. Add it to `backend/app/pap/` and pin its SHA-256 checksum in `interpreter.py`.
2. Add the `TaxYear` and `SocialYear` values in `params.py`, each with its source.
3. Re-run `tools/bmf_reference/fetch.py` and the tests.
