CREATE TABLE IF NOT EXISTS "chat_sessions" (
  "id" varchar(96) NOT NULL,
  "user_id" integer NOT NULL,
  "title" varchar(191) NOT NULL,
  "messages" text NOT NULL,
  "archived" integer DEFAULT 0 NOT NULL,
  "last_accessed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chat_sessions_user_chat_unique" UNIQUE("user_id","id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_sessions_last_accessed_idx" ON "chat_sessions" USING btree ("last_accessed_at");
