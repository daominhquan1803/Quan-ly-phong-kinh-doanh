import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ auth: vi.fn(), findFirst: vi.fn(), create: vi.fn(), noteCreate: vi.fn(), noteClose: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({
  normalizeCustomerCode: (s: string) => s,
  prisma: { customer: { findFirst: h.findFirst }, customerContact: { create: h.create }, keyNote: { create: h.noteCreate, updateMany: h.noteClose } },
}));

import { POST as addContact } from "./contacts/route";
import { PATCH as closeNote, POST as addNote } from "./notes/route";

const req = (body: unknown) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) });
const params = { params: { customerId: "c1" } };
const as = (role: string, id: string, accessLevel = "FULL") => h.auth.mockResolvedValue({ user: { id, role, accessLevel } });
const contact = { name: "Chị Lan", roles: ["BUYER"] };

beforeEach(() => {
  vi.clearAllMocks();
  h.findFirst.mockResolvedValue({ id: "c1", customerCode: "C1", customerName: "K", salesEmployeeId: "u1" });
  h.create.mockResolvedValue({ id: "p1" });
  h.noteCreate.mockResolvedValue({ id: "n1" });
});

describe("quyền API khách trọng điểm", () => {
  it("NVKD không phụ trách: 403, không ghi", async () => {
    as("SALES", "u2");
    expect((await addContact(req(contact), params)).status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });
  it("NVKD phụ trách ghi được", async () => {
    as("SALES", "u1");
    expect((await addContact(req(contact), params)).status).toBe(200);
  });
  it("VIEWER không ghi được", async () => {
    as("ADMIN", "v", "VIEWER");
    expect((await addContact(req(contact), params)).status).toBe(403);
  });
  it("NVKD phụ trách chỉ gỡ được lưu ý quan trọng", async () => {
    h.noteClose.mockResolvedValue({ count: 1 });
    as("SALES", "u1");
    expect((await closeNote(req({ id: "n1" }), params)).status).toBe(200);
    expect(h.noteClose.mock.calls[0][0].where.type).toBe("ATTENTION");
    as("SALES", "u2");
    expect((await closeNote(req({ id: "n1" }), params)).status).toBe(403);
  });
  it("chỉ đạo chỉ ADMIN FULL", async () => {
    as("ADMIN", "o", "OPERATOR");
    expect((await addNote(req({ type: "DIRECTIVE", content: "x" }), params)).status).toBe(403);
    as("SALES", "u1");
    expect((await addNote(req({ type: "NEED_BOSS", content: "x" }), params)).status).toBe(200);
  });
});
