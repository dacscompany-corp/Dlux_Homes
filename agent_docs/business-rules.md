# Real business rules (owner-confirmed, 2026-06-25)

D'Lux Homes is one physical unit — Tower 4, Grass Residences, SM North EDSA, QC. Rates and policy come from the owner directly, not from the ported Staycation codebase's assumptions. Verify against `src/lib/pricing.ts` and the `havens` table before trusting these numbers — the owner edits rates in the admin.

**Stay types (base 1–2 pax), per night:**
- Overnight (21h, ~7PM–4PM next day): weekday ₱1,899 / weekend+holiday ₱2,099
- Daycation/Nightcation (10h, 7AM–5PM or 7PM–5AM): weekday ₱1,499 / weekend+holiday ₱1,799
- Weekend = Fri/Sat check-in (owner-editable `pricing_settings.weekend_days`) + PH holidays (`isWeekendOrHoliday()` in `src/lib/pricing.ts`). **Daycation exception (owner, 2026-09-19):** a Daycation follows the night before it — Sat/Sun Daycation = weekend rate, Fri Daycation = weekday rate. Nightcation/Overnight use the check-in day as-is. A holiday Daycation is still weekend.

**Extra pax:** base covers 2 pax. Each additional counted pax (adults + young adults, ages 7+) is **+₱200 per night** — a 3-night stay with one extra pax pays ₱600. Max 4 counted pax total, so a stay tops out at 2 extra pax × ₱200 × nights. No night cap. A stay priced on a long-term tier pays the long-term pax fee below *instead* (never both). 10-hour Daycation/Nightcation is a single session, so it's charged once. Children 7-under are free and excluded from the count entirely (the booking UI caps them at 4). More than 4 counted pax isn't bookable online — routes to Facebook/Messenger instead. Implemented in `extraPaxFee()` in `src/lib/pricing.ts`; the ₱200 lives in `havens.extra_pax_fee` and is owner-editable.

**Long-term stays (Overnight/21h only, since 2026-08-18):** once a stay reaches a tier, the WHOLE stay reprices at that tier's flat nightly rate instead of night-by-night. Four tiers:

| Tier | Nights | Column | Seed rate |
|---|---|---|---|
| 1 | 3–10 | `havens.longterm_tier1_rate` | ₱1,700 |
| 2 | 11–17 | `longterm_tier2_rate` | ₱1,600 |
| 3 | 18–25 | `longterm_tier3_rate` | ₱1,500 |
| 4 | 26+ | `longterm_tier4_rate` | ₱1,400 |

- The rates are owner-editable per haven (System → Property → haven → Pricing). The seed column shows what migration `2026-08-18-add-longterm-stay-rates.sql` set; the live values may differ, so read the DB, not this table.
- One flat rate, with no weekday/weekend/holiday split.
- A blank tier falls through to the next lower tier that has a rate. `havens.longterm_active = false` switches long-term pricing off, and stays price night-by-night again.
- **Extra pax on a long-term stay:** `havens.longterm_extra_pax_fee` (default ₱100) per extra counted pax, per night (3 pax = +₱100/night, 4 pax = +₱200/night). This REPLACES the normal ₱200 per-pax fee; the two never stack. `isLongTermStay()` decides which fee applies.
- Code: `bundleNightlyRate()`, `bundleExtraPaxFee()` and the `BUNDLE_TIER*_NIGHTS` constants in `src/lib/pricing.ts`.
- Superseded: the July 2026 "bundles" (5 / 12 / 20 nights, weekday/weekend split, a flat +₱100 rate bump stacked on the per-pax fee) and their `havens.{weekday,weekend}_{week,twoweek,month}_rate` columns. Those columns still exist in the DB, but nothing reads them.

**Security deposit tiers:** the refundable deposit scales with nights booked, on the same 3 / 11 / 18 / 26 bands. The bands are separate constants, so they can change independently.
- 1–2 nights and every Daycation/Nightcation: `havens.security_deposit` (default ₱1,000).
- Then ₱1,500 / ₱2,000 / ₱3,000 / ₱5,000: `havens.deposit_tier1_amount` … `deposit_tier4_amount`, owner-editable.
- The tier is set by nights booked, even when long-term pricing is switched off.
- Code: `securityDepositFor()` in `src/lib/pricing.ts`.

**Seasonal rates (owner spec "Seasonal Rate MVP Terms & Requirements", built 2026-09-16):** the owner creates named date ranges (Christmas, Holy Week, …) in Owner admin → Finance → Seasonal Rates. Each season has four rates (Overnight weekday, Overnight weekend/holiday, Day/Night weekday, Day/Night weekend/holiday) that REPLACE the haven's four regular rates for any date inside the range. Rules:
- Start and end dates are both included. Start can't be after end.
- ON/OFF toggle: an OFF season never affects prices, so seasons can be prepared ahead. Two **active** seasons can't share a date (DB exclusion constraint `seasonal_rates_no_active_overlap`); OFF seasons may overlap.
- Weekday vs weekend/holiday inside a season still follows `pricing_settings` + `pricing_holidays`.
- Priced per night: each Overnight night by its own date, a 10h session by its check-in date. A long-term stay that crosses a season charges the season's rate on the seasonal nights and the haven's long-term flat rate on the rest (owner decision 2026-09-16). Deposits and senior/PWD discount are unchanged.
- Seasonal long-term pricing (optional, added 2026-09-16): a season can set its own flat Overnight rate per tier (3–10 / 11–17 / 18–25 / 26+ nights, same bands as the haven). The tier is picked by the stay's TOTAL nights; a blank tier falls through to the next lower one that's set, and with no tier set the seasonal nights use the season's weekday/weekend rates. Season tiers apply even if the haven's own long-term pricing is switched off. A stay priced on any long-term tier (haven or season) pays the long-term pax fee (`isLongTermStay()`).
- Guests aren't shown the season's name in the price summary: seasonal pricing just shows up in the normal totals. The name only appears in the promo-blocked message.
- Promos: no promo code or automatic promotion applies to a stay touching a season unless that season's **Allow promos** switch is ON (default OFF).
- Enforced on the server: `createBooking` re-quotes every guest booking with `quoteStay()` and rejects one priced below the quote (409 `PRICE_CHANGED`) or carrying a promo on blocked season dates. Admin-wizard bookings are logged, not blocked. The season that priced a booking is snapshotted in `booking_payments.seasonal_rate_name`.
- Not repriced: approved date changes only move dates (unchanged behaviour), so a date change into or out of a season needs a manual price adjustment.
- Code: `seasonFor` / `stayBreakdown` / `quoteStay` / `promoBlockingSeason` in `src/lib/pricing.ts`; table in `src/backend/migrations/2026-09-16-create-seasonal-rates.sql`.

**Cleaning turnover (owner-set 2026-08-14):** after every stay the unit is unavailable until it's cleaned — **1 hour**, flat, regardless of stay type (Overnight/Full-stay, Daycation, Nightcation all use the same buffer). Applied to BOTH sides of a comparison, so neither booking can butt up against the other's cleaning window. This is what decides whether two stays can share a date: a 7AM–5PM daycation frees the unit at 6PM, so an overnight checking in at 6PM or later fits on the same day. The long buffer was originally 3h, then 2h, then flattened to match the 1h short buffer on 2026-08-14: with the live Overnight window at 7PM–5PM (22h, longer than the storefront's fallback 21h/4PM assumption) and some real bookings checking in earlier than the standard slot (e.g. 6PM instead of 7PM), any long buffer above 1h kept closing dates that had no genuine double-booking risk. Single source of truth: `TURNOVER_SHORT_HOURS` / `TURNOVER_LONG_HOURS` in `src/lib/turnover.ts` — the room calendar and `createBooking`'s SQL both read it, and `scripts/test-turnover.mjs` locks the behaviour in. Not owner-editable from the admin; changing it is a code edit + deploy.

**Payment:** 50% down payment to reserve, 50% balance + the refundable security deposit (₱1,000 for 1–2 nights, more for longer stays; see deposit tiers above) due at check-in. GCash or BPI transfer.

**Cancellation:** none. One-time date change allowed if requested ≥7 days out, new date within 1 month of the original.

**Do not hardcode rates.** `havens.{ten_hour_rate,six_hour_rate,weekday_rate,weekend_rate}` in the DB is the source of truth — the owner edits it live in the admin. `scripts/set-dlux-rates.mjs` exists but is manual-only; never run it to "correct" rates.

**Extend Booking (admin-only, owner spec 2026-10-31):** Owner/CSR can extend a confirmed (down payment approved) or checked-in Overnight stay from the Bookings table or the booking details. Daycation/Nightcation sessions can't be extended. The new checkout is checked for clashes with other bookings and blocked dates (same overlap + 1h turnover rule as createBooking). The suggested price is quoteStay(longer stay) − quoteStay(stay as booked), so weekend/holiday nights, seasons, the per-night pax fee and long-term repricing all apply; the admin can change it before confirming. Each extension is its own row in `booking_extensions` (old/new checkout, nights, suggested vs charged amount, who, note). The charge is added to `booking_payments.total_amount` and `remaining_balance`; `amount_paid` is untouched. **No second security deposit:** an extension is paid with its own Mark paid step, never through Collect. The guest is emailed, and the Google Calendar event, cleaning schedule and assigned cleaner follow the new checkout. Code: `src/lib/bookingExtension.ts`, `src/backend/controller/bookingExtensionController.ts`.
