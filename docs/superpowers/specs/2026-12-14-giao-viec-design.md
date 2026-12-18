# Kế hoạch: mục "Giao việc" (PKD1)

Ngày 14/12/2026. Trạng thái: **anh Quân đã duyệt ngày 14/12/2026.**

**Chốt khác đề xuất, điểm 1 (cập nhật 18/12/2026):** không chặn duyệt khi báo cáo có ảnh `"Không rõ ngày chụp"`. Dưới ảnh vẫn gắn nhãn `"Không rõ ngày chụp"` để anh tham khảo; nút **Đạt** luôn mở và ô lý do **Trả lại** để trống cho anh tự nhập. App nhắc nhẹ NV khi tải ảnh thiếu ngày (riêng việc Báo giá không nhắc). Ảnh `"Nghi ảnh cũ"` chỉ gắn nhãn, anh tự quyết. Các điểm 2–5 theo đề xuất. (Xem thêm `docs/superpowers/specs/2026-12-18-giao-viec-bo-chan-anh-thieu-ngay-design.md`.)

## 0. Năm điểm anh cần chốt

Mỗi điểm đã có phương án đề xuất. Anh chỉ cần nói điểm nào muốn đổi.

| # | Vấn đề | Đề xuất |
|---|---|---|
| 1 | Ảnh chụp màn hình, ảnh tải từ Zalo, ảnh dán Ctrl+V **không có ngày chụp**. Nếu bắt buộc có ngày thì phần lớn bằng chứng kiểu này bị chặn. | Không chặn. Gắn nhãn "Không rõ ngày chụp" để anh xem khi duyệt. Ảnh có ngày cũ quá 1 ngày gắn "Nghi ảnh cũ". |
| 2 | "Đúng hạn" tính theo lúc nào | Lúc NV gửi bản báo **được duyệt** ≤ hạn. Anh duyệt muộn không làm NV bị trễ. Khi trả lại, anh có thể đặt hạn mới. |
| 3 | Tin quá hạn gửi cho anh | Một tin gộp mỗi sáng 8h (không gửi từng việc). |
| 4 | Nhắc quá hạn ngày Chủ nhật | Không gửi, giống các tin hằng ngày hiện có. |
| 5 | Sally tạo việc | Vào thẳng danh sách và báo NV ngay, có nhãn "Sally". Không qua bước anh duyệt trước. |

## 1. Những thứ app đã có, dùng lại

- **Zalo Bot "Bot PKD1 Hoàng Gia"** đang chạy (Zalo Bot Platform, không phải OA). Worker quét bảng `notifications` mỗi phút, gửi trong khung 7h–20h. Vì vậy chỉ cần tạo `Notification` là có tin Zalo.
- Liên kết Zalo bằng mã 6 số (nút Zalo trên Header).
- Lưu ảnh trong Postgres (mẫu `CareLogPhoto`), nén ảnh trên trình duyệt (`compressImage`).
- Quyền: `requireSystemAdmin` (chỉ tài khoản FULL).

**Chưa có:** kiểm tra ngày chụp ảnh. Quy tắc "nghi ảnh cũ" ở chạm khách chưa được code trong app, nên phần này làm mới.

## 2. Phân quyền

| Ai | Được làm |
|---|---|
| Trưởng phòng (ADMIN + FULL) | Giao, sửa, hủy, duyệt, trả lại, xem tất cả, xem tổng hợp |
| NV (SALES, Admin OPERATOR) | Chỉ thấy việc của mình; bấm Bắt đầu, Báo xong |
| VIEWER | Không được chọn làm người nhận việc |
| Sally (khóa API) | Tạo việc, đọc. Không có đường nào để duyệt, sửa, hủy, xóa |

Không có chức năng xóa việc, chỉ Hủy (phải ghi lý do).

## 3. Trạng thái

Lưu trong DB: `NEW`, `IN_PROGRESS`, `SUBMITTED`, `APPROVED`, `RETURNED`, `CANCELLED`.

**"Quá hạn" không lưu**, app tính ra: đang `NEW`/`IN_PROGRESS`/`RETURNED` và đã qua `dueAt`. Cách này không bao giờ lệch do job chạy trễ, và vẫn hiện đúng như yêu cầu.

| Từ | Sang | Ai |
|---|---|---|
| NEW | IN_PROGRESS | người làm (không bắt buộc, có thể Báo xong thẳng) |
| NEW / IN_PROGRESS / RETURNED | SUBMITTED | người làm, phải đủ bằng chứng |
| SUBMITTED | APPROVED | trưởng phòng |
| SUBMITTED | RETURNED | trưởng phòng, bắt buộc lý do |
| mọi trạng thái trừ APPROVED | CANCELLED | trưởng phòng, bắt buộc lý do |

## 4. Schema (Prisma)

Chỉ thêm bảng và giá trị enum mới, không sửa cột cũ. `User` và `Customer` thêm quan hệ ngược.

```prisma
enum TaskStatus   { NEW IN_PROGRESS SUBMITTED APPROVED RETURNED CANCELLED }
enum TaskType     { CARE DEBT QUOTE QC LEAD OTHER } // chạm khách, thu nợ, báo giá, QC, khách tiềm năng, khác
enum TaskPriority { NORMAL HIGH URGENT }
enum TaskSource   { MANAGER SALLY }
enum PhotoDateFlag { OK STALE UNKNOWN }

model Task {
  id              String       @id @default(cuid())
  title           String
  description     String?
  criteria        String       // kết quả mong đợi
  type            TaskType
  priority        TaskPriority @default(NORMAL)
  source          TaskSource   @default(MANAGER)
  status          TaskStatus   @default(NEW)
  assigneeId      String
  createdById     String       // việc từ Sally: ghi tài khoản trưởng phòng, source = SALLY
  customerId      String?
  dueAt           DateTime
  externalId      String?      @unique // mã của Sally, chống tạo trùng
  submittedAt     DateTime?    // lần nộp mới nhất
  approvedAt      DateTime?
  dueSoonSentAt   DateTime?    // khóa chống gửi trùng
  overdueSentOn   String?      // "YYYY-MM-DD" giờ VN
  createdAt       DateTime     @default(now())
  updatedAt       DateTime     @updatedAt
  // quan hệ: assignee, createdBy, customer, reports[], events[]
  @@index([assigneeId, status])
  @@index([status, dueAt])
  @@map("tasks")
}

model TaskReport {      // mỗi lần Báo xong là 1 dòng, giữ cả bản bị trả lại
  id           String    @id @default(cuid())
  taskId       String
  authorId     String
  result       String
  amount       Decimal?  @db.Decimal(18, 0) // việc thu nợ
  links        String[]  @default([])
  createdAt    DateTime  @default(now())
  approved     Boolean?  // null = chờ duyệt
  reviewNote   String?
  reviewedById String?
  reviewedAt   DateTime?
  @@index([taskId])
  @@map("task_reports")
}

model TaskFile {
  id         String         @id @default(cuid())
  reportId   String?        // null = đã tải lên, chưa gửi báo cáo
  uploaderId String
  fileName   String
  mimeType   String
  sizeBytes  Int
  data       Bytes
  takenAt    DateTime?
  dateFlag   PhotoDateFlag? // null = không phải ảnh
  createdAt  DateTime       @default(now())
  @@index([reportId])
  @@map("task_files")
}

model TaskEvent {        // lịch sử
  id         String      @id @default(cuid())
  taskId     String
  actorId    String?     // null = Sally
  action     String      // CREATE, EDIT, START, SUBMIT, APPROVE, RETURN, CANCEL
  fromStatus TaskStatus?
  toStatus   TaskStatus?
  note       String?     // lý do, hạn cũ -> hạn mới
  createdAt  DateTime    @default(now())
  @@index([taskId, createdAt])
  @@map("task_events")
}

model ApiAccessLog {
  id        String   @id @default(cuid())
  client    String   // "sally"
  method    String
  path      String
  status    Int
  detail    String?
  createdAt DateTime @default(now())
  @@index([client, createdAt])
  @@map("api_access_logs")
}
```

`NotificationType` thêm: `TASK_ASSIGNED`, `TASK_DUE_SOON`, `TASK_OVERDUE`, `TASK_RETURNED`, `TASK_OVERDUE_MANAGER`, `TASK_REVIEW_PENDING`.

## 5. Báo xong và bằng chứng

- Bắt buộc: kết quả (chữ) **và** ít nhất một trong: ảnh, file, link. Máy chủ kiểm tra, không chỉ giao diện.
- Việc thu nợ: ô số tiền. Số tiền > 0 được tính là bằng chứng. Thu được 0 đồng thì phải kèm ảnh, file hoặc link.
- Số tiền là NV tự khai, **không** ghi vào Công nợ.
- File: ảnh, PDF, Excel, Word; tối đa 5 file, mỗi file 5 MB.

**Ngày chụp ảnh.** Nén ảnh làm mất thông tin EXIF, nên app đọc ngày chụp từ file gốc trên trình duyệt trước khi nén. Không có EXIF thì thử lấy ngày trong tên file (`Screenshot_20261214-...`). So với ngày báo theo lịch Việt Nam: lệch hơn 1 ngày là "Nghi ảnh cũ".

Giới hạn: nhãn này chống nhầm và làm ẩu, không chống được người cố tình sửa ảnh.

## 6. Màn hình

Trang `/giao-viec`, menu nhóm "Làm việc hằng ngày", kèm số đỏ trên menu (NV: quá hạn + bị trả lại; anh: chờ duyệt).

| Màn | Nội dung |
|---|---|
| **Việc của tôi** | Thứ tự: quá hạn, bị trả lại, sắp đến hạn (< 24h), còn lại theo hạn. Nút Báo xong ngay trên dòng. Dùng tốt trên điện thoại. |
| **Chờ duyệt** (anh) | Cũ nhất lên đầu, quá 24h tô đỏ. Xem kết quả, ảnh, nhãn ảnh ngay tại chỗ; nút Đạt / Trả lại. |
| **Tất cả việc** (anh) | Lọc người, trạng thái, loại, nguồn, tuần/tháng. Nút Giao việc. |
| **Tổng hợp** (anh) | Bảng theo người: số việc giao, xong đúng hạn, trễ, trả lại, đang quá hạn. Lọc tuần, tháng, loại. Bấm số để xem danh sách. |
| **Chi tiết** `/giao-viec/[id]` | Mô tả, tiêu chí, các lần báo cáo, lịch sử. |

Form giao việc bắt buộc: tiêu đề, người làm, loại, hạn (ngày + giờ, mặc định 17h), tiêu chí hoàn thành. Nếu người nhận chưa liên kết Zalo, form cảnh báo ngay.

### Ba chỉ số

Kỳ = việc có **hạn** nằm trong tuần/tháng, không tính việc Hủy.

| Chỉ số | Cách tính |
|---|---|
| Tỉ lệ xong đúng hạn | Đã duyệt và nộp ≤ hạn / (việc đã qua hạn, trừ việc nộp đúng hạn còn chờ duyệt) |
| Quá hạn đang mở | Đếm tại thời điểm xem, không phụ thuộc kỳ |
| Tỉ lệ bị trả lại | Việc bị trả lại ít nhất 1 lần / việc đã nộp |

## 7. Zalo

**Phương án: dùng tiếp Zalo Bot đang chạy.** Không cần OA, không dùng ZNS nên không có phí ZNS. Hạn mức và phí của Bot: tài liệu Zalo chưa nêu rõ, cần theo dõi lỗi gửi.

| Tin | Người nhận | Khi nào |
|---|---|---|
| Việc mới | người làm | ngay khi giao |
| Còn 24h | người làm | job quét 15 phút, gửi một lần |
| Quá hạn | người làm | khi mới quá hạn, rồi mỗi sáng 8h đến khi Báo xong |
| Quá hạn (gộp) | trưởng phòng | 8h sáng, liệt kê theo người |
| Bị trả lại | người làm | ngay, kèm lý do |
| Chờ duyệt > 24h | trưởng phòng | gộp trong tin 8h |

- Tin tạo ngoài 7h–20h sẽ gửi lúc 7h sáng.
- Tin "Giao việc" **không cho NV tự tắt** (khác các loại tin khác).
- Đổi hạn thì xóa khóa chống trùng để nhắc lại theo hạn mới.
- Điều kiện nhận: NV đã nhắn mã liên kết cho bot. **Cần kiểm tra trước khi chạy thật:** Tấn, Tùng, Dung, Ngọc và anh đã liên kết chưa. Ai chưa thì vẫn thấy thông báo trong app.

## 8. API cho Sally

Xác thực: `Authorization: Bearer <SALLY_API_KEY>` (biến môi trường trên server, không lưu trong mã). Đường dẫn `/api/sally/*` không dùng phiên đăng nhập.

| Lệnh | Tác dụng |
|---|---|
| `GET /api/sally/staff` | Danh sách người nhận việc (id, tên) |
| `POST /api/sally/tasks` | Tạo việc; bắt buộc `externalId`, gửi lại cùng mã trả về việc cũ |
| `GET /api/sally/tasks?assignee=&from=&to=&status=` | Việc, trạng thái, kết quả chữ, số tiền, số bằng chứng |
| `GET /api/sally/summary?period=week\|month&date=` | Số liệu theo người như bảng Tổng hợp |

- Không có lệnh sửa, duyệt, hủy, xóa.
- Ghi nhật ký mọi lần gọi, kể cả sai khóa. Giới hạn 50 việc tạo mới mỗi ngày.
- Không trả file ảnh.
- **Lưu ý dữ liệu:** kết quả và số tiền chứa thông tin khách, sẽ đi tới dịch vụ AI mà Sally đang dùng. Nếu anh không muốn, API chỉ trả tiêu đề, người, hạn, trạng thái.

## 9. Trình tự làm

| Đợt | Nội dung | Xong khi |
|---|---|---|
| 1 | Schema, giao / báo / duyệt, lịch sử, 5 màn hình, tổng hợp | Anh giao 1 việc, NV báo, anh trả lại rồi duyệt được |
| 2 | Cảnh báo trên app, 6 loại tin Zalo, job quét | NV đã liên kết nhận đủ tin, không trùng |
| 3 | API Sally | Sally tạo và đọc được; gọi duyệt bị từ chối |

Kiểm thử tự động: bảng chuyển trạng thái, quyền (NV không xem hay báo việc người khác), thiếu bằng chứng, nhãn ngày ảnh, công thức 3 chỉ số, chống gửi trùng, khóa API.

Deploy (làm khi anh đồng ý): chạy migration, thêm `SALLY_API_KEY` qua `docker-compose.override.yml`, kiểm tra giới hạn dung lượng tải lên của nginx.

Code làm trên nhánh mới. Nhánh `feat/hop-tuan` hiện còn thay đổi chưa commit, cần xử lý trước.

## 10. Không làm đợt này

- Chưa nối vào điểm KPI.
- Không gộp với "việc cần làm" của Khách trọng điểm (`KeyAction`); hai chỗ chạy riêng.
- Không có việc nhiều người làm, không có việc lặp định kỳ.
