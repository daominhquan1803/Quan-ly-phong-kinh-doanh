import { describe, it, expect, vi } from "vitest";
import { fetchLeadSheetXlsx } from "./lead-sheet-source";

const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const okPrivate = () => new Response(JSON.stringify({ ok: true, xlsxBase64: xlsxBytes.toString("base64") }), { status: 200 });
const okPublic = () => new Response(xlsxBytes, { status: 200, headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
const cfg = { sheetId: "SID", exportUrl: "https://script.example/exec", exportToken: "tok" };

describe("fetchLeadSheetXlsx", () => {
  it("dùng Apps Script khi có cấu hình, gửi khoá trong thân POST (không nằm trên URL)", async () => {
    const f = vi.fn(async () => okPrivate());
    const buf = await fetchLeadSheetXlsx(cfg, f as never);
    expect(buf.equals(xlsxBytes)).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://script.example/exec");
    expect(url).not.toContain("tok");
    expect(JSON.parse(init.body as string)).toEqual({ action: "export", token: "tok" });
  });
  it("không cấu hình thì dùng link công khai", async () => {
    const f = vi.fn(async () => okPublic());
    await fetchLeadSheetXlsx({ sheetId: "SID" }, f as never);
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("https://docs.google.com/spreadsheets/d/SID/export?format=xlsx");
  });
  it("Apps Script lỗi thì rơi về link công khai", async () => {
    const f = vi.fn(async (url: string) => (url.includes("script.example") ? new Response(JSON.stringify({ ok: false, error: "token" }), { status: 200 }) : okPublic()));
    const buf = await fetchLeadSheetXlsx(cfg, f as never);
    expect(buf.equals(xlsxBytes)).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("tắt dự phòng thì báo lỗi, không gọi link công khai", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "token" }), { status: 200 }));
    await expect(fetchLeadSheetXlsx({ ...cfg, publicFallback: false }, f as never)).rejects.toThrow(/Apps Script/);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("dữ liệu không phải xlsx thì bị từ chối", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, xlsxBase64: Buffer.from("hello world").toString("base64") }), { status: 200 }));
    await expect(fetchLeadSheetXlsx({ ...cfg, publicFallback: false }, f as never)).rejects.toThrow(/xlsx/);
  });
});
