-- Migration: 2026-12-03-guest-inquiries
-- Guest questions and problem reports for the CSR. Two sources feed it:
--   - 'website'   : the "Ask a question / Report a problem" form in the site's Chat widget
--   - 'messenger' : a Facebook Messenger message the auto-reply bot could not answer
-- Each new row also notifies every Owner/CSR (notifications table), which the
-- staff portals pick up within seconds via /api/notifications/live.
-- Idempotent: safe to re-run via `npm run db:setup`.
CREATE TABLE IF NOT EXISTS guest_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source VARCHAR(20) NOT NULL DEFAULT 'website',
  kind VARCHAR(20) NOT NULL DEFAULT 'question',
  guest_name VARCHAR(120),
  guest_email VARCHAR(255),
  guest_phone VARCHAR(40),
  booking_ref VARCHAR(40),
  message TEXT NOT NULL,
  messenger_psid VARCHAR(64),
  status VARCHAR(20) NOT NULL DEFAULT 'new',
  handled_by UUID REFERENCES employees(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_inquiries_source_check') THEN
    ALTER TABLE guest_inquiries ADD CONSTRAINT guest_inquiries_source_check CHECK (source IN ('website', 'messenger'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_inquiries_kind_check') THEN
    ALTER TABLE guest_inquiries ADD CONSTRAINT guest_inquiries_kind_check CHECK (kind IN ('question', 'problem'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_inquiries_status_check') THEN
    ALTER TABLE guest_inquiries ADD CONSTRAINT guest_inquiries_status_check CHECK (status IN ('new', 'in-progress', 'resolved'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_guest_inquiries_status_created ON guest_inquiries (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_guest_inquiries_psid ON guest_inquiries (messenger_psid) WHERE messenger_psid IS NOT NULL;

-- The live-alerts check asks "anything newer than X for this user?" every few seconds.
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC);
