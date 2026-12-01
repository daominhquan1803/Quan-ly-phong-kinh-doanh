import { describe, it, expect, vi, beforeEach } from "vitest";

// Prisma giả: 1 dòng PO 10 cái, giá trị 1000, đã giao 4.
const h = vi.hoisted(() => {
  const line: Record<string, unknown> = {};
  const cancellations: Record<string, unknown>[] = [];
  const prisma = {
    poTrackingLine: {
      findUnique: async () => ({ ...line }),
      findMany: async () => [{ ...line }],
      update: async ({ data }: { data: object }) => Object.assign(line, data),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
        if (where.cancelledQty !== line.cancelledQty) return { count: 0 };
        Object.assign(line, data);
        return { count: 1 };
      },
    },
    poLineCancellation: {
      create: async ({ data }: { data: object }) => cancellations.push({ id: `C${cancellations.length + 1}`, revokedAt: null, ...data }),
      findMany: async () => cancellations.filter((c) => !c.revokedAt),
      findUnique: async ({ where }: { where: { id: string } }) => cancellations.find((c) => c.id === where.id),
      update: async ({ where, data }: { where: { id: string }; data: object }) => Object.assign(cancellations.find((c) => c.id === where.id)!, data),
    },
    poDeliveryEvent: { aggregate: async () => ({ _sum: { quantity: 4, value: 400 } }) },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
  };
  return { line, cancellations, prisma };
});
vi.mock("../../../../packages/db/src/index", () => ({ prisma: h.prisma }));

import { cancelPoLines, restoreCancellation, setLineStock } from "../../../../packages/db/src/po-line-state";
import { effectiveDeadline } from "../../../../packages/db/src/po-delivery-sync";
import { onTimeRate, owedQty } from "./delivery-late";

const actor = { userId: "u1", name: "NV A" };
const input = { reason: "KHACH_KHONG_LAY" as const, source: "PKD" as const, note: null };
const requested = new Date("2026-11-01T00:00:00+07:00");

beforeEach(() => {
  h.cancellations.length = 0;
  Object.assign(h.line, {
    id: "L1",
    itemCode: "A",
    statusRaw: "Đang thực hiện",
    poValue: 1000,
    poQuantity: 10,
    baselineDeliveredQty: 0,
    baselineDeliveredValue: 0,
    baselineClosed: false,
    manuallyClosed: false,
    isSample: false,
    importBatch: null,
    totalDeliveredQty: 4,
    remainingQty: 6,
    remainingValue: 600,
    cancelledQty: 0,
    cancelledValue: 0,
    cancelledForLate: false,
    isStock: false,
  });
});

describe("huỷ hàng", () => {
  it("huỷ một phần: trừ đúng số và giá trị còn nợ, dòng vẫn mở", async () => {
    await cancelPoLines([{ lineId: "L1", qty: 2 }], input, actor);
    expect(h.line).toMatchObject({ remainingQty: 4, remainingValue: 400, cancelledQty: 2, statusRaw: "Đang thực hiện" });
  });

  it("huỷ hết rồi khôi phục: đóng dòng, mở lại, vẫn giữ lịch sử", async () => {
    await cancelPoLines([{ lineId: "L1" }], input, actor);
    expect(h.line).toMatchObject({ remainingQty: 0, remainingValue: 0, cancelledValue: 600, statusRaw: "Kết thúc" });
    expect(await restoreCancellation("C1", actor)).toBe(true);
    expect(h.line).toMatchObject({ remainingQty: 6, remainingValue: 600, cancelledQty: 0, statusRaw: "Đang thực hiện" });
    expect(h.cancellations).toHaveLength(1);
  });

  it("THẤT BẠI: huỷ quá số còn nợ thì báo lỗi, không ghi gì", async () => {
    const r = await cancelPoLines([{ lineId: "L1", qty: 7 }], input, actor);
    expect(r.count).toBe(0);
    expect(r.errors[0]).toContain("không quá 6");
    expect(h.cancellations).toHaveLength(0);
  });

  it("KPI: phần huỷ được trừ, trừ khi huỷ vì mình giao trễ", () => {
    expect(owedQty({ poQuantity: 10, cancelledQty: 6 })).toBe(4);
    expect(owedQty({ poQuantity: 10, cancelledQty: 6, cancelledForLate: true })).toBe(10);
  });

  it("huỷ vì giao trễ vẫn tính là không đúng hạn", () => {
    const line = { dueOn: requested, isOpen: false, poQuantity: 10, deliveredQty: 0, lastDeliveryOn: null, oldPo: false };
    const since = new Date("2026-10-01");
    expect(onTimeRate([line], since, new Date("2026-12-01")).total).toBe(0);
    expect(onTimeRate([{ ...line, cancelledForLate: true }], since, new Date("2026-12-01"))).toMatchObject({ onTime: 0, total: 1 });
  });
});

describe("đơn tồn", () => {
  it("không có hạn; có đợt hẹn thì tính hạn tới khi giao đủ đợt đó", async () => {
    await setLineStock(["L1"], true, actor, "giao theo lịch khách");
    expect(effectiveDeadline(requested, null, h.line)).toBeNull();

    const date = new Date("2026-12-15T00:00:00+07:00");
    await setLineStock(["L1"], true, actor, "khách hẹn lấy", { date, qty: { L1: 3 } });
    expect(effectiveDeadline(requested, null, h.line)).toEqual(date);
    h.line.totalDeliveredQty = 7;
    expect(effectiveDeadline(requested, null, h.line)).toBeNull();
  });

  it("bỏ tồn thì trở lại hạn cũ", async () => {
    await setLineStock(["L1"], true, actor, "giao theo lịch khách");
    await setLineStock(["L1"], false, actor);
    expect(effectiveDeadline(requested, null, h.line)).toEqual(requested);
  });
});
