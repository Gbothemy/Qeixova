import { sql } from "@/lib/db";

export async function ensureBusinessCampaignHistory() {
  await sql`
    CREATE TABLE IF NOT EXISTS business_campaign_events (
      id SERIAL PRIMARY KEY,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      description TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_business_campaign_events_task ON business_campaign_events (business_id, task_id, created_at DESC)`;
}

export async function recordBusinessCampaignEvent(input: {
  businessId: number;
  taskId: number;
  type: string;
  description: string;
  details?: Record<string, unknown>;
}) {
  await sql`
    INSERT INTO business_campaign_events (business_id, task_id, event_type, description, details)
    VALUES (${input.businessId}, ${input.taskId}, ${input.type}, ${input.description}, ${JSON.stringify(input.details ?? {})}::jsonb)
  `;
}
