# Pricing strategy: Elegance Expo (A10, A11)

Drafted 2026-11-24 from three research passes (events, channel promotions, Sofia market). Detailed notes with sources
were kept in the session scratchpad (`pricing/events.md`, `promotions.md`, `market.md`); the key facts are repeated here.

## 1. Owner's rules

| Rule | Value |
|---|---|
| Goal | Balanced: keep normal nights booked, push price only on event and holiday nights |
| Floor, stays under 28 nights | **€85 per night, guest-paid, after every discount** |
| Busy tier | €105 |
| Very busy tier | €125 |
| Floor, stays of 28+ nights | €70 |
| Long stays may go below €85 | Yes (14+ and 28+ nights) |
| Minimum stay | 2 nights (calendar min stay, synced to both channels since 2026-11-24) |

## 2. What the research says

- **Market.** Comparable 1-bedrooms in Mladost: weekday median ~€65, weekend ~€80, Jan/Mar ~€72–74. Hotel Expo Sofia
  (next door) averages ~€92; business hotels €125+ on weeknights. So €85 is top-of-market on Airbnb and fair on
  Booking.com (business guests compare with hotels).
- **Seasonality (Sofia, NSI + rental data).** Weak: January–February (−15–30%), Christmas, Easter week, August for
  business demand. Strong: September–October, May–June, fair weeks.
- **Demand pattern near the Expo Center is weekday-led** (exhibitors, Business Park, Tech Park). Business hotels charge
  11–34% more Mon–Wed than at weekends. A Friday–Saturday premium points the wrong way here.
- **Discounts compound** (10% then 15% = 23.5% off). The 1 Dec Booking.com booking (€197.37 for 3 nights) was exactly
  €86 × 0.85 × 0.90: the auto-created Weekly Rate (−15%, now deleted) plus a further 10%, most likely Genius.
- **Each channel costs about the same** to the owner: Airbnb host-only fee 15.5% (EU, mandatory with a channel
  manager); Booking.com ~15% commission + ~1–3% payments fee. Booking.com may not require rate parity inside the EEA,
  so a Booking-only price uplift through Beds24 is allowed.

## 3. Price calendar (guest-paid price per night, both apartments)

Tier is set per night of stay. Fair weeks start two nights before opening (exhibitors arrive early) and end on the
last fair night.

| Nights | Reason | Tier |
|---|---|---|
| Default, all nights incl. weekends | Normal demand | **€85** |
| 24–29 Dec 2026 | Christmas is quiet near the venue | €85 (was €150) |
| 30 Dec 2026, 1 Jan 2027 | New Year shoulder nights | €105 (was €180) |
| 31 Dec 2026 | New Year's Eve | €125 (was €180) |
| **14–19 Feb 2027** | SIHRE + Holiday & Spa Expo (same week) | **€125** |
| **15–19 Mar 2027** | Architectural Building Week + Green Energy | **€125** |
| 4–8 Apr 2027 | Expomebel + Technomebel | €105 |
| 18–24 Apr 2027 | Balkan eCommerce Summit → Arena of Beauty | €105 |
| **11–14 May 2027** | Bulmedica / Buldental | **€125** |
| Early Oct 2027 (dates TBC) | MachTech & InnoTech, then Sofia Marathon weekend | €125 / €105 |
| Late Oct 2027 (TBC) | Conference cluster | €105 |
| ~8–12 Nov 2027 (TBC) | Interfood & Drink cluster | €125 |
| Late Nov 2027 (TBC) | BEGE gaming expo + DiVino | €105 |

New Year: the market's dearest comparable for those dates is ~€119 and the median ~€82; €180 is likely to leave A11
empty. A10 is already booked 29 Dec – 5 Jan.

Rules on top of the calendar:
- **Unsold event nights**: 7 days before arrival, step down one tier (€125 → €105, €105 → €85). Never below €85.
- **Long stays**: 14–27 nights −10% (€76.50 at the base tier), 28+ nights −15% (€72.25). Both stay above the €70 floor.
- Re-check the Inter Expo Center calendar (iec.bg) monthly; June–December 2027 is not published yet and the dates
  above marked TBC are estimates from 2025–2026 editions.

## 4. Promotions: what stays on and off

The €85 floor only holds if no discount stacks on a short stay. So the promotion rule is: **no discounts on stays
under 14 nights, except Genius, which is priced in.**

### Airbnb (managed from Beds24 → Channel Manager → Airbnb)

| Promotion | Setting | Why |
|---|---|---|
| New listing promotion (20%) | **Off** (switched off 2026-11-24) | €68.80 breaks the floor |
| Top-rated guests (15%) | **Off** (switched off 2026-11-24) | Stacks on everything; €72.25 breaks the floor |
| Mobile-only (10%) | Off (not activated) | Stacks; breaks the floor |
| Weekly 7+, early-bird, last-minute, custom | Do not use | Any of them breaks the €85 floor on short stays |
| Trip length 14+ / 28+ | **Add −10% / −15%** | Beds24's long-stay rules do not reach Airbnb on the current sync type; must be set where Airbnb pricing is managed (Beds24 Airbnb settings — verify where) |

### Booking.com

| Item | Setting | Why |
|---|---|---|
| Weekly / Non-refundable auto plans | **Deleted** (2026-11-24) | Weekly had −15% and no min stay |
| Genius | Check whether active. If yes, keep it for visibility and **price it in**: Beds24 Booking.com multiplier ×1.12 (€85 → €95.20 list → €85.70 after Genius) | Genius is the main visibility lever; the multiplier protects the floor |
| Mobile, country, basic, last-minute, early booker deals | Off | Each stacks on Genius and breaks the floor |
| Black Friday / Late Escape / Early 2027 / Limited-time | Do not join | 15–30% off, Black Friday covers stays all of 2027 |
| Long stays | **Create two standalone rate plans** in the extranet: "14+ nights" (min stay 14) and "28+ nights" (min stay 28), mapped to Beds24 rules 2 and 3 | Today the long-stay discounts probably never reach Booking.com |
| Preferred Partner / Visibility Booster | Not now | Higher commission; revisit after reviews build up |

## 5. How it is run

1. The price calendar lives as data (`pricing/calendar-2027.json`, to be created) and is pushed to all three Beds24
   rooms with the Beds24 API (`spikes/beds24-api`, a local folder that is not in git, calendar `price1`), so Booking.com and Airbnb update automatically.
2. Weekly: check unsold event nights and apply the step-down rule.
3. Monthly: refresh events from iec.bg; adjust TBC dates.
4. Quarterly: compare occupancy per month; if January–February run below ~30% booked two weeks out, the only levers
   left above the floor are visibility (Genius, later Preferred) and allowing 1-night gap stays.

## 6. Status (2026-11-24)

- Applied through the Beds24 API on A10, A11 and the Booking.com room: €85 base, €125 on 14–19 Feb, 15–19 Mar and
  11–14 May 2027, €105 on 4–8 Apr and 18–24 Apr 2027. Christmas/New Year (updated 2026-11-26 after the A10 New Year booking was cancelled): €85 on 24–29 Dec, €105 on
  30 Dec and 1 Jan, €125 on 31 Dec, €85 from 2 Jan; the three New Year nights are in the step-down list. Oct–Nov 2027 event weeks not applied until dates are published.
- Airbnb promotions: New Listing, Top-rated guests and Mobile-only are all off on both listings.
- Booking.com Genius: **not eligible yet** (extranet shows "You're not eligible"), so no Booking.com multiplier is
  needed for now. Revisit when Booking.com invites the property.

- Long stays (2026-11-24):
  - Airbnb: Beds24 → Channel Manager → Airbnb → Specific Content, A10 and A11: "14 Day Discount" 10%, "28 Day
    Discount" 15%, pushed with Update. Checked on Airbnb: 14 nights €1,071 (was €1,190, −10%).
  - Booking.com: two rate plans derived from Standard Rate (no Beds24 mapping needed): "Long stay 14+ nights"
    (ID 71067696, −10%, min stay 14, flexible) and "Monthly 28+ nights" (ID 71067672, −15%, min stay 28, flexible).
- Step-down automation: `node spikes/beds24-api/beds24.mjs stepdown [--apply]` with the event list in
  `spikes/beds24-api/pricing-calendar.json`; runs daily at 09:00 through the launchd job
  `~/Library/LaunchAgents/com.apt-manager.beds24-stepdown.plist`, log in `spikes/beds24-api/stepdown.log`.
  Remove with `launchctl bootout gui/$(id -u)/com.apt-manager.beds24-stepdown` and delete the plist.
  When new event weeks are priced, add them to `pricing-calendar.json` too.

## 7. Open points

- Airbnb shows a 28-night A10 stay (1–29 Jun 2027) as €1,845 instead of €2,380, i.e. −22.5%, more than the 15% set.
  The extra is probably an Airbnb-funded monthly saving; confirm on the first monthly booking's payout. If the host
  pays it, lower the 28-day discount so the guest price stays above €70 a night.

- The extra 10% on booking 6765887315 is not Genius (not eligible). Source still unknown; check whether it came from
  a Booking.com-funded benefit or a deal that existed at the time.
- Does the Beds24 Booking.com mapping support a per-channel multiplier (the Airbnb mapping has one)?
- Where Airbnb trip-length discounts are set when pricing is managed by Beds24.
- Whether to restrict min stay to 3 nights during €125 fair weeks (exhibitors stay 3–5 nights).
