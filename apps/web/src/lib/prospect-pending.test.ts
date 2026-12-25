import { describe, expect, it, vi } from "vitest";

const { findFirst, count } = vi.hoisted(() => ({ findFirst: vi.fn(), count: vi.fn() }));
vi.mock("@hoanggia/db", () => ({ prisma: { leadProspect: { findFirst, count } } }));

import { countPendingAdopt } from "./prospect-track-data";

describe("countPendingAdopt", () => {
  it("đếm khách chưa chuyển của lần đồng bộ mới nhất", async () => {
    findFirst.mockResolvedValue({ importBatchId: "lead-9" });
    count.mockResolvedValue(3);
    expect(await countPendingAdopt()).toBe(3);
    expect(count).toHaveBeenCalledWith({ where: { appOwned: false, assigneeId: { not: null }, importBatchId: "lead-9" } });
  });
  it("chưa đồng bộ lần nào thì 0", async () => {
    findFirst.mockResolvedValue(null);
    expect(await countPendingAdopt()).toBe(0);
  });
});
