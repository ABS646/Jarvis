-- Fail-closed global outbound kill switch. Sending stays paused until owner verifies production.
CREATE TABLE IF NOT EXISTS outbound_kill_switch (
  id integer PRIMARY KEY CHECK (id = 1),
  paused boolean NOT NULL DEFAULT true,
  reason text NOT NULL DEFAULT 'Initial safe state: outbound disabled until the owner verifies the kill switch in production.',
  updated_by integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO outbound_kill_switch (id, paused, reason)
VALUES (1, true, 'Initial safe state: outbound disabled until the owner verifies the kill switch in production.')
ON CONFLICT (id) DO NOTHING;
