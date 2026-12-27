import crypto from "crypto";
import { sql } from "@/lib/db";
let businessSecuritySchemaPromise: Promise<void> | null = null;

export function ensureBusinessSecurityTables() {
 businessSecuritySchemaPromise ??= (async () => {
  await sql.transaction([
   sql`ALTER TABLE businesses ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
   sql`CREATE TABLE IF NOT EXISTS business_sessions(id TEXT PRIMARY KEY,business_id INTEGER NOT NULL,ip_address TEXT,user_agent TEXT,created_at TIMESTAMPTZ DEFAULT NOW(),last_seen_at TIMESTAMPTZ DEFAULT NOW(),revoked_at TIMESTAMPTZ)`,
   sql`CREATE TABLE IF NOT EXISTS business_login_history(id BIGSERIAL PRIMARY KEY,business_id INTEGER,email TEXT NOT NULL,success BOOLEAN NOT NULL,ip_address TEXT,user_agent TEXT,created_at TIMESTAMPTZ DEFAULT NOW())`,
   sql`CREATE TABLE IF NOT EXISTS business_two_factor_codes(id BIGSERIAL PRIMARY KEY,business_id INTEGER NOT NULL,code_hash TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,attempt_count INTEGER NOT NULL DEFAULT 0,created_at TIMESTAMPTZ DEFAULT NOW())`,
   sql`ALTER TABLE business_two_factor_codes ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0`,
  ]);
 })().catch((error) => {
  businessSecuritySchemaPromise = null;
  throw error;
 });
 return businessSecuritySchemaPromise;
}
export const newSessionId=()=>crypto.randomBytes(24).toString('hex');
export const hashCode=(code:string)=>crypto.createHash('sha256').update(code).digest('hex');
