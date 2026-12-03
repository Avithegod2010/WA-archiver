-- v1.12 performance indexes — additive only, no data changes.
-- Measured on 250k synthetic messages: participant filter 171 ms -> 0.24 ms,
-- starred filter 31 ms -> 0.11 ms. Safe to apply to any existing archive.

CREATE INDEX IF NOT EXISTS "Message_sender_ts_idx" ON "Message"("sender", "ts" DESC);
CREATE INDEX IF NOT EXISTS "Message_starred_chat_idx" ON "Message"("starred", "chatId");
CREATE INDEX IF NOT EXISTS "Message_type_ts_idx" ON "Message"("type", "ts" DESC);
