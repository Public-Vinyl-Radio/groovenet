import type { BackupRetentionPreset } from "@/types/backup";

/**
 * What each retention preset keeps, per restic period. The one copy of these
 * numbers: the runner turns them into `restic forget` flags, and System →
 * Backups reads them back as a sentence (#1446).
 */
export const BACKUP_RETENTION_RULES: Record<
  BackupRetentionPreset,
  ReadonlyArray<readonly [period: "hourly" | "daily" | "weekly" | "monthly" | "yearly", n: number]>
> = {
  aggressive: [
    ["hourly", 24],
    ["daily", 7],
  ],
  balanced: [
    ["hourly", 48],
    ["daily", 30],
    ["weekly", 12],
    ["monthly", 12],
  ],
  archive: [
    ["daily", 30],
    ["weekly", 26],
    ["monthly", 24],
    ["yearly", 5],
  ],
};

/** The `restic forget` keep flags for a preset. */
export function retentionArgs(preset: BackupRetentionPreset): string[] {
  return BACKUP_RETENTION_RULES[preset].flatMap(([period, n]) => [`--keep-${period}`, String(n)]);
}

/** "Keeps the last 24 hourly, 7 daily snapshots." */
export function describeRetention(preset: BackupRetentionPreset): string {
  const parts = BACKUP_RETENTION_RULES[preset].map(([period, n]) => `${n} ${period}`);
  return `Keeps the last ${parts.join(", ")} snapshots.`;
}
