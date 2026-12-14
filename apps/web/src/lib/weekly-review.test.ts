import { describe, it, expect } from "vitest";
import { effectiveReason, flagsOf, funnelOf, vnDayStart, type ReviewQuote } from "./weekly-review";

const at = (d: string, t = "09:00") => new Date(`${d}T${t}:00+07:00`);
const now = at("2026-12-14");
const quote = (o: Partial<ReviewQuote> = {}): ReviewQuote => ({
  status: "NEGOTIATING",
  statusRaw: "DA_CO_GIA_L1",
  requestedAt: at("2026-12-01"),
  quotedL1At: at("2026-12-03"),
  quotedL2At: null,
  quotedL3At: null,
  completedAt: null,
  stageSince: at("2026-12-10"),
  sourceUpdatedAt: at("2026-12-10"),
  nextAction: "Gọi khách",
  nextActionAt: at("2026-12-15", "00:00"),
  followUpAt: at("2026-12-11"),
  lostReason: null,
  lostNote: null,
  lostReasonApp: null,
  lostNoteApp: null,
  ...o,
});

describe("flagsOf", () => {
  it("đơn đúng hẹn, mới cập nhật: không nhãn nào", () => {
    expect(flagsOf(quote(), now)).toEqual([]);
  });
  it("hẹn hôm qua là quá hẹn, hẹn hôm nay thì chưa", () => {
    expect(vnDayStart(now)).toEqual(at("2026-12-14", "00:00"));
    expect(flagsOf(quote({ nextActionAt: at("2026-12-13", "00:00") }), now)).toEqual(["OVERDUE"]);
    expect(flagsOf(quote({ nextActionAt: at("2026-12-14", "00:00") }), now)).toEqual([]);
  });
  it("ngưỡng kẹt theo bước", () => {
    const stuck = (statusRaw: string, since: string) =>
      flagsOf(quote({ statusRaw, stageSince: at(since), sourceUpdatedAt: now, followUpAt: now }), now);
    expect(stuck("DANG_TINH_GIA", "2026-12-10")).toEqual(["STUCK_PRICE"]);
    expect(stuck("DANG_TINH_GIA", "2026-12-11")).toEqual([]);
    expect(stuck("CHO_BO_SUNG_THONG_TIN", "2026-12-11")).toEqual(["STUCK_INFO"]);
    expect(stuck("DA_CO_GIA_L2", "2026-11-29")).toEqual(["STUCK_CUSTOMER"]);
    expect(stuck("DA_CO_GIA_L2", "2026-11-30")).toEqual([]);
  });
  it("im 7 ngày và đổi bước sau lần hẹn cuối", () => {
    const old = quote({ sourceUpdatedAt: at("2026-12-05"), followUpAt: at("2026-12-05"), stageSince: at("2026-12-04") });
    expect(flagsOf(old, now)).toEqual(["SILENT"]);
    expect(flagsOf(quote({ stageSince: at("2026-12-12") }), now)).toEqual(["NO_NEXT"]);
  });
  it("thua thiếu lý do khi là Khác mà không ghi chú", () => {
    const lost = (o: Partial<ReviewQuote>) => flagsOf(quote({ status: "LOST", ...o }), now);
    expect(lost({ lostReasonApp: "KHAC" })).toEqual(["LOST_NO_REASON"]);
    expect(lost({ lostReasonApp: null })).toEqual(["LOST_NO_REASON"]);
    expect(lost({ lostReasonApp: "KHAC", lostNoteApp: "hết ngân sách" })).toEqual([]);
    expect(lost({ lostReasonApp: "GIA_CAO" })).toEqual([]);
  });
});

describe("effectiveReason", () => {
  it("lý do CRM thắng mã app; mã lạ thành OTHER", () => {
    expect(effectiveReason({ lostReason: "QUALITY", lostReasonApp: "GIA_CAO" })).toBe("QUALITY");
    expect(effectiveReason({ lostReason: null, lostReasonApp: "DOI_THU_RE_HON" })).toBe("COMPETITOR_CHEAPER");
    expect(effectiveReason({ lostReason: null, lostReasonApp: "HUY_KHAC" })).toBe("OTHER");
  });
});

describe("funnelOf", () => {
  it("đếm bước và số ngày trung bình", () => {
    const f = funnelOf([
      quote(),
      quote({ status: "WON", completedAt: at("2026-12-07") }),
      quote({ status: "LOST", quotedL1At: null }),
    ]);
    expect(f).toMatchObject({ total: 3, quoted: 2, won: 1, lost: 1, open: 1, daysToQuote: 2, daysToWin: 4 });
  });
});
