import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackLinkRepository } from "../trackLinkRepository";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

beforeEach(() => vi.resetAllMocks());

describe("trackLinkRepository (#1675)", () => {
  it("lists a track's source links, primary first within each kind", async () => {
    const rows = [{ kind: "youtube", url: "https://youtu.be/x", primary: true, origin: "column" }];
    dbQuery.mockResolvedValue({ rows });

    expect(await trackLinkRepository.listForTrack("t1", 7)).toEqual(rows);

    const [sql, values] = dbQuery.mock.calls[0];
    expect(sql).toContain("is_primary AS primary");
    expect(sql).toContain("ORDER BY kind, is_primary DESC, id");
    expect(values).toEqual(["t1", 7]);
  });
});
