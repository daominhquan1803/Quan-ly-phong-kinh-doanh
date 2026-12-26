import { prisma, expireBuyingPatterns, loadExemptCustomers } from "@hoanggia/db";
import { logger } from "../logger";

const REMIND_DAYS = 7;

/** 8h mỗi ngày: trả khách quá hạn xem lại về REGULAR; nhắc quản trị hệ thống trước hạn 7 ngày (mỗi hạn 1 lần). */
export async function runPatternReview(now: Date = new Date()): Promise<{ expired: number; notified: number }> {
  const expired = (await expireBuyingPatterns(prisma, now)).length;
  const soon = now.getTime() + REMIND_DAYS * 86_400_000;
  const due = (await loadExemptCustomers(prisma, now)).filter((c) => c.change?.reviewDate && c.change.reviewDate.getTime() <= soon);
  let notified = 0;
  if (due.length) {
    const admins = await prisma.user.findMany({ where: { active: true, role: "ADMIN", accessLevel: "FULL" }, select: { id: true } });
    for (const c of due) {
      const link = `/cham-soc?tab=pattern&c=${c.change!.id}`;
      const date = c.change!.reviewDate!.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
      for (const a of admins) {
        const where = { userId: a.id, type: "PATTERN_REVIEW" as const, link };
        if (await prisma.notification.findFirst({ where, select: { id: true } })) continue;
        await prisma.notification.create({
          data: {
            ...where,
            title: "Sắp hết hạn miễn chạm khách",
            message: `${c.customerName}: hạn xem lại ${date}. Không gia hạn thì khách về "Đều đặn" và vào lại danh sách chạm.`,
          },
        });
        notified++;
      }
    }
  }
  if (expired || notified) logger.info(`Kiểu mua khách: trả về đều đặn ${expired}, nhắc ${notified}.`);
  return { expired, notified };
}
