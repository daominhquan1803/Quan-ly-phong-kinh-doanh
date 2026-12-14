import { redirect } from "next/navigation";

// Họp tuần nay là một tab trong trang Báo giá; giữ đường dẫn cũ cho ai đã lưu.
export default function WeeklyReviewPage() {
  redirect("/quotes?tab=hop-tuan");
}
