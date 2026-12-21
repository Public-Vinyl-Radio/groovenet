import { describe, expect, it } from "vitest";
import { BACKUP_RETENTION_PRESETS } from "@/types/backup";
import { BACKUP_RETENTION_RULES, describeRetention, retentionArgs } from "../backupRetention";

describe("backup retention (#1446)", () => {
  it("turns each preset into restic keep flags", () => {
    expect(retentionArgs("aggressive")).toEqual(["--keep-hourly", "24", "--keep-daily", "7"]);
    expect(retentionArgs("balanced")).toEqual([
      "--keep-hourly",
      "48",
      "--keep-daily",
      "30",
      "--keep-weekly",
      "12",
      "--keep-monthly",
      "12",
    ]);
    expect(retentionArgs("archive")).toEqual([
      "--keep-daily",
      "30",
      "--keep-weekly",
      "26",
      "--keep-monthly",
      "24",
      "--keep-yearly",
      "5",
    ]);
  });

  it("describes what each preset keeps from the same rules", () => {
    expect(describeRetention("aggressive")).toBe("Keeps the last 24 hourly, 7 daily snapshots.");
    for (const preset of BACKUP_RETENTION_PRESETS) {
      for (const [period, n] of BACKUP_RETENTION_RULES[preset]) {
        expect(describeRetention(preset)).toContain(`${n} ${period}`);
      }
    }
  });
});
