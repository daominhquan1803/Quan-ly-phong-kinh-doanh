// Nhãn dùng chung cho client và server (không kéo Prisma vào bundle trình duyệt).
export const RESULTS = ["REACHED", "NO_ANSWER", "QUOTED", "SAMPLE", "MEETING_SET", "ORDER_TRIAL", "NOT_FIT", "WAIT_PROJECT", "OTHER"] as const;
export const RESULT_LABEL: Record<(typeof RESULTS)[number], string> = {
  REACHED: "Gặp/nói chuyện được", NO_ANSWER: "Chưa liên lạc được", QUOTED: "Đã báo giá", SAMPLE: "Đã gửi mẫu / hồ sơ năng lực",
  MEETING_SET: "Hẹn gặp", ORDER_TRIAL: "Có đơn thử", NOT_FIT: "Không phù hợp / đã có NCC", WAIT_PROJECT: "Chờ dự án", OTHER: "Khác",
};
