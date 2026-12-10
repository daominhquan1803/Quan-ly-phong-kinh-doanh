import { prisma } from "@hoanggia/db";
import { WeekPlanMetric } from "@prisma/client";
import { normalizeVN } from "./text-normalize";
import { COUNTED_LOG } from "./customer-care";
import { classifyEntries, hasCountedTrip, missingFields, RETRO_EXISTING_CHECK, WEEK_ENTRY_COMPLETE_FROM, type EntryClass, type TripStopLite } from "./week-plan-entry";
import { COUNTED_NEW_STOP_WHERE, COUNTED_STOP_WHERE, COUNTED_TRIP_WHERE } from "./business-trip-report";
import { loadStopCredits } from "./trip-credit";

/**
 * Kế hoạch làm việc tuần — theo đúng file mẫu "KẾ HOẠCH LÀM VIỆC TUẦN" anh Quân gửi (bản
 * 26/08, có thêm Trọng số + chấm điểm tuần).
 *
 * 6 đầu mục cố định (WeekPlanMetric):
 *  - 2 mục đầu (NEW_CONTACT/NEW_MEETING): NVKD tự ghi lại từng khách hàng đã liên hệ/hẹn gặp
 *    (WeekPlanResultEntry) — qua form nhập từng dòng hoặc tải file Excel theo đúng cấu trúc sheet
 *    "KẾT QUẢ" trong file mẫu.
 *  - 4 mục sau: tính TỰ ĐỘNG, không cần nhập tay —
 *      EXISTING_VISIT: lấy từ mục "Đăng ký đi công tác" (BusinessTripRequest) đã DUYỆT trong
 *        tuần — đếm số khách hàng (companyName) được đăng ký gặp mà là "khách hàng cũ" (đang mua
 *        hàng, hoặc đã dừng mua CHƯA ĐỦ 1 năm tính từ đơn hàng cuối cùng — đối chiếu company
 *        đăng ký với lịch sử Order trên toàn công ty, đúng định nghĩa "khách cũ" đã dùng cho
 *        NEW_CONTACT/NEW_MEETING/NEW_CUSTOMER_SALE). Tính điểm cho CẢ người đăng ký chính lẫn
 *        người đi cùng hỗ trợ (BusinessTripSupporter) — ai cũng được cộng nếu có tên trong
 *        chuyến đi đó, giống hệt cách BUSINESS_TRIP đang làm. Cộng thêm khách cũ được chăm sóc
 *        (CustomerCareLog liên lạc được: gọi/nhắn Zalo/gặp) trong tuần — xem careContactsForWeek.
 *      NEW_CUSTOMER_SALE: khách hàng có đơn hàng trong tuần mà CHƯA TỪNG mua hàng trước đó, hoặc
 *        đã dừng mua ít nhất 1 năm tính từ đơn hàng cuối cùng — đối chiếu lịch sử đơn hàng của
 *        khách trên TOÀN CÔNG TY (Order, mọi NVKD từng bán cho khách đó), không giới hạn riêng
 *        NVKD đang xét.
 *      NEW_QUOTE: số báo giá phát sinh trong tuần theo User.quoteAssigneeCode (QuoteRequest).
 *      BUSINESS_TRIP: số NGÀY có lượt đi công tác đã duyệt (chính hoặc hỗ trợ) trong tuần — mỗi
 *        ngày tính 1 buổi dù có nhiều lượt đi cùng ngày.
 *
 * CHỈ TIÊU (targetValue) + TRỌNG SỐ (weight) cho cả 6 mục do Quản trị viên nhập, có thể nhập
 * trước cho tuần tương lai — tổng 6 trọng số của 1 người trong 1 tuần LUÔN phải bằng 100.
 *
 * "Điểm" từng mục = tỉ lệ hoàn thành (thực tế/chỉ tiêu, KHÔNG chặn trần) × trọng số. "Tổng điểm"
 * = tổng 6 "Điểm" đó → quy về "Điểm tuần" 0/1/2 theo bậc thang (80-100 → 2, 60-79 → 1, dưới 60 →
 * 0). "Điểm tuần" của các tuần trong 1 tháng được CỘNG DỒN vào cột "Điểm tuần" của KPI tháng
 * (xem getMonthlyWeekPlanScore + apps/web/src/lib/kpi-metrics.ts).
 *
 * ĐỊNH NGHĨA "TUẦN" — CHỈ áp dụng riêng cho mục Kế hoạch làm việc tuần (khác hẳn tuần lịch/ISO
 * dùng ở chỗ khác trong app): mỗi THÁNG luôn được chia thành ĐÚNG 4 tuần, không tuần nào vắt qua
 * 2 tháng — theo đúng ví dụ anh Quân xác nhận (tháng 8/2026): Tuần 1 = 1/8-9/8, Tuần 2 = 10/8-
 * 16/8, Tuần 3 = 17/8-23/8, Tuần 4 = 24/8-31/8. Quy tắc chung: gọi M2/M3/M4 lần lượt là thứ Hai
 * thứ 2/3/4 kể từ đầu tháng (hoặc đầu tháng nếu đầu tháng đã là thứ Hai) — Tuần 1 = [ngày 1
 * tháng, M2 - 1 ngày], Tuần 2 = [M2, M3 - 1], Tuần 3 = [M3, M4 - 1], Tuần 4 = [M4, ngày cuối
 * tháng]. Phần ngày dư ở đầu/cuối tháng (khi tháng không bắt đầu đúng thứ Hai) tự động được gộp
 * vào Tuần 1/Tuần 4 tương ứng — không cần xử lý gì thêm, không tuần nào tham chiếu sang ngày của
 * tháng khác.
 */

export const WEEK_PLAN_METRICS: WeekPlanMetric[] = [
  "NEW_CONTACT",
  "NEW_MEETING",
  "EXISTING_VISIT",
  "NEW_CUSTOMER_SALE",
  "NEW_QUOTE",
  "BUSINESS_TRIP",
];

export const MANUAL_METRICS: WeekPlanMetric[] = ["NEW_CONTACT", "NEW_MEETING"];
export const AUTO_METRICS: WeekPlanMetric[] = [
  "EXISTING_VISIT",
  "NEW_CUSTOMER_SALE",
  "NEW_QUOTE",
  "BUSINESS_TRIP",
];

// Tổng trọng số 6 mục của 1 người/1 tuần luôn phải bằng mốc này.
export const WEEK_PLAN_WEIGHT_TOTAL = 100;

export function isManualMetric(m: WeekPlanMetric): boolean {
  return (MANUAL_METRICS as string[]).includes(m);
}

export const WEEK_PLAN_METRIC_LABEL: Record<WeekPlanMetric, string> = {
  NEW_CONTACT: "Số khách hàng liên hệ mới",
  NEW_MEETING: "Số khách hàng mới hẹn gặp được",
  EXISTING_VISIT: "Số khách hàng cũ liên hệ gặp thăm hỏi",
  NEW_CUSTOMER_SALE: "Số khách hàng mới bán được hàng",
  NEW_QUOTE: "Số báo giá mới",
  BUSINESS_TRIP: "Số buổi đi công tác",
};

export const WEEK_PLAN_METRIC_NOTE: Record<WeekPlanMetric, string> = {
  NEW_CONTACT:
    "Khách hàng chưa từng mua hàng, hoặc khách cũ đã dừng mua ít nhất 1 năm tính từ đơn hàng cuối cùng — NVKD tự ghi lại danh sách đã liên hệ. Mỗi khách chỉ tính 1 lần trong tháng: ghi nhiều lần, hoặc tuần sau ghi lại, hoặc NVKD khác ghi lại cùng khách, không tính thêm — khách tính cho người ghi trước.",
  NEW_MEETING:
    "Khách hàng chưa từng mua hàng, hoặc khách cũ đã dừng mua ít nhất 1 năm tính từ đơn hàng cuối cùng — NVKD tự ghi lại danh sách đã hẹn gặp. Mỗi khách chỉ tính 1 lần trong tháng, cho người ghi trước.",
  EXISTING_VISIT:
    "Tự động — đếm khách hàng cũ (đang mua hàng, hoặc dừng mua dưới 1 năm) được gặp trong Đăng ký đi công tác đã duyệt (cả người đi chính lẫn người hỗ trợ) hoặc được chăm sóc (gọi, nhắn Zalo, gặp — liên lạc được) ở trang Chăm sóc khách. Chỉ tiêu tính theo số KHÁCH KHÁC NHAU: 1 khách chăm sóc nhiều lần trong tuần vẫn tính 1.",
  NEW_CUSTOMER_SALE:
    "Tự động — đếm khách hàng có đơn trong tuần mà chưa từng mua hàng trước đó, hoặc đã dừng mua ít nhất 1 năm tính từ đơn hàng cuối cùng (đối chiếu toàn công ty).",
  NEW_QUOTE: "Tự động — đếm số báo giá phát sinh trong tuần theo dữ liệu Báo giá.",
  BUSINESS_TRIP: "Tự động — đếm số ngày có lượt đi công tác đã duyệt trong tuần (mỗi ngày tính 1 buổi).",
};

type ManualMetric = "NEW_CONTACT" | "NEW_MEETING";

/** Mục trong sheet "KẾT QUẢ" file mẫu → metric — so khớp mờ (không dấu, hoa/thường) vì cách ghi
 * có thể khác nhau đôi chút giữa các lần tải file. Chỉ còn 2 mục nhập tay — "Khách hàng cũ liên
 * hệ gặp thăm hỏi" giờ tính TỰ ĐỘNG từ Đăng ký đi công tác (xem computeAutoMetrics), không còn
 * nhận qua kênh nhập tay/import Excel này nữa — nếu file cũ vẫn còn sheet đó thì cố tình KHÔNG
 * khớp (trả null) để không tạo dữ liệu nhập tay mồ côi cho 1 metric đã chuyển sang tự động. */
export function matchMetricFromSectionLabel(label: string): ManualMetric | null {
  const n = normalizeVN(label);
  if (!n) return null;
  if (n.includes("moi") && n.includes("hen gap")) return "NEW_MEETING";
  if (n.includes("moi") && n.includes("lien he")) return "NEW_CONTACT";
  return null;
}

// ---------- "Tuần" riêng của Kế hoạch làm việc tuần — luôn đúng 4 tuần/tháng, xem docblock ----------

export interface MonthWeekRange {
  weekIndex: number; // 1..5
  start: Date;
  end: Date; // bao gồm cả ngày này (23:59:59 cùng ngày) — dùng exclusive end = end+1 ngày khi query
}

function firstMondayOnOrAfter(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = x.getDay(); // 0=CN..6=T7
  const diff = day === 1 ? 0 : day === 0 ? 1 : 8 - day;
  x.setDate(x.getDate() + diff);
  return x;
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** 4 tuần của 1 tháng — luôn phủ kín trọn tháng, không tuần nào tham chiếu ngày của tháng khác. */
export function getMonthWeekRanges(year: number, month: number): MonthWeekRange[] {
  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);
  // Tuần dương lịch Thứ Hai–Chủ nhật. Đoạn dư đầu/cuối tháng dài ≥ 4 ngày thì là tuần riêng
  // (T12/2026: 1-6/12 và 28-31/12); ngắn hơn thì gộp vào tuần kề (T8/2026: 1-9/8). Tối đa 5 tuần.
  const DAY = 86400000;
  const firstMon = firstMondayOnOrAfter(monthStart);
  const stubDays = Math.round((firstMon.getTime() - monthStart.getTime()) / DAY);
  const starts: Date[] = [monthStart];
  for (let m = stubDays >= 4 ? firstMon : addDays(firstMon, 7); m <= monthEnd; m = addDays(m, 7)) starts.push(m);
  const tailDays = Math.round((monthEnd.getTime() - starts[starts.length - 1].getTime()) / DAY) + 1;
  if (tailDays < 4 && starts.length > 1) starts.pop();
  return starts.map((start, i) => ({
    weekIndex: i + 1,
    start,
    end: i + 1 < starts.length ? addDays(starts[i + 1], -1) : monthEnd,
  }));
}

/** Tuần (theo định nghĩa riêng ở trên) chứa 1 ngày cụ thể — trả về đúng weekStart để dùng làm
 * khoá lưu WeekPlanTarget/WeekPlanResultEntry. */
export function findMonthWeekForDate(d: Date): MonthWeekRange & { year: number; month: number } {
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const ranges = getMonthWeekRanges(year, month);
  const dOnly = new Date(year, d.getMonth(), d.getDate()).getTime();
  const match = ranges.find((r) => dOnly >= r.start.getTime() && dOnly <= r.end.getTime()) ?? ranges[0];
  return { ...match, year, month };
}

/** weekStart bất kỳ (giả định là 1 trong 4 mốc chuẩn của tháng chứa nó) → khoảng ngày đầy đủ,
 * end dùng dạng EXCLUSIVE (đầu ngày hôm sau) để tiện query Prisma `lt`. */
export function weekRange(weekStartInput: Date): { start: Date; end: Date; weekIndex: number } {
  const year = weekStartInput.getFullYear();
  const month = weekStartInput.getMonth() + 1;
  const ranges = getMonthWeekRanges(year, month);
  const key = new Date(year, weekStartInput.getMonth(), weekStartInput.getDate()).getTime();
  const match = ranges.find((r) => r.start.getTime() === key) ?? findMonthWeekForDate(weekStartInput);
  return { start: match.start, end: addDays(match.end, 1), weekIndex: match.weekIndex };
}

/** Chuẩn hoá 1 ngày bất kỳ về đúng weekStart của tuần (định nghĩa riêng) chứa nó — dùng khi
 * lưu WeekPlanResultEntry từ 1 ngày cụ thể (entryDate) hoặc khi FE truyền lên 1 ngày trong tuần
 * muốn xem thay vì đúng weekStart. */
export function snapToWeekStart(d: Date): Date {
  return findMonthWeekForDate(d).start;
}

/**
 * Thời điểm KHOÁ nhập kết quả của 1 tuần (đầu ngày sau hạn — tức "hết ngày" hạn chót): NVKD chỉ
 * được nhập/sửa/xoá/tải file cho tuần này chậm nhất đến hết ngày THỨ HAI của tuần kế tiếp; sau đó
 * chỉ Quản trị viên được nhập bổ sung (anh Quân chốt 19/09/2026). Tuần 4 của tháng kết thúc cuối
 * tháng nên "tuần kế tiếp" là Tuần 1 tháng sau — thứ Hai của tuần đó là thứ Hai đầu tiên của
 * tháng sau (Tuần 1 có thể bắt đầu giữa tuần, lấy thứ Hai đầu tiên kể từ ngày bắt đầu).
 */
export function weekEntryLockAt(weekStartInput: Date): Date {
  const { end } = weekRange(weekStartInput); // end EXCLUSIVE = đầu tuần kế tiếp
  return addDays(firstMondayOnOrAfter(end), 1);
}

export function isWeekEntryLocked(weekStartInput: Date, now: Date = new Date()): boolean {
  return now.getTime() >= weekEntryLockAt(weekStartInput).getTime();
}

/** Ngày hạn chót (hết ngày này thì khoá) của 1 tuần — dùng để hiển thị. */
export function weekEntryDeadlineDay(weekStartInput: Date): Date {
  return addDays(weekEntryLockAt(weekStartInput), -1);
}

export function weekLockedMessage(weekStartInput: Date): string {
  const d = weekEntryDeadlineDay(weekStartInput);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `Tuần này đã khoá nhập liệu (hạn chót hết ngày ${dd}/${mm}/${d.getFullYear()}) — chỉ Quản trị viên nhập bổ sung được`;
}

/** Tuần liền trước/sau — có thể nhảy sang tháng khác (Tuần 1 lùi 1 = Tuần 4 tháng trước, Tuần 4
 * tiến 1 = Tuần 1 tháng sau). */
export function adjacentWeekStart(weekStart: Date, direction: 1 | -1): Date {
  const { year, month, weekIndex } = findMonthWeekForDate(weekStart);
  const cur = getMonthWeekRanges(year, month);
  const targetIndex = weekIndex + direction;
  if (targetIndex >= 1 && targetIndex <= cur.length) return cur[targetIndex - 1].start;
  // Sang tháng kề: lùi = tuần cuối tháng trước, tiến = tuần 1 tháng sau (Date tự xử lý qua năm).
  const other = getMonthWeekRanges(year, month + direction);
  return direction < 0 ? other[other.length - 1].start : other[0].start;
}

function fmtDM(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function formatWeekLabel(weekStart: Date): string {
  const { year, month, weekIndex, start, end } = findMonthWeekForDate(weekStart);
  return `Tuần ${weekIndex} tháng ${month} (${fmtDM(start)} – ${fmtDM(end)}/${year})`;
}

// ---------- Chấm điểm 1 tuần: Tổng điểm (0-100+) → Điểm tuần (0/1/2) ----------

export function weekGradeFromTotalPoints(totalPoints: number): 0 | 1 | 2 {
  if (totalPoints >= 80) return 2;
  if (totalPoints >= 60) return 1;
  return 0;
}

// ---------- Danh sách nhân viên áp dụng (cùng quy ước với Kế hoạch kinh doanh/KPI) ----------

// Đơn mẫu được đồng bộ với giá trị 0. Chỉ lọc từ tuần 07/12/2026 để điểm tuần cũ không đổi (anh Quân chốt 08/12/2026).
const SAMPLE_FILTER_FROM = new Date("2026-12-07T00:00:00+07:00");
export const realOrderWhere = (weekStart: Date) => (weekStart >= SAMPLE_FILTER_FROM ? { totalValue: { gt: 0 } } : {});

export async function getEligibleEmployees() {
  return prisma.user.findMany({
    where: { active: true, amisEmployeeCode: { not: null }, includeInSalesStats: true },
    select: { id: true, name: true, quoteAssigneeCode: true },
    orderBy: { name: "asc" },
  });
}

// ---------- Tính tự động 4 mục cuối ----------

type AutoCounts = Record<"EXISTING_VISIT" | "NEW_CUSTOMER_SALE" | "NEW_QUOTE" | "BUSINESS_TRIP", number>;

/** Với mỗi tên công ty đi gặp (NVKD ghi tên tắt), tìm ngày đơn hàng gần nhất TRƯỚC `before` của
 * khách có tên đầy đủ CHỨA tên đó (so khớp đã chuẩn hoá) — dùng chung cho phần đếm EXISTING_VISIT
 * và phần liệt kê chi tiết, để 2 nơi luôn khớp nhau. */
async function lastPriorOrderForVisitedCompanies(companyNames: Set<string>, before: Date): Promise<Map<string, Date>> {
  const result = new Map<string, Date>();
  if (companyNames.size === 0) return result;
  const priorOrderNames = await prisma.order.groupBy({
    by: ["customerName"],
    where: { orderDate: { lt: before } },
    _max: { orderDate: true },
  });
  const normalizedPriorOrders = priorOrderNames
    .filter((p): p is typeof p & { _max: { orderDate: Date } } => p._max.orderDate !== null)
    .map((p) => ({ norm: normalizeVN(p.customerName), date: p._max.orderDate }));
  for (const company of companyNames) {
    const normCompany = normalizeVN(company);
    if (normCompany.length < 3) continue;
    let best: Date | null = null;
    for (const o of normalizedPriorOrders) {
      if (o.norm.includes(normCompany) && (!best || o.date > best)) best = o.date;
    }
    if (best) result.set(company, best);
  }
  return result;
}

/** Lượt chăm sóc (gọi / nhắn Zalo / gặp, liên lạc được) trong tuần với khách CŨ — cộng vào
 * EXISTING_VISIT (anh Quân chốt 23/10/2026: NVKD nhắn tin khách cũ cũng tính). Mỗi khách tính 1
 * lần/NVKD/tuần; khách đã có trong danh sách đi công tác (tên tắt nằm trong tên đầy đủ) thì bỏ qua
 * để không đếm trùng. */
async function careContactsForWeek(employeeIds: string[], start: Date, end: Date) {
  const logs = await prisma.customerCareLog.findMany({
    where: { employeeId: { in: employeeIds }, createdAt: { gte: start, lt: end }, outcome: { not: "NO_CONTACT" }, ...COUNTED_LOG },
    select: { employeeId: true, channel: true, note: true, createdAt: true, customer: { select: { customerCode: true, customerName: true } } },
    orderBy: { createdAt: "asc" },
  });
  const codes = Array.from(new Set(logs.map((l) => l.customer.customerCode)));
  const names = Array.from(new Set(logs.map((l) => l.customer.customerName)));
  const [byCode, byName] = codes.length
    ? await Promise.all([
        prisma.order.groupBy({ by: ["customerCode"], where: { customerCode: { in: codes }, orderDate: { lt: start } }, _max: { orderDate: true } }),
        prisma.order.groupBy({ by: ["customerName"], where: { customerName: { in: names }, orderDate: { lt: start } }, _max: { orderDate: true } }),
      ])
    : [[], []];
  const lastByCode = new Map(byCode.map((p) => [p.customerCode, p._max.orderDate]));
  const lastByName = new Map(byName.map((p) => [p.customerName, p._max.orderDate]));
  const latest = (a?: Date | null, b?: Date | null) => (a && b ? (a > b ? a : b) : (a ?? b ?? null));
  const byEmployee = new Map<string, Map<string, { name: string; date: Date; channel: string; note: string | null; lastPrior: Date | null }>>();
  for (const l of logs) {
    const m = byEmployee.get(l.employeeId) ?? new Map();
    byEmployee.set(l.employeeId, m);
    if (m.has(l.customer.customerCode)) continue;
    m.set(l.customer.customerCode, {
      name: l.customer.customerName,
      date: l.createdAt,
      channel: l.channel,
      note: l.note,
      lastPrior: latest(lastByCode.get(l.customer.customerCode), lastByName.get(l.customer.customerName)),
    });
  }
  return byEmployee;
}

const coveredByTrip = (customerName: string, tripCompanies: Iterable<string>) => {
  const n = normalizeVN(customerName);
  for (const c of tripCompanies) {
    const nc = normalizeVN(c);
    if (nc.length >= 3 && n.includes(nc)) return true;
  }
  return false;
};

const CARE_CHANNEL_VN: Record<string, string> = { CALL: "Gọi điện", ZALO: "Nhắn Zalo", MEET: "Gặp" };

async function computeAutoMetrics(
  weekStart: Date,
  employees: { id: string; quoteAssigneeCode: string | null }[]
): Promise<Map<string, AutoCounts>> {
  const { start, end } = weekRange(weekStart);
  const employeeIds = employees.map((e) => e.id);
  const result = new Map<string, AutoCounts>(
    employeeIds.map((id) => [id, { EXISTING_VISIT: 0, NEW_CUSTOMER_SALE: 0, NEW_QUOTE: 0, BUSINESS_TRIP: 0 }])
  );
  if (employeeIds.length === 0) return result;
  const oneYearBeforeStart = new Date(start);
  oneYearBeforeStart.setFullYear(oneYearBeforeStart.getFullYear() - 1);

  // ---- NEW_CUSTOMER_SALE ----
  // "Khách hàng mới" là đặc tính của khách với CÔNG TY (không riêng NVKD nào) — chưa từng mua,
  // hoặc lần mua gần nhất cách đây >= 1 năm. Nên bước 2 đối chiếu lịch sử KHÔNG lọc theo
  // salesEmployeeId, lấy trên toàn bộ Order (đúng dữ liệu đã đồng bộ từ AMIS CRM).
  const weekOrders = await prisma.order.findMany({
    where: { orderDate: { gte: start, lt: end }, salesEmployeeId: { in: employeeIds }, ...realOrderWhere(start) },
    select: { salesEmployeeId: true, customerName: true },
  });
  const pairsByEmployee = new Map<string, Set<string>>();
  const allWeekCustomerNames = new Set<string>();
  for (const o of weekOrders) {
    if (!o.salesEmployeeId) continue;
    if (!pairsByEmployee.has(o.salesEmployeeId)) pairsByEmployee.set(o.salesEmployeeId, new Set());
    pairsByEmployee.get(o.salesEmployeeId)!.add(o.customerName);
    allWeekCustomerNames.add(o.customerName);
  }
  const lastPriorOrderByCustomer = new Map<string, Date>();
  if (allWeekCustomerNames.size > 0) {
    const priorOrders = await prisma.order.groupBy({
      by: ["customerName"],
      where: { customerName: { in: Array.from(allWeekCustomerNames) }, orderDate: { lt: start }, ...realOrderWhere(start) },
      _max: { orderDate: true },
    });
    for (const p of priorOrders) {
      if (p._max.orderDate) lastPriorOrderByCustomer.set(p.customerName, p._max.orderDate);
    }
  }
  for (const [employeeId, customerSet] of pairsByEmployee) {
    let newCount = 0;
    for (const customerName of customerSet) {
      const lastPrior = lastPriorOrderByCustomer.get(customerName);
      if (!lastPrior || lastPrior <= oneYearBeforeStart) newCount++;
    }
    result.get(employeeId)!.NEW_CUSTOMER_SALE = newCount;
  }

  // ---- EXISTING_VISIT: khách hàng CŨ được đăng ký đi công tác gặp trong tuần (chính + hỗ trợ) ----
  // Cùng định nghĩa "khách cũ" như NEW_CONTACT/NEW_MEETING/NEW_CUSTOMER_SALE, chỉ đảo ngược điều
  // kiện: có đơn hàng trước tuần này (company-wide) mà lần mua gần nhất CÒN TRONG VÒNG 1 năm.
  // 1 buổi đi công tác (BusinessTripRequest) có thể có NHIỀU khách hàng (BusinessTripStop) — mỗi
  // khách ghé trong buổi đó là 1 công ty riêng, đếm qua quan hệ stops thay vì field companyName cũ
  // (đã bỏ khỏi BusinessTripRequest khi tách model, xem schema.prisma).
  // Điểm dừng mới (có người đi gặp riêng, anh Quân chốt 31/10/2026): mỗi điểm dừng tính riêng cho người đi gặp + người hỗ trợ của điểm dừng đó.
  const stopCredits = await loadStopCredits({ start, end, employeeIds });
  const [primaryVisits, supporterVisits] = await Promise.all([
    prisma.businessTripRequest.findMany({
      where: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end }, employeeId: { in: employeeIds } },
      select: { employeeId: true, stops: { where: COUNTED_STOP_WHERE, select: { companyName: true } } },
    }),
    prisma.businessTripSupporter.findMany({
      where: { trip: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end } }, employeeId: { in: employeeIds } },
      select: { employeeId: true, trip: { select: { stops: { where: COUNTED_STOP_WHERE, select: { companyName: true } } } } },
    }),
  ]);
  // Gộp theo tên đã chuẩn hoá để "Pmj" và "PMJ" là 1 khách (mỗi khách tính 1 lần/tuần dù ghi nhiều lần hay khác kiểu chữ).
  const visitCompaniesByEmployee = new Map<string, Set<string>>();
  const allVisitCompanyNames = new Set<string>();
  const addVisitCompany = (empId: string, company: string) => {
    if (!visitCompaniesByEmployee.has(empId)) visitCompaniesByEmployee.set(empId, new Set());
    const set = visitCompaniesByEmployee.get(empId)!;
    if ([...set].some((c) => normalizeVN(c) === normalizeVN(company))) return;
    set.add(company);
    allVisitCompanyNames.add(company);
  };
  for (const v of primaryVisits) for (const s of v.stops) addVisitCompany(v.employeeId, s.companyName);
  for (const v of supporterVisits) for (const s of v.trip.stops) addVisitCompany(v.employeeId, s.companyName);
  for (const c of stopCredits) addVisitCompany(c.employeeId, c.companyName);
  // So khớp CHÍNH XÁC customerName sẽ bỏ sót gần hết trong thực tế: NVKD ghi tên tắt/thân mật lúc
  // đăng ký đi công tác (vd "Pmj"), trong khi Order.customerName đồng bộ từ AMIS luôn là tên pháp
  // nhân đầy đủ (vd "CÔNG TY CỔ PHẦN PMJ GREENTECH") — đã xác nhận qua dữ liệu thật (anh Quân báo
  // buổi đi của Tùng gặp "Pmj" không được tính khách cũ dù công ty này có đơn hàng gần đây). Đổi
  // sang so khớp theo CHỨA chuỗi con đã chuẩn hoá (bỏ dấu/hoa-thường) — tên khách ghé PHẢI là 1
  // đoạn nằm trong tên đầy đủ của khách hàng trong Order, đúng chiều thực tế quan sát được.
  // ponytail: heuristic substring 1 chiều, có thể khớp nhầm nếu tên khách viết quá ngắn/chung
  // chung (vd "Việt", "Vina") trùng nhiều công ty khác nhau — nếu phát sinh sai lệch rõ, nâng cấp
  // lên so khớp có trọng số/độ dài tối thiểu chặt hơn thay vì quay lại exact-match (đã biết là sai).
  const [lastPriorOrderByVisitedCompany, careByEmployee] = await Promise.all([
    lastPriorOrderForVisitedCompanies(allVisitCompanyNames, start),
    careContactsForWeek(employeeIds, start, end),
  ]);
  for (const employeeId of employeeIds) {
    const companySet = visitCompaniesByEmployee.get(employeeId) ?? new Set<string>();
    let existingCount = 0;
    for (const company of companySet) {
      const lastPrior = lastPriorOrderByVisitedCompany.get(company);
      if (lastPrior && lastPrior > oneYearBeforeStart) existingCount++;
    }
    for (const c of careByEmployee.get(employeeId)?.values() ?? []) {
      if (c.lastPrior && c.lastPrior > oneYearBeforeStart && !coveredByTrip(c.name, companySet)) existingCount++;
    }
    result.get(employeeId)!.EXISTING_VISIT = existingCount;
  }

  // ---- NEW_QUOTE ----
  const codeToEmployee = new Map(
    employees.filter((e) => e.quoteAssigneeCode).map((e) => [e.quoteAssigneeCode as string, e.id])
  );
  if (codeToEmployee.size > 0) {
    const monthsTouched = new Set<string>();
    for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
      monthsTouched.add(`${d.getFullYear()}-${d.getMonth() + 1}`);
    }
    const quotes = await prisma.quoteRequest.findMany({
      where: {
        OR: Array.from(monthsTouched).map((k) => {
          const [y, m] = k.split("-").map(Number);
          return { year: y, month: m };
        }),
        assigneeRaw: { in: Array.from(codeToEmployee.keys()) },
      },
      select: { year: true, month: true, requestDay: true, assigneeRaw: true },
    });
    for (const q of quotes) {
      if (q.requestDay == null || !q.assigneeRaw) continue;
      const qd = new Date(q.year, q.month - 1, q.requestDay);
      if (qd < start || qd >= end) continue;
      const empId = codeToEmployee.get(q.assigneeRaw);
      if (!empId) continue;
      result.get(empId)!.NEW_QUOTE += 1;
    }
  }

  // ---- BUSINESS_TRIP: số ngày có lượt đi đã duyệt (chính + hỗ trợ), mỗi ngày tính 1 buổi ----
  const [primaryTrips, supporterTrips] = await Promise.all([
    prisma.businessTripRequest.findMany({
      where: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end }, employeeId: { in: employeeIds } },
      select: { employeeId: true, visitDate: true },
    }),
    prisma.businessTripSupporter.findMany({
      where: { trip: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end } }, employeeId: { in: employeeIds } },
      select: { employeeId: true, trip: { select: { visitDate: true } } },
    }),
  ]);
  const dateSetByEmployee = new Map<string, Set<string>>();
  const addDate = (empId: string, date: Date) => {
    if (!dateSetByEmployee.has(empId)) dateSetByEmployee.set(empId, new Set());
    dateSetByEmployee.get(empId)!.add(date.toISOString().slice(0, 10));
  };
  for (const t of primaryTrips) addDate(t.employeeId, t.visitDate);
  for (const t of supporterTrips) addDate(t.employeeId, t.trip.visitDate);
  for (const c of stopCredits) addDate(c.employeeId, c.visitDate);
  for (const [empId, dates] of dateSetByEmployee) result.get(empId)!.BUSINESS_TRIP = dates.size;

  return result;
}

const COMPANY_NOISE = /\b(cong ty|cty|tnhh|co phan|cp|mtv|mot thanh vien|trach nhiem huu han|san xuat|thuong mai|dich vu|sx|tm|dv)\b/g;
/** Tên công ty rút gọn để so khớp tên NVKD gõ ("Cty ABC") với tên pháp nhân trong đơn ("CÔNG TY TNHH ABC"). */
export const coreName = (s: string) =>
  normalizeVN(s)
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(COMPANY_NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Với mỗi tên khách NVKD ghi, tìm lần mua gần nhất TRƯỚC `before` của khách khớp tên (đơn hàng trong app — chỉ có từ 01/04/2026 — và
 * hoá đơn công nợ, có từ trước đó). Khớp khi tên rút gọn trùng nhau hoặc cái này nằm trong cái kia (tối thiểu 4 ký tự).
 */
export async function lastPurchaseByName(names: string[], before: Date): Promise<Map<string, { date: Date; customerName: string }>> {
  const out = new Map<string, { date: Date; customerName: string }>();
  if (names.length === 0) return out;
  const [orders, invoices, amisHistory] = await Promise.all([
    prisma.order.groupBy({ by: ["customerName"], where: { orderDate: { lt: before }, ...realOrderWhere(before) }, _max: { orderDate: true } }),
    prisma.debtInvoice.groupBy({ by: ["customerName"], where: { invoiceDate: { lt: before } }, _max: { invoiceDate: true } }),
    // Lịch sử mua trên AMIS CRM (cả trước 01/04/2026) — chỉ có ngày gần nhất, nên chỉ dùng được khi nó trước `before`.
    prisma.customerPurchaseHistory.findMany({ where: { lastOrderAt: { lt: before } }, select: { accountName: true, lastOrderAt: true } }),
  ]);
  const history: { core: string; name: string; date: Date }[] = [];
  for (const o of orders) if (o._max.orderDate) history.push({ core: coreName(o.customerName), name: o.customerName, date: o._max.orderDate });
  for (const i of invoices) if (i._max.invoiceDate) history.push({ core: coreName(i.customerName), name: i.customerName, date: i._max.invoiceDate });
  for (const h of amisHistory) history.push({ core: coreName(h.accountName), name: h.accountName, date: h.lastOrderAt });
  for (const name of names) {
    const c = coreName(name);
    if (c.length < 3) continue;
    let best: { date: Date; customerName: string } | null = null;
    for (const h of history) {
      if (h.core.length < 3) continue;
      const same = h.core === c;
      const contains = c.length >= 4 && h.core.length >= 4 && (h.core.includes(c) || c.includes(h.core));
      if ((same || contains) && (!best || h.date > best.date)) best = { date: h.date, customerName: h.name };
    }
    if (best) out.set(name, best);
  }
  return out;
}

/**
 * Dòng nhập tay của `weekStart` kèm trạng thái (tính / chưa đủ / trùng khách). Trùng khách xét trong cả THÁNG và giữa các NVKD
 * (người ghi trước được tính) nên nạp mọi NVKD, mọi tuần của tháng tới tuần này — xem classifyEntries.
 */
export async function loadWeekEntries(employeeIds: string[], weekStart: Date, metric?: WeekPlanMetric) {
  if (employeeIds.length === 0) return [];
  const wanted = new Set(employeeIds);
  const monthStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), 1);
  const rows = await prisma.weekPlanResultEntry.findMany({
    where: { weekStart: { gte: monthStart, lte: weekStart }, ...(metric ? { metric } : {}) },
    orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
  });
  // Khách đang mua của công ty (đơn gần nhất trong vòng 1 năm trước tuần của dòng) không phải "khách mới" — tra theo từng tuần.
  const retroRows = rows.some((r) => r.entryDate >= RETRO_EXISTING_CHECK.from && r.entryDate < WEEK_ENTRY_COMPLETE_FROM);
  const retroIds = new Set(
    retroRows
      ? (await prisma.user.findMany({ select: { id: true, name: true } })).filter((u) => normalizeVN(u.name) === RETRO_EXISTING_CHECK.employeeName).map((u) => u.id)
      : []
  );
  const checkExisting = (r: { employeeId: string; entryDate: Date }) =>
    r.entryDate >= WEEK_ENTRY_COMPLETE_FROM || (retroIds.has(r.employeeId) && r.entryDate >= RETRO_EXISTING_CHECK.from);
  const byWeek = new Map<number, typeof rows>();
  for (const r of rows) {
    if (!checkExisting(r)) continue;
    (byWeek.get(r.weekStart.getTime()) ?? byWeek.set(r.weekStart.getTime(), []).get(r.weekStart.getTime())!).push(r);
  }
  const lastOf = new Map<string, { date: Date; customerName: string }>();
  for (const [ws, list] of byWeek) {
    const found = await lastPurchaseByName(Array.from(new Set(list.map((r) => r.customerName))), new Date(ws));
    for (const r of list) {
      const hit = found.get(r.customerName);
      if (hit) lastOf.set(r.id, hit);
    }
  }
  // "KH mới hẹn gặp được" chỉ tính khi có đăng ký công tác đã duyệt (điểm dừng khớp công ty, ngày đi từ ngày ghi) — chính + hỗ trợ.
  const needsTrip = (r: { metric: string; entryDate: Date }) => r.metric === "NEW_MEETING" && r.entryDate >= WEEK_ENTRY_COMPLETE_FROM;
  const meetingRows = rows.filter(needsTrip);
  const tripStops: TripStopLite[] = [];
  if (meetingRows.length > 0) {
    const empIds = Array.from(new Set(meetingRows.map((r) => r.employeeId)));
    const minVisit = new Date(Math.min(...meetingRows.map((r) => r.entryDate.getTime())) - 12 * 3600_000);
    const [primary, supporter] = await Promise.all([
      prisma.businessTripRequest.findMany({
        where: { ...COUNTED_TRIP_WHERE, visitDate: { gte: minVisit }, employeeId: { in: empIds } },
        select: { employeeId: true, visitDate: true, stops: { where: COUNTED_STOP_WHERE, select: { companyName: true } } },
      }),
      prisma.businessTripSupporter.findMany({
        where: { trip: { ...COUNTED_TRIP_WHERE, visitDate: { gte: minVisit } }, employeeId: { in: empIds } },
        select: { employeeId: true, trip: { select: { visitDate: true, stops: { where: COUNTED_STOP_WHERE, select: { companyName: true } } } } },
      }),
    ]);
    for (const t of primary) for (const s of t.stops) tripStops.push({ employeeId: t.employeeId, visitDate: t.visitDate, companyName: s.companyName });
    for (const t of supporter) for (const s of t.trip.stops) tripStops.push({ employeeId: t.employeeId, visitDate: t.trip.visitDate, companyName: s.companyName });
    for (const c of await loadStopCredits({ start: minVisit, end: new Date("2100-01-01T00:00:00Z"), employeeIds: empIds })) {
      tripStops.push({ employeeId: c.employeeId, visitDate: c.visitDate, companyName: c.companyName });
    }
  }
  const status = classifyEntries(
    rows.map((r) => ({
      ...r,
      checkExisting: checkExisting(r),
      lastOrderDate: lastOf.get(r.id)?.date ?? null,
      lastOrderCustomer: lastOf.get(r.id)?.customerName ?? null,
      tripOk: needsTrip(r) ? hasCountedTrip(r, tripStops) : undefined,
    }))
  );
  const firstIds = Array.from(new Set([...status.values()].map((s) => s.firstEmployeeId).filter((x): x is string => !!x)));
  const names = new Map(
    (firstIds.length ? await prisma.user.findMany({ where: { id: { in: firstIds } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name])
  );
  return rows
    .filter((r) => r.weekStart.getTime() === weekStart.getTime() && wanted.has(r.employeeId))
    .map((r) => {
      const c = status.get(r.id) as EntryClass;
      return { ...r, ...c, firstEmployeeName: c.firstEmployeeId && c.firstEmployeeId !== r.employeeId ? names.get(c.firstEmployeeId) ?? null : null };
    });
}

// ---------- Báo cáo tiến độ (target vs actual vs trọng số/điểm) ----------

export interface WeekPlanMetricCell {
  target: number;
  actual: number;
  weight: number;
  point: number; // (actual/target, không chặn trần) × weight
}

export interface WeekPlanReportRow {
  employeeId: string;
  employeeName: string;
  metrics: Record<WeekPlanMetric, WeekPlanMetricCell>;
  totalTarget: number;
  totalActual: number;
  totalWeight: number;
  totalPoints: number; // tổng "Điểm" 6 mục — thang 0-100(+)
  weekGrade: 0 | 1 | 2; // "Điểm tuần" quy đổi từ totalPoints
}

export async function getWeekPlanReport(
  weekStartInput: Date,
  onlyEmployeeId?: string
): Promise<{ weekStart: Date; rows: WeekPlanReportRow[] }> {
  const { start } = weekRange(weekStartInput);
  const allEmployees = await getEligibleEmployees();
  const employees = onlyEmployeeId ? allEmployees.filter((e) => e.id === onlyEmployeeId) : allEmployees;
  const employeeIds = employees.map((e) => e.id);

  const [targets, manualCounts, autoMetrics] = await Promise.all([
    employeeIds.length
      ? prisma.weekPlanTarget.findMany({ where: { weekStart: start, employeeId: { in: employeeIds } } })
      : Promise.resolve([]),
    loadWeekEntries(employeeIds, start),
    computeAutoMetrics(start, employees),
  ]);

  const targetMap = new Map(targets.map((t) => [`${t.employeeId}:${t.metric}`, t.targetValue]));
  const weightMap = new Map(targets.map((t) => [`${t.employeeId}:${t.metric}`, t.weight]));
  // Dòng nhập tay chỉ tính khi đủ thông tin và không trùng khách đã ghi trong tháng — xem week-plan-entry.ts.
  const manualMap = new Map<string, number>();
  for (const c of manualCounts) {
    if (c.status !== "COUNTED") continue;
    const k = `${c.employeeId}:${c.metric}`;
    manualMap.set(k, (manualMap.get(k) ?? 0) + 1);
  }

  const rows: WeekPlanReportRow[] = employees.map((e) => {
    const metrics = {} as Record<WeekPlanMetric, WeekPlanMetricCell>;
    let totalTarget = 0;
    let totalActual = 0;
    let totalWeight = 0;
    let totalPoints = 0;
    for (const m of WEEK_PLAN_METRICS) {
      const target = targetMap.get(`${e.id}:${m}`) ?? 0;
      const weight = weightMap.get(`${e.id}:${m}`) ?? 0;
      const actual = isManualMetric(m)
        ? manualMap.get(`${e.id}:${m}`) ?? 0
        : (autoMetrics.get(e.id)?.[m as keyof AutoCounts] ?? 0);
      const point = target > 0 ? (actual / target) * weight : 0;
      metrics[m] = { target, actual, weight, point: Math.round(point * 10) / 10 };
      totalTarget += target;
      totalActual += actual;
      totalWeight += weight;
      totalPoints += point;
    }
    totalPoints = Math.round(totalPoints * 10) / 10;
    return {
      employeeId: e.id,
      employeeName: e.name,
      metrics,
      totalTarget,
      totalActual,
      totalWeight,
      totalPoints,
      weekGrade: weekGradeFromTotalPoints(totalPoints),
    };
  });

  return { weekStart: start, rows };
}

// ---------- Điểm tuần cộng dồn cho KPI tháng ----------

/** Tổng "Điểm tuần" (0/1/2 mỗi tuần) của 4 tuần thuộc đúng tháng này — dùng cho cột "Điểm tuần"
 * của KPI tháng (apps/web/src/lib/kpi-metrics.ts). Luôn duyệt đúng 4 tuần vì "tuần" ở đây định
 * nghĩa theo tháng (xem docblock đầu file), không phụ thuộc số tuần lịch thật của tháng đó. */
export async function getMonthlyWeekPlanScore(employeeId: string, year: number, month: number): Promise<number> {
  const ranges = getMonthWeekRanges(year, month);
  let total = 0;
  for (const r of ranges) {
    const { rows } = await getWeekPlanReport(r.start, employeeId);
    total += rows[0]?.weekGrade ?? 0;
  }
  // Tháng có 5 tuần: quy về thang 4 tuần (tối đa 8đ) để tổng KPI vẫn tối đa 100.
  return ranges.length > 4 ? Math.round(((total * 4) / ranges.length) * 10) / 10 : total;
}

// ---------- Giao chỉ tiêu + trọng số (chỉ Quản trị viên) ----------

export async function setWeekPlanTargets(
  weekStartInput: Date,
  createdById: string,
  items: { employeeId: string; metric: WeekPlanMetric; targetValue: number; weight: number }[]
): Promise<void> {
  const { start } = weekRange(weekStartInput);
  if (items.length === 0) return;
  await prisma.$transaction(
    items.map((it) =>
      prisma.weekPlanTarget.upsert({
        where: {
          employeeId_weekStart_metric: { employeeId: it.employeeId, weekStart: start, metric: it.metric },
        },
        create: {
          employeeId: it.employeeId,
          weekStart: start,
          metric: it.metric,
          targetValue: Math.max(0, Math.round(it.targetValue)),
          weight: Math.max(0, Math.round(it.weight)),
          createdById,
        },
        update: {
          targetValue: Math.max(0, Math.round(it.targetValue)),
          weight: Math.max(0, Math.round(it.weight)),
          createdById,
        },
      })
    )
  );
}

// ---------- Danh sách chi tiết của từng ô trong Báo cáo tiến độ ----------

export interface WeekPlanDetailItem {
  date: string | null; // ISO
  title: string;
  subtitle: string | null;
  note: string | null;
  // false = có xuất hiện trong tuần nhưng KHÔNG được tính vào số "thực tế" (vd khách đã dừng mua
  // ≥ 1 năm lại được xếp "khách cũ", hoặc ngược lại) — vẫn liệt kê để NVKD hiểu vì sao không tính.
  counted: boolean;
}

const fmtVN = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

/** Liệt kê các dòng tạo nên con số "thực tế" của 1 mục trong 1 tuần — cùng định nghĩa/nguồn dữ
 * liệu với getWeekPlanReport/computeAutoMetrics. */
export async function getWeekPlanMetricDetail(
  weekStartInput: Date,
  employeeId: string,
  metric: WeekPlanMetric
): Promise<WeekPlanDetailItem[]> {
  const { start, end } = weekRange(weekStartInput);
  const oneYearBeforeStart = new Date(start);
  oneYearBeforeStart.setFullYear(oneYearBeforeStart.getFullYear() - 1);

  if (metric === "NEW_CONTACT" || metric === "NEW_MEETING") {
    const entries = await loadWeekEntries([employeeId], start, metric);
    return entries.map((e) => ({
      date: e.entryDate.toISOString(),
      title: e.customerName,
      subtitle: e.address,
      note:
        [
          e.contactInfo ? `LH: ${e.contactInfo}` : null,
          e.need ? `Nhu cầu: ${e.need}` : null,
          e.workDone ? `Đã làm: ${e.workDone}` : null,
          e.nextAction ? `Tiếp theo: ${e.nextAction}${e.nextActionAt ? ` (hẹn ${fmtVN(e.nextActionAt)})` : ""}` : null,
          e.content,
          e.productInterest ? `Quan tâm: ${e.productInterest}` : null,
          e.status === "INCOMPLETE" ? `Không tính: thiếu ${missingFields(e).join(", ")}` : null,
          e.status === "EXISTING"
            ? `Không tính: khách đã mua hàng của công ty (đơn gần nhất ${fmtVN(e.lastOrderDate!)}${e.lastOrderCustomer ? ` — ${e.lastOrderCustomer}` : ""}). Chỉ tính khách chưa từng mua hoặc ngừng mua từ 1 năm`
            : null,
          e.status === "NO_TRIP" ? "Không tính: chưa có đăng ký công tác đã duyệt đi gặp khách này (từ ngày ghi nhận trở đi). Có đăng ký được duyệt thì tự tính" : null,
          e.status === "DUPLICATE" ? `Không tính: khách này đã được ${e.firstEmployeeName ?? "bạn"} ghi ngày ${fmtVN(e.firstDate!)} — mỗi khách chỉ tính 1 lần/tháng, cho người ghi trước` : null,
        ]
          .filter(Boolean)
          .join(" · ") || null,
      counted: e.status === "COUNTED",
    }));
  }

  if (metric === "NEW_CUSTOMER_SALE") {
    const orders = await prisma.order.findMany({
      where: { orderDate: { gte: start, lt: end }, salesEmployeeId: employeeId, ...realOrderWhere(start) },
      select: { customerName: true, orderDate: true, totalValue: true },
      orderBy: { orderDate: "asc" },
    });
    const byCustomer = new Map<string, { firstDate: Date | null; count: number; total: number }>();
    for (const o of orders) {
      const cur = byCustomer.get(o.customerName) ?? { firstDate: o.orderDate, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(o.totalValue);
      byCustomer.set(o.customerName, cur);
    }
    const names = Array.from(byCustomer.keys());
    const prior = names.length
      ? await prisma.order.groupBy({
          by: ["customerName"],
          where: { customerName: { in: names }, orderDate: { lt: start }, ...realOrderWhere(start) },
          _max: { orderDate: true },
        })
      : [];
    const lastPrior = new Map(prior.filter((p) => p._max.orderDate).map((p) => [p.customerName, p._max.orderDate as Date]));
    const items = names.map((name) => {
      const info = byCustomer.get(name)!;
      const last = lastPrior.get(name);
      const isNew = !last || last <= oneYearBeforeStart;
      return {
        date: info.firstDate ? info.firstDate.toISOString() : null,
        title: name,
        subtitle: `${info.count} đơn · ${Math.round(info.total).toLocaleString("vi-VN")}đ`,
        note: last ? `Đơn gần nhất trước tuần: ${fmtVN(last)}${isNew ? " (dừng mua ≥ 1 năm)" : " — khách cũ đang mua, không tính"}` : "Chưa từng mua trước đó",
        counted: isNew,
      };
    });
    return items.sort((a, b) => Number(b.counted) - Number(a.counted));
  }

  if (metric === "EXISTING_VISIT" || metric === "BUSINESS_TRIP") {
    const [primary, supporter] = await Promise.all([
      prisma.businessTripRequest.findMany({
        where: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end }, employeeId },
        select: { visitDate: true, stops: { where: COUNTED_STOP_WHERE, select: { companyName: true, content: true }, orderBy: { orderIndex: "asc" } } },
      }),
      prisma.businessTripSupporter.findMany({
        where: { trip: { ...COUNTED_TRIP_WHERE, visitDate: { gte: start, lt: end } }, employeeId },
        select: { trip: { select: { visitDate: true, stops: { where: COUNTED_STOP_WHERE, select: { companyName: true, content: true }, orderBy: { orderIndex: "asc" } } } } },
      }),
    ]);
    // Điểm dừng mới: người đi gặp riêng (vai "Đi gặp") hoặc người hỗ trợ của điểm dừng (vai "Hỗ trợ").
    const attendeeCredits = await prisma.businessTripStop.findMany({
      where: {
        ...COUNTED_NEW_STOP_WHERE,
        trip: { status: "APPROVED", visitDate: { gte: start, lt: end } },
        OR: [{ attendeeId: employeeId }, { supporters: { some: { employeeId } } }],
      },
      select: { companyName: true, content: true, attendeeId: true, trip: { select: { visitDate: true } } },
      orderBy: { orderIndex: "asc" },
    });
    const trips = [
      ...primary.map((t) => ({ ...t, role: "Đi chính" })),
      ...supporter.map((t) => ({ ...t.trip, role: "Hỗ trợ" })),
      ...attendeeCredits.map((s) => ({
        visitDate: s.trip.visitDate,
        stops: [{ companyName: s.companyName, content: s.content }],
        role: s.attendeeId === employeeId ? "Đi gặp" : "Hỗ trợ",
      })),
    ];

    if (metric === "BUSINESS_TRIP") {
      // Mỗi NGÀY có lượt đi đã duyệt tính 1 buổi (gộp nhiều lượt cùng ngày thành 1 dòng).
      const byDay = new Map<string, { date: Date; companies: string[]; roles: Set<string> }>();
      for (const t of trips) {
        const key = t.visitDate.toISOString().slice(0, 10);
        const cur = byDay.get(key) ?? { date: t.visitDate, companies: [], roles: new Set<string>() };
        for (const s of t.stops) cur.companies.push(s.companyName);
        cur.roles.add(t.role);
        byDay.set(key, cur);
      }
      return Array.from(byDay.values())
        .sort((a, b) => a.date.getTime() - b.date.getTime())
        .map((d) => ({
          date: d.date.toISOString(),
          title: d.companies.join(", ") || "(chưa ghi công ty)",
          subtitle: Array.from(d.roles).join(" + "),
          note: null,
          counted: true,
        }));
    }

    // EXISTING_VISIT — mỗi công ty tính 1 lần trong tuần dù ghé nhiều lần.
    const firstVisit = new Map<string, { date: Date; content: string; role: string }>();
    for (const t of trips) {
      for (const s of t.stops) {
        if (![...firstVisit.keys()].some((c) => normalizeVN(c) === normalizeVN(s.companyName))) firstVisit.set(s.companyName, { date: t.visitDate, content: s.content, role: t.role });
      }
    }
    const [lastPrior, careByEmployee] = await Promise.all([
      lastPriorOrderForVisitedCompanies(new Set(firstVisit.keys()), start),
      careContactsForWeek([employeeId], start, end),
    ]);
    const careItems: WeekPlanDetailItem[] = Array.from(careByEmployee.get(employeeId)?.values() ?? [])
      .filter((c) => !coveredByTrip(c.name, firstVisit.keys()))
      .map((c) => {
        const isExisting = !!c.lastPrior && c.lastPrior > oneYearBeforeStart;
        return {
          date: c.date.toISOString(),
          title: c.name,
          subtitle: `Chăm sóc · ${CARE_CHANNEL_VN[c.channel] ?? c.channel}${c.note ? ` · ${c.note}` : ""}`,
          note: isExisting
            ? `Khách cũ — đơn gần nhất ${fmtVN(c.lastPrior!)}`
            : c.lastPrior
              ? `Không tính: đã dừng mua ≥ 1 năm (đơn cuối ${fmtVN(c.lastPrior)})`
              : "Không tính: chưa có đơn hàng trước tuần này (đơn hàng trong app có từ 01/04/2026)",
          counted: isExisting,
        };
      });
    return Array.from(firstVisit.entries())
      .map(([company, v]): WeekPlanDetailItem => {
        const last = lastPrior.get(company);
        const isExisting = !!last && last > oneYearBeforeStart;
        return {
          date: v.date.toISOString(),
          title: company,
          subtitle: `${v.role} · ${v.content}`,
          note: isExisting
            ? `Khách cũ — đơn gần nhất ${fmtVN(last!)}`
            : last
              ? `Không tính: đã dừng mua ≥ 1 năm (đơn cuối ${fmtVN(last)}) — tính là khách mới`
              : "Không tính: không tìm thấy đơn hàng nào khớp tên công ty này (khách chưa từng mua, hoặc tên ghi khác tên trong đơn hàng)",
          counted: isExisting,
        };
      })
      .concat(careItems)
      .sort((a, b) => Number(b.counted) - Number(a.counted));
  }

  // NEW_QUOTE
  const user = await prisma.user.findUnique({ where: { id: employeeId }, select: { quoteAssigneeCode: true } });
  if (!user?.quoteAssigneeCode) return [];
  const monthsTouched = new Set<string>();
  for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) monthsTouched.add(`${d.getFullYear()}-${d.getMonth() + 1}`);
  const quotes = await prisma.quoteRequest.findMany({
    where: {
      OR: Array.from(monthsTouched).map((k) => {
        const [y, m] = k.split("-").map(Number);
        return { year: y, month: m };
      }),
      assigneeRaw: user.quoteAssigneeCode,
    },
    select: { year: true, month: true, requestDay: true, customerName: true, productInterest: true },
  });
  return quotes
    .filter((q) => q.requestDay != null)
    .map((q) => ({ q, d: new Date(q.year, q.month - 1, q.requestDay as number) }))
    .filter(({ d }) => d >= start && d < end)
    .sort((a, b) => a.d.getTime() - b.d.getTime())
    .map(({ q, d }) => ({
      date: d.toISOString(),
      title: q.customerName,
      subtitle: q.productInterest,
      note: null,
      counted: true,
    }));
}
