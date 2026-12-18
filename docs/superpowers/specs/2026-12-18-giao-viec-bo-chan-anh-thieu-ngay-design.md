# Giao việc: bỏ chặn duyệt khi ảnh không rõ ngày chụp

Ngày 18/12/2026. Trạng thái: **anh Quân đã duyệt ngày 18/12/2026.**

## Mục tiêu & lý do

Trong thực tế, nhân viên thường gửi ảnh chụp màn hình hoặc ảnh từ Zalo nên không có EXIF/ngày trong tên file. Trước đây hệ thống khóa cứng nút **Đạt**, ép hiện cảnh báo đỏ và tự điền cứng lý do trả lại `"Ảnh không rõ ngày chụp"`, khiến trưởng phòng không thể tự quyết định duyệt Đạt hay tự gõ lý do Trả lại.

Thay đổi này trao toàn quyền quyết định lại cho trưởng phòng khi duyệt, áp dụng ngay cho cả các việc đang ở trạng thái chờ duyệt.

## Phạm vi

- **Làm:**
  - Gỡ chặn duyệt ảnh `dateFlag === "UNKNOWN"` ở cả giao diện (`TaskDetail.tsx`) và API (`PATCH /api/tasks/[id]`).
  - Bỏ tự điền mặc định `"Ảnh không rõ ngày chụp"` vào ô lý do trả lại; để ô trống để trưởng phòng tự gõ lý do khi bấm **Trả lại** (vẫn bắt buộc có lý do mới trả lại được).
  - Giữ nguyên nhãn `"Không rõ ngày chụp"` dưới từng ảnh trong báo cáo để trưởng phòng tham khảo (giống `"Nghi ảnh cũ"`).
  - Đổi cảnh báo lúc nhân viên tải ảnh ở form Báo xong sang màu vàng cam nhẹ (`text-amber-400`), bỏ câu *"sẽ KHÔNG được duyệt"* (giữ nguyên ngoại lệ không nhắc với việc Báo giá).
  - Dọn bỏ `hasUnknownPhoto` và `UNKNOWN_DATE_REASON` không còn dùng, cập nhật test và tài liệu gốc.
- **Không làm:**
  - Không đổi cấu trúc DB (`PhotoDateFlag.UNKNOWN` và `takenDate` giữ nguyên).
  - Không thêm ghi chú bắt buộc khi bấm **Đạt**.

## Phương án

Chỉ có một phương án hợp lý: gỡ luật chặn ở cả giao diện lẫn API, đồng thời giữ nguyên luồng trích xuất `takenDate` và gắn nhãn `dateFlag`. Không thể chỉ mở nút ở giao diện vì API trả lỗi 409, và không xóa `dateFlag` vì vẫn cần nhãn tham khảo dưới ảnh theo hướng anh Quân đã chốt.
