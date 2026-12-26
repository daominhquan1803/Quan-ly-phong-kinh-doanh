import { describe, it, expect, vi, beforeEach } from "vitest";

// Prisma giả trong bộ nhớ: đủ cho luồng kiểu mua và loadCarePlan.
const h = vi.hoisted(() => {
  const state = { customers: [] as any[], changes: [] as any[], orders: [] as any[], seq: 0 };
  const match = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
      if (k === "decision") return !state.changes.some((c) => c.requestId === row.id);
      if (v && typeof v === "object" && "not" in v) return (row[k] ?? null) !== v.not;
      if (v && typeof v === "object") return true;
      return (row[k] ?? null) === v;
    });
  const newestFirst = () => [...state.changes].reverse();
  const withRelations = (c: any) => ({ ...c, patternChanges: newestFirst().filter((x) => x.customerId === c.id), mergedFrom: [] });
  const customer = () => state.customers;
  const models: Record<string, any> = {
    customer: {
      findUnique: async ({ where }: any) => customer().find((c) => c.id === where.id) ?? null,
      findMany: async ({ where }: any) => (where?.mergedIntoId?.in || where?.mergedIntoId?.not === null ? [] : customer().filter((c) => match(c, where)).map(withRelations)),
      update: async ({ where, data }: any) => Object.assign(customer().find((c) => c.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const rows = customer().filter((c) => match(c, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
    },
    buyingPatternChange: {
      create: async ({ data }: any) => {
        if (data.requestId && state.changes.some((c) => c.requestId === data.requestId)) throw new Error("unique requestId");
        const row = { id: `ch${++state.seq}`, createdAt: new Date(), reviewDate: null, ...data };
        state.changes.push(row);
        return row;
      },
      findFirst: async ({ where }: any) => {
        const row = state.changes.find((c) => match(c, where));
        return row ? { ...row, customer: customer().find((c) => c.id === row.customerId) } : null;
      },
      findMany: async ({ where }: any) =>
        state.changes.filter((c) => match(c, where)).map((r) => ({ ...r, customer: customer().find((c) => c.id === r.customerId) })),
    },
    order: { findMany: async () => state.orders },
    user: { findMany: async () => [{ id: "s1", name: "Sale 1", role: "SALES" }, { id: "boss", name: "Quân", role: "ADMIN" }] },
  };
  const prisma: any = new Proxy(
    { $transaction: async (fn: any) => fn(prisma) },
    { get: (t: any, k: string) => t[k] ?? models[k] ?? { findMany: async () => [] } }
  );
  return { state, prisma };
});

vi.mock("@hoanggia/db", async (original) => ({ ...(await original<object>()), prisma: h.prisma }));

import { expireBuyingPatterns, loadForcedTouchIds, deliveryMonths, parseReviewDate } from "@hoanggia/db";
import { changePattern, decidePatternRequest, getPatternReport } from "./buying-pattern-service";
import { loadCarePlan } from "./customer-care-plan";

const NOW = new Date("2026-12-26T03:00:00Z");
const sales = { id: "s1", isAdmin: false, isBoss: false };
const other = { id: "s2", isAdmin: false, isBoss: false };
const boss = { id: "boss", isAdmin: true, isBoss: true };
const c1 = () => h.state.customers[0];
const delivery = (day: string, code = "KH1") => ({ customerCode: code, customerName: "Khách 1", actualDeliveryDate: new Date(day), orderDate: new Date(day), totalValue: 100 });
const ask = () => changePattern(sales, "c1", { buyingPattern: "PROJECT", reason: "Theo dự án nhà máy mới" }, NOW);
const touched = async (now = NOW) => (await loadCarePlan({}, now)).customers.map((c) => c.id);

beforeEach(() => {
  h.state.customers = [
    { id: "c1", customerCode: "KH1", customerName: "Khách 1", salesEmployeeId: "s1", buyingPattern: "REGULAR", seasonMonths: [], seasonLeadMonths: 2, mergedIntoId: null, lockedAt: null },
  ];
  h.state.changes = [];
  // Một đơn để khách có hạng trong lịch chạm (đơn trong tháng 10, chưa đủ 2 tháng giao hàng).
  h.state.orders = [delivery("2026-10-05T03:00:00Z")];
});

describe("yêu cầu và duyệt", () => {
  it("NVKD xin đổi: chờ duyệt, khách vẫn REGULAR và vẫn trong danh sách chạm", async () => {
    expect(await ask()).toEqual({ pending: true });
    expect(c1().buyingPattern).toBe("REGULAR");
    expect(await touched()).toEqual(["c1"]);
    expect((await getPatternReport(NOW)).pending).toHaveLength(1);
    await expect(ask()).rejects.toMatchObject({ status: 409 });
  });

  it("thiếu lý do hoặc ngày xem lại quá 180 ngày thì từ chối", async () => {
    await expect(changePattern(sales, "c1", { buyingPattern: "PROJECT" }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(changePattern(sales, "c1", { buyingPattern: "PROJECT", reason: "x", reviewDate: "2027-07-01" }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it("ADMIN duyệt: đổi nhãn, ra khỏi danh sách chạm, thêm dòng lịch sử (không sửa dòng cũ)", async () => {
    await ask();
    const request = { ...h.state.changes[0] };
    await decidePatternRequest(boss, request.id, { approve: true, reviewDate: "2027-01-31" }, NOW);
    expect(c1().buyingPattern).toBe("PROJECT");
    expect(h.state.changes[0]).toEqual(request);
    expect(h.state.changes[1]).toMatchObject({ status: "APPROVED", requestedById: "s1", decidedById: "boss", requestId: request.id });
    expect(await touched()).toEqual([]);
    await expect(decidePatternRequest(boss, request.id, { approve: false }, NOW)).rejects.toMatchObject({ status: 409 });
  });

  it("ADMIN từ chối: giữ nguyên", async () => {
    await ask();
    await decidePatternRequest(boss, h.state.changes[0].id, { approve: false }, NOW);
    expect(c1().buyingPattern).toBe("REGULAR");
    expect((await getPatternReport(NOW)).pending).toHaveLength(0);
  });

  it("ADMIN tự đổi có hiệu lực ngay, vẫn ghi lịch sử; NVKD đổi về REGULAR không cần duyệt", async () => {
    await changePattern(boss, "c1", { buyingPattern: "SEASONAL", seasonMonths: [6] }, NOW);
    expect(c1().buyingPattern).toBe("SEASONAL");
    expect(h.state.changes[0]).toMatchObject({ status: "APPROVED", decidedById: "boss" });
    expect(await changePattern(sales, "c1", { buyingPattern: "REGULAR" }, NOW)).toEqual({ pending: false });
    expect(c1().buyingPattern).toBe("REGULAR");
    expect(h.state.changes[1]).toMatchObject({ status: "REVERTED", requestedById: "s1" });
  });
});

describe("quyền", () => {
  it("SALES không đụng được khách người khác và không duyệt được", async () => {
    await expect(changePattern(other, "c1", { buyingPattern: "PROJECT", reason: "x" }, NOW)).rejects.toMatchObject({ status: 404 });
    await ask();
    await expect(decidePatternRequest(sales, h.state.changes[0].id, { approve: true }, NOW)).rejects.toMatchObject({ status: 403 });
  });

  it("ADMIN không phải mức FULL cũng phải xin duyệt", async () => {
    const operator = { id: "op", isAdmin: true, isBoss: false };
    expect(await changePattern(operator, "c1", { buyingPattern: "PROJECT", reason: "x" }, NOW)).toEqual({ pending: true });
    expect(c1().buyingPattern).toBe("REGULAR");
  });
});

describe("hết hạn", () => {
  it("quá ngày xem lại: vào lại danh sách chạm ngay, job trả về REGULAR đúng 1 lần", async () => {
    await changePattern(boss, "c1", { buyingPattern: "PROJECT", reviewDate: "2027-01-10" }, NOW);
    const before = new Date("2027-01-10T10:00:00Z");
    const after = new Date("2027-01-11T01:00:00Z");
    expect(await expireBuyingPatterns(h.prisma, before)).toEqual([]);
    expect(await touched(after)).toEqual(["c1"]);
    expect(await expireBuyingPatterns(h.prisma, after)).toEqual(["c1"]);
    expect(await expireBuyingPatterns(h.prisma, after)).toEqual([]);
    expect(c1().buyingPattern).toBe("REGULAR");
    expect(h.state.changes.at(-1)).toMatchObject({ status: "EXPIRED", toPattern: "REGULAR" });
  });

  it("ngày xem lại mặc định là 60 ngày", () => {
    expect(parseReviewDate(undefined, NOW)!.toISOString().slice(0, 10)).toBe("2027-02-24");
  });
});

describe("chốt chặn đi hàng", () => {
  beforeEach(async () => {
    await changePattern(boss, "c1", { buyingPattern: "PROJECT" }, NOW);
  });

  it("giao 1 tháng (nhiều đơn): vẫn miễn chạm", async () => {
    h.state.orders = [delivery("2026-11-02T03:00:00Z"), delivery("2026-11-20T03:00:00Z")];
    expect([...(await loadForcedTouchIds(h.prisma, NOW))]).toEqual([]);
    expect(await touched()).toEqual([]);
  });

  it("giao 2 tháng: vẫn vào danh sách chạm dù nhãn dự án, hiện ở mục chốt chặn", async () => {
    h.state.orders = [delivery("2026-10-20T03:00:00Z"), delivery("2026-11-20T03:00:00Z", "C.KH1")];
    expect([...(await loadForcedTouchIds(h.prisma, NOW))]).toEqual(["c1"]);
    expect(await touched()).toEqual(["c1"]);
    expect((await getPatternReport(NOW)).gated.map((r) => r.customerId)).toEqual(["c1"]);
    expect(c1().buyingPattern).toBe("PROJECT");
  });

  it("cửa sổ 3 tháng = tháng này và 2 tháng trước, theo giờ VN", () => {
    const at = (s: string) => Date.parse(s);
    expect(deliveryMonths([at("2026-09-30T10:00:00Z"), at("2026-12-01T03:00:00Z")], NOW)).toBe(1);
    expect(deliveryMonths([at("2026-09-30T18:00:00Z"), at("2026-12-01T03:00:00Z")], NOW)).toBe(2);
  });
});
