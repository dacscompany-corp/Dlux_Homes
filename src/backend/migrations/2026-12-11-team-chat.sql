-- Migration: 2026-12-11-team-chat
-- Team Chat: one shared channel for every cleaner plus the office (Owner/CSR),
-- so cleaners can talk to EACH OTHER — "who has spare towels?", "the unit is
-- out of dish soap", "I took the last trash bags" — instead of only having a
-- private thread with the office (conversations/messages, staffMessageController).
--
-- Deliberately its own tables rather than a row in `conversations`: the staff
-- inbox finds a cleaner's thread with `cleaner_id = ANY(participant_ids)`, and a
-- shared channel listing every cleaner as a participant would be picked up as
-- each cleaner's private thread.
--
-- A message can be tagged:
--   general — ordinary chat
--   need    — "we need X"; stays OPEN until someone marks it handled
--   stock   — a stock update ("restocked the toilet paper", "2 towels left")
-- Idempotent: safe to re-run via `npm run db:setup`.

CREATE TABLE IF NOT EXISTS team_messages (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id        UUID NOT NULL,
  sender_name      VARCHAR(255) NOT NULL,
  sender_role      VARCHAR(40)  NOT NULL,
  message_text     TEXT NOT NULL,
  tag              VARCHAR(20)  NOT NULL DEFAULT 'general'
                     CHECK (tag IN ('general', 'need', 'stock')),
  -- Only meaningful for tag = 'need'.
  resolved_at      TIMESTAMPTZ,
  resolved_by      UUID,
  resolved_by_name VARCHAR(255),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_team_messages_created ON team_messages (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_team_messages_open_needs
  ON team_messages (created_at DESC) WHERE tag = 'need' AND resolved_at IS NULL;

-- Per-person read marker: everything after last_read_at is unread for them.
CREATE TABLE IF NOT EXISTS team_message_reads (
  employee_id  UUID PRIMARY KEY,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
