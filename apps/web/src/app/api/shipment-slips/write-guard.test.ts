import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// Ghi phiếu đi hàng tạo ra doanh số: NVKD bị chặn ở cả 4 đường ghi, trước khi đụng DB hay file.
const h = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: h.auth }));
vi.mock("@hoanggia/db", () => ({ prisma: {}, applyShipmentSlipDeliveries: vi.fn() }));

import { POST as CREATE } from "./route";
import { POST as PREVIEW } from "./import/preview/route";
import { POST as COMMIT } from "./import/commit/route";
import { POST as OCR } from "./ocr/route";

describe("quyền ghi phiếu đi hàng", () => {
  it.each([
    ["tạo phiếu", CREATE],
    ["xem trước Excel", PREVIEW],
    ["nhập Excel", COMMIT],
    ["AI đọc ảnh", OCR],
  ])("NVKD bị 403: %s", async (_name, post) => {
    h.auth.mockResolvedValue({ user: { id: "u-sales", role: "SALES" } });
    const res = await post(new NextRequest("http://localhost/api/shipment-slips", { method: "POST" }));
    expect(res.status).toBe(403);
  });
});
