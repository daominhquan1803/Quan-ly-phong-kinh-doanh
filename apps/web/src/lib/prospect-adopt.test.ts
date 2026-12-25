import { describe, expect, it, vi } from "vitest";

const { findFirst, findMany } = vi.hoisted(() => ({ findFirst: vi.fn(), findMany: vi.fn() }));
vi.mock("@hoanggia/db", () => ({ prisma: { leadProspect: { findFirst, findMany } } }));

import { adoptExisting } from "./prospect-track-data";

describe("adoptExisting", () => {
  it("chỉ nhận khách của lần đồng bộ mới nhất", async () => {
    findFirst.mockResolvedValue({ importBatchId: "lead-2" });
    findMany.mockResolvedValue([]);
    await adoptExisting("u", "2026-12-25");
    expect(findMany).toHaveBeenCalledWith({ where: { appOwned: false, assigneeId: { not: null }, importBatchId: "lead-2" } });
  });

  it("chưa đồng bộ lần nào thì không nhận ai", async () => {
    findMany.mockClear();
    findFirst.mockResolvedValue(null);
    expect(await adoptExisting("u", "2026-12-25")).toEqual({ adopted: 0 });
    expect(findMany).not.toHaveBeenCalled();
  });
});
