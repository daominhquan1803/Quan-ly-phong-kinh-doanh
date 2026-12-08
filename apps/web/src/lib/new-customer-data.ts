/** Khách hàng mới: nạp từ Kế hoạch tuần và đọc đơn hàng để biết khách đã mua chưa. */
import { prisma } from "@hoanggia/db";
import { getEligibleEmployees, loadWeekEntries } from "./week-plan";
import { WEEK_ENTRY_COMPLETE_FROM } from "./week-plan-entry";
import { DAY, dueFrom, companyKey, nameKeyOf, type OrderLite } from "./new-customer";

/** Thêm khách được tính ở "Khách hàng mới liên hệ" mà chưa có hồ sơ. Công ty đã có hồ sơ (so theo companyKey) thì giữ người ghi trước. */
export async function syncNewCustomers(): Promise<number> {
  const [entries, existing] = await Promise.all([
    prisma.weekPlanResultEntry.findMany({
      where: { metric: "NEW_CONTACT", entryDate: { gte: WEEK_ENTRY_COMPLETE_FROM } },
      select: { weekStart: true, customerName: true },
    }),
    prisma.newCustomer.findMany({ select: { nameKey: true } }),
  ]);
  const known = new Set(existing.map((e) => companyKey(e.nameKey)));
  const weeks = [...new Set(entries.filter((e) => !known.has(companyKey(e.customerName))).map((e) => e.weekStart.getTime()))].sort((a, b) => a - b);
  if (weeks.length === 0) return 0;

  const employeeIds = (await getEligibleEmployees()).map((e) => e.id);
  let created = 0;
  for (const week of weeks) {
    const rows = (await loadWeekEntries(employeeIds, new Date(week), "NEW_CONTACT"))
      .filter((r) => r.status === "COUNTED" && r.entryDate >= WEEK_ENTRY_COMPLETE_FROM && !known.has(companyKey(r.customerName)))
      .sort((a, b) => a.entryDate.getTime() - b.entryDate.getTime())
      // Một công ty ghi hai cách viết trong cùng tuần: giữ dòng ghi trước.
      .filter((r) => !known.has(companyKey(r.customerName)) && !!known.add(companyKey(r.customerName)));
    if (rows.length === 0) continue;
    const res = await prisma.newCustomer.createMany({
      skipDuplicates: true,
      data: rows.map((r) => ({
        nameKey: nameKeyOf(r.customerName),
        customerName: r.customerName.trim(),
        employeeId: r.employeeId,
        contactedAt: r.entryDate,
        contactName: r.contactName,
        contactPhone: r.contactPhone,
        need: r.need,
        nextAction: r.nextAction,
        nextActionAt: r.nextActionAt,
        dueAt: dueFrom(r.entryDate),
      })),
    });
    created += res.count;
  }
  return created;
}

/** Đơn từ ngày liên hệ sớm nhất, cộng các đơn đã gắn tay. */
export async function loadOrdersFor(customers: { contactedAt: Date; orderId: string | null }[]): Promise<OrderLite[]> {
  if (customers.length === 0) return [];
  const from = new Date(Math.min(...customers.map((c) => c.contactedAt.getTime())) - DAY);
  const linked = customers.map((c) => c.orderId).filter((x): x is string => !!x);
  const orders = await prisma.order.findMany({
    where: { OR: [{ orderDate: { gte: from } }, { id: { in: linked } }] },
    select: { id: true, orderCode: true, customerName: true, orderDate: true, totalValue: true, status: true },
  });
  return orders.flatMap((o) => (o.orderDate ? [{ ...o, orderDate: o.orderDate, totalValue: Number(o.totalValue) }] : []));
}
