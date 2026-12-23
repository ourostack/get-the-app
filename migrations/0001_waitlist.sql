-- People whose phone the app isn't on yet, who asked to hear when it is. One message, then the row goes.
CREATE TABLE waitlist (
  contact     TEXT PRIMARY KEY,            -- an email address in lowercase, or a phone number like +15551234567
  invite_code TEXT,                        -- the invite they came with, so it is still there when they join
  created_at  TEXT NOT NULL,
  told_at     TEXT                         -- set just before their one message goes out, so it can't go twice
);
