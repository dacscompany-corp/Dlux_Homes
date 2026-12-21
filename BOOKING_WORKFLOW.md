# D'Lux Homes — Guest Booking Workflow

> Rewritten 2026-12-21 against the code. The previous version described the
> multi-property "Staycation Haven PH" app this backend was ported from: a
> 6-hour stay type, a Pool Pass / Towels / Bath Robe add-ons step and a
> sign-in-or-guest choice, none of which exist. For more depth (status
> constraints, availability, admin screens) see
> [SYSTEM_OVERVIEW.md](SYSTEM_OVERVIEW.md); for prices and terms see
> [agent_docs/business-rules.md](agent_docs/business-rules.md).

```
/  →  /rooms  →  /rooms/[id]  →  /checkout  →  /my-bookings/confirmed?id=…  →  /my-bookings
```

---

## 1. Entry and the property page

- **`/`** redirects to `/rooms`.
- **`/rooms`** shows the one property: gallery, promo offer and reviews.
- **`/rooms/[id]`** is the booking card, with three guided steps: **date → rate → guests**.
  - Availability comes from `GET /api/bookings/room/[havenId]`. That public route returns only the check-in/out dates and times of occupying bookings: no IDs, names or statuses. Owner-blocked dates come from `GET /api/admin/blocked-dates?haven_id=…`.
  - Availability is time-aware. A Daycation and a Nightcation can share a date; stays clash only once cleaning turnover is added.
  - There are three stay windows: Daycation and Nightcation (`stayType` `10`, a single 10-hour session) and Overnight (`21`).

Booking state between the room page and checkout is kept in `localStorage` (`src/lib/booking-store.ts`).

## 2. Checkout (`/checkout`)

There is no sign-in gate. Signed-out guests check out directly; a signed-in guest's booking is tied to their account. The server takes that account from the session, never from the request.

The stepper (`STEPS` in `src/app/checkout/page.tsx`):

| Step | What the guest does |
|---|---|
| **Your details** | Main guest (adult, 18+): name, age, gender, email, 11-digit phone. Add the other guests. A valid ID photo is needed for every guest aged 10+. Senior/PWD toggle with birthday. Accept the Terms. |
| **Amenities** | Only shown for a **Friday, Saturday or Sunday** check-in date. Swimming Pool and Basketball Court, ₱150 per person who uses them, with the guests chosen individually. This is the only add-on at checkout. |
| **Payment** | Pick a payment method (`GET /api/payment-methods`). |
| **Confirm** | Pay the down payment, then enter the payment reference number and upload the receipt. |
| **Review** | Check everything and submit. |

On submit, `POST /api/bookings`:
- re-prices the stay with `quoteStay()` and returns 409 `PRICE_CHANGED` if the price shown is now too low;
- uploads the ID photos and receipt to Cloudinary;
- creates the booking as **`pending`** with an ID like `DL-BK` + 10 timestamp digits + a 6-digit random suffix;
- emails the guest the **pending-approval** email and alerts the owner on Messenger.

The guest then lands on `/my-bookings/confirmed?id=…`.

## 3. After submitting

**`/my-bookings/confirmed?id=…`** is the guest's page for one booking.
- A guest booking (no account yet) opens with just the booking ID, which acts as its access key. An account-owned booking needs that account signed in. See `requireBookingAccess()`.
- **Payment proof** can be uploaded again here if it didn't go through at checkout (`PUT /api/bookings/[id]` → `submitPaymentProof`). This changes only the payment method and proof.
- **Date change:** one request per booking (`/api/bookings/[id]/request-date-change`). The rules are in business-rules.md: no cancellations, and one date change if asked for at least 7 days ahead.
- **Review:** available once the stay is completed (`POST /api/reviews`).

**`/my-bookings`** lists bookings made on this device (IDs in `localStorage`), merged with any tied to the signed-in account.

## 4. Admin side and the emails it sends

Owner/CSR work bookings from `/admin/owners` or `/admin/csr`. Status changes go through `updateBookingStatus`; emails go out through the internal-only `/api/send-*-email` routes.

| Admin action | Stored status | Email to guest |
|---|---|---|
| Approve | `approved` | **Confirmation** (`send-booking-email`). If the booking has no account yet, one is created and its sign-in details are included. Cleaning is assigned. |
| Reject | `rejected` | Rejection with the reason (`send-rejection-email`). |
| Check in | `checked-in` | None at this point. The house-rules / check-in email is sent from the **Collect** step, when the balance and deposit are taken (`/api/send-checkin-email/for-booking/[id]`). |
| Check out | `completed` | Thank-you email with a PDF receipt and review link (`send-checkout-email`). |

The guest-facing labels "Awaiting Payment" and "Confirmed" are both derived from `approved` (down payment not yet approved / approved). See SYSTEM_OVERVIEW §4.

Automatic emails from cron routes (an external pinger with `CRON_SECRET`): self check-in instructions before arrival, and a check-out reminder.

```
pending ──Approve──► approved ──Check in──► checked-in ──Check out──► completed
   └──Reject──► rejected
```
