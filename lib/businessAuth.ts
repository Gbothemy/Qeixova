import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { sql } from "@/lib/db";
import { ensureBusinessSecurityTables } from "@/lib/businessSecurity";

function getBusinessJwtSecret() {
  if (process.env.JWT_SECRET) return `${process.env.JWT_SECRET}_business`;
  if (process.env.NODE_ENV !== "production") return "dev-jwt-secret_business";
  throw new Error("JWT_SECRET environment variable is required in production");
}

export interface BusinessJWTPayload {
  businessId: number;
  email: string;
  name: string;
  sessionId?: string;
}

export function signBusinessToken(payload: BusinessJWTPayload): string {
  return jwt.sign(payload, getBusinessJwtSecret(), { expiresIn: "7d" });
}

export function verifyBusinessToken(token: string): BusinessJWTPayload | null {
  try {
    return jwt.verify(token, getBusinessJwtSecret()) as BusinessJWTPayload;
  } catch {
    return null;
  }
}

export async function getBusinessSessionIdentity(): Promise<BusinessJWTPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get("business_token")?.value;
  if (!token) return null;
  return verifyBusinessToken(token);
}

export async function isBusinessSessionActive(payload: BusinessJWTPayload): Promise<boolean> {
  if (payload.sessionId) {
    await ensureBusinessSecurityTables();
    const rows = await sql`UPDATE business_sessions SET last_seen_at=NOW() WHERE id=${payload.sessionId} AND business_id=${payload.businessId} AND revoked_at IS NULL RETURNING id`;
    return rows.length > 0;
  }
  return true;
}

export async function getBusinessSession(): Promise<BusinessJWTPayload | null> {
  const payload = await getBusinessSessionIdentity();
  if (!payload || !(await isBusinessSessionActive(payload))) return null;
  return payload;
}
