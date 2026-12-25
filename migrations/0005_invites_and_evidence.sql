-- Server-minted invites and a scoped harassment-evidence log.
--
-- Two unrelated tables that arrive together because they serve one job: making
-- ban evasion expensive and documenting it when it happens.
--
-- issued_invites replaces durable, reusable invite links. Every link the site
-- hands out is single-use and short-lived, recorded here so a mod can see what
-- is live and revoke one without hunting through Discord's UI. No requester
-- identity is stored: the rate limit that guards minting lives in KV keyed on a
-- hashed address (the same pattern the clip drop already uses), and nothing in
-- this table can be traced back to a person.
--
-- quarantined_messages is an evidence ledger, written by the club's moderation
-- bot, not by the website. It holds only messages from
-- watchlisted accounts or AutoMod hits, so it is a targeted record of the
-- harassment for a Trust & Safety or law-enforcement report, not a log of the
-- whole server. It stores what those channels already show any member (content,
-- author id, timestamps); it never stores network information, which Discord
-- does not expose to servers in the first place.

CREATE TABLE issued_invites (
  code         TEXT PRIMARY KEY,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  max_uses     INTEGER NOT NULL DEFAULT 1,
  redeemed     INTEGER NOT NULL DEFAULT 0,
  revoked      INTEGER NOT NULL DEFAULT 0,
  -- Which checks the mint request cleared, for the audit trail. Free text so a
  -- later gate (approval token, member session) can be recorded without a
  -- migration.
  gate_passed  TEXT
);

CREATE INDEX idx_issued_invites_expires ON issued_invites (expires_at);

CREATE TABLE quarantined_messages (
  message_id   TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  channel_id   TEXT NOT NULL,
  author_id    TEXT NOT NULL,
  author_tag   TEXT,
  content      TEXT NOT NULL,
  posted_at    INTEGER NOT NULL,
  captured_at  INTEGER NOT NULL,
  -- Why this message was captured: 'watchlist' (a known alt id) or 'automod'.
  reason       TEXT NOT NULL
);

CREATE INDEX idx_quarantined_author ON quarantined_messages (author_id);
