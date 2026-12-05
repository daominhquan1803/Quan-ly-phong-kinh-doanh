import { NextResponse } from "next/server";
import { z } from "zod";
import { ForbiddenError, UnauthorizedError } from "./rbac";
import { KpiLockError } from "./kpi-snapshot";

export const monthSchema = z.object({ year: z.coerce.number().int().min(2026).max(2100), month: z.coerce.number().int().min(1).max(12) });

export function kpiError(err: unknown, tag: string, fallback: string) {
  const status = err instanceof UnauthorizedError ? 401 : err instanceof ForbiddenError ? 403 : err instanceof KpiLockError ? err.status : 500;
  if (status === 500) console.error(tag, err);
  return NextResponse.json({ error: status === 500 ? fallback : (err as Error).message }, { status });
}
