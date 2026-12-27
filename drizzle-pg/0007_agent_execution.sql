CREATE TABLE IF NOT EXISTS agent_runs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  goal TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  plan_json TEXT,
  result_json TEXT,
  error TEXT,
  progress INTEGER NOT NULL DEFAULT 0,
  current_step INTEGER NOT NULL DEFAULT 0,
  idempotency_key VARCHAR(191) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  started_at TIMESTAMP,
  completed_at TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_runs_user_created_idx ON agent_runs (user_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_runs_status_created_idx ON agent_runs (status, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS agent_run_steps (
  id SERIAL PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  step_index INTEGER NOT NULL,
  title VARCHAR(191) NOT NULL,
  description TEXT NOT NULL,
  tool_name VARCHAR(120) NOT NULL,
  input_json TEXT NOT NULL DEFAULT '{}',
  output_json TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  approval_request_id INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  started_at TIMESTAMP,
  completed_at TIMESTAMP,
  UNIQUE (run_id, step_index)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_run_steps_run_idx ON agent_run_steps (run_id, step_index);
--> statement-breakpoint
ALTER TABLE "workflow_tasks"
  ADD COLUMN IF NOT EXISTS "agentRunStepId" integer REFERENCES agent_run_steps(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workflow_tasks_agent_run_step_unique"
  ON "workflow_tasks" ("agentRunStepId") WHERE "agentRunStepId" IS NOT NULL;
