import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * G-03: is ezdeck being used? Counted from our own tables, not from tracking: no cookies, no
 * visitor data. Admins only (callers check requireAdmin first).
 */

const DAY = 24 * 60 * 60 * 1000;

export const METRICS = [
  { key: "signups", label: "Signups", table: "profiles", column: "created_at" },
  { key: "folders", label: "Folders created", table: "folders", column: "created_at" },
  { key: "uploads", label: "Files uploaded", table: "files", column: "created_at" },
  {
    key: "presentations",
    label: "Presentations opened",
    table: "presentation_opens",
    column: "opened_at",
  },
] as const;

export type MetricKey = (typeof METRICS)[number]["key"];
export type UsageStats = Record<MetricKey, { total: number; last7: number; last30: number }>;

type Db = ReturnType<typeof createAdminClient>;

async function count(db: Db, metric: (typeof METRICS)[number], since?: Date): Promise<number> {
  const options = { count: "exact", head: true } as const;
  // Uploads count only files that finished, not abandoned attempts.
  let query =
    metric.table === "files"
      ? db.from("files").select("*", options).eq("status", "ready")
      : db.from(metric.table).select("*", options);
  if (since) query = query.gte(metric.column, since.toISOString());
  const { count: n, error } = await query;
  if (error) throw error;
  return n ?? 0;
}

export async function getUsageStats(
  now = new Date(),
  db: Db = createAdminClient(),
): Promise<UsageStats> {
  const week = new Date(now.getTime() - 7 * DAY);
  const month = new Date(now.getTime() - 30 * DAY);
  const rows = await Promise.all(
    METRICS.map(async (m) => {
      const [total, last7, last30] = await Promise.all([
        count(db, m),
        count(db, m, week),
        count(db, m, month),
      ]);
      return [m.key, { total, last7, last30 }] as const;
    }),
  );
  return Object.fromEntries(rows) as UsageStats;
}
