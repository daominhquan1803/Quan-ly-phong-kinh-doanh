# Chốt KPI tháng và xuất Excel đánh giá

Ngày: 05/12/2026. Trạng thái: chờ anh Quân duyệt.

## 1. Mục tiêu

Quản trị hệ thống chốt KPI của một tháng, rồi xuất phiếu đánh giá Excel ngay trên app. Số đã chốt không đổi theo thời gian, nên phiếu đã ký luôn khớp với app.

Lý do phải chốt: hai mục công nợ (20 điểm) được tính theo công nợ tại lúc xem. Xem lại cùng một tháng vào ngày khác có thể ra điểm khác.

## 2. Phạm vi

Làm:

- Chốt và mở chốt KPI theo tháng, gồm toàn bộ NVKD và Admin kinh doanh.
- Nhận xét cho từng người, mỗi tháng một ô.
- Xuất một file Excel cho mỗi tháng.

Không làm:

- Không tự chốt bằng worker.
- Không đổi công thức tính điểm.
- Không tái tạo công nợ cuối tháng trong quá khứ.
- Không xuất PDF, không ký điện tử.

## 3. Dữ liệu

Thêm hai bảng.

`KpiMonthSnapshot` (`kpi_month_snapshots`):

| Cột | Ý nghĩa |
|---|---|
| `year`, `month` | Tháng được chốt |
| `version` | 1, 2, 3… tăng mỗi lần chốt lại |
| `data` (Json) | `{ schema: 1, sales: [...], admins: [{ adminId, adminName, kpi }], notes: { userId: string } }` |
| `lockedAt`, `lockedById` | Ai chốt, lúc nào |
| `reopenedAt`, `reopenedById`, `reopenReason` | Ai mở chốt, lúc nào, vì sao |

Ràng buộc duy nhất `(year, month, version)`. Bản đang hiệu lực là bản có `reopenedAt = null`. Mỗi tháng có tối đa một bản hiệu lực; migration thêm partial unique index để chặn hai lần chốt đồng thời. Mở chốt không xoá bản cũ.

`KpiReviewNote` (`kpi_review_notes`): `year`, `month`, `userId`, `note`, `updatedById`, `updatedAt`. Duy nhất `(year, month, userId)`.

`data` chứa đúng kết quả của `getKpiMonthlyReport` và `getAdminKpi` sau khi chuyển sang JSON (ngày thành chuỗi ISO).

## 4. Thành phần

| Đơn vị | Việc |
|---|---|
| `lib/kpi-snapshot.ts` | `getKpiForMonth(year, month)` trả bản chốt nếu có, không thì tính trực tiếp. `lockMonth`, `reopenMonth`, `collectWarnings`. |
| `lib/kpi-export.ts` | `buildKpiWorkbook(data, scope)` trả buffer. Hàm thuần, không đọc database. |
| `GET /api/kpi/export?year&month` | Kiểm quyền, lọc phạm vi, trả file. |
| `GET /api/kpi/lock?year&month` | Trạng thái chốt và danh sách cảnh báo. |
| `POST /api/kpi/lock` | Chốt. |
| `DELETE /api/kpi/lock` | Mở chốt, bắt buộc có lý do. |
| `PUT /api/kpi/notes` | Ghi nhận xét. |
| `/api/kpi/report`, `/api/kpi-admin` | Đọc qua `getKpiForMonth`. |
| Trang `/kpi`, `/kpi-admin` | Nút "Xuất Excel", nhãn trạng thái. Nút "Chốt KPI tháng" / "Mở chốt" và ô nhận xét chỉ hiện với quản trị hệ thống. |

Các route nội bộ cho worker (`/api/internal/*`) giữ nguyên cách tính trực tiếp.

## 5. Quy tắc

### Chốt

- Chỉ quản trị hệ thống (ADMIN mức FULL), dùng `requireSystemAdmin()`.
- Chỉ chốt được tháng đã kết thúc theo giờ Việt Nam.
- Trước khi chốt, app liệt kê cảnh báo. Cảnh báo không chặn; người chốt xác nhận rồi mới chốt.
  - NVKD chưa có chỉ tiêu và trọng số nhập tay trong tháng, hoặc tổng bốn trọng số khác 70.
  - Admin chưa được chấm tay mục hồ sơ hoặc thái độ.
  - Hoá đơn thay thế/điều chỉnh chưa gán nguyên nhân.
  - Chưa đủ NVKD chấm mức hài lòng.
  - Còn lý do giao trễ chờ duyệt.
- Hộp xác nhận ghi rõ: điểm công nợ lấy theo công nợ tại lúc chốt.

### Sau khi chốt

- Hai trang KPI hiển thị số trong bản chốt, kèm nhãn "Đã chốt ngày … bởi …".
- API ghi chỉ tiêu/trọng số KPI, chấm tay Admin, chấm hài lòng và nhận xét trả 409 cho tháng đã chốt.
- Các dữ liệu gốc khác (đơn hàng, công nợ, khiếu nại, hoá đơn) vẫn sửa được. Sửa chúng không đổi điểm đã chốt. Muốn cập nhật thì mở chốt rồi chốt lại.

### Quyền xuất

| Tài khoản | File nhận được |
|---|---|
| ADMIN FULL | Cả phòng và Admin |
| ADMIN VIEWER | Cả phòng và Admin |
| ADMIN OPERATOR | Chỉ phiếu Admin của chính mình |
| SALES | Chỉ phiếu của chính mình, không có sheet tổng hợp |

Việc lọc làm ở server trước khi dựng file.

## 6. File Excel

Tên: `Danh_gia_KPI_PKD1_T{tháng}-{năm}.xlsx`. Tháng chưa chốt thêm hậu tố `_TAM-TINH` và mọi sheet có dòng "TẠM TÍNH".

Sheet:

1. Tổng hợp: điểm từng mục, điểm trừ, tổng điểm, xếp loại, mức thưởng.
2. Mỗi NVKD một sheet: kế hoạch, thực hiện, tỷ lệ, điểm, điểm trừ, nhận xét chung, chỗ ký ba bên.
3. Admin kinh doanh: các mục và điểm.
4. Admin – điểm tuần.
5. Admin – giao trễ.
6. Admin – hoá đơn điều chỉnh (chỉ khi tháng đó có).

Ô tổng điểm là công thức Excel, có sẵn kết quả. Tiêu đề ghi ngày chốt, hoặc ngày xuất nếu tạm tính. Tháng 10/2026 của Admin ghi "tháng chạy thử". Mẫu trình bày theo hai file đã xuất tay ngày 05/12/2026.

## 7. Lỗi

| Tình huống | Phản hồi |
|---|---|
| Thiếu đăng nhập / thiếu quyền | 401 / 403 |
| Tháng không hợp lệ, hoặc chốt tháng chưa kết thúc | 400 |
| Chốt tháng đã chốt, mở chốt tháng chưa chốt, ghi vào tháng đã chốt | 409 |
| Lỗi tính hoặc dựng file | 500 kèm thông báo tiếng Việt; không lưu bản chốt dở |

## 8. Kiểm thử

- `kpi-export`: đủ sheet theo từng phạm vi; công thức tổng khớp `totalScore`; phạm vi SALES không lộ tên người khác.
- `kpi-snapshot`: có bản chốt thì không tính lại; mở chốt rồi chốt lại tăng `version`; cảnh báo đúng.
- Route: bảng quyền ở mục 5; mã lỗi ở mục 7.
- Chạy toàn bộ test, kiểm kiểu, build web. Xem hai trang trên trình duyệt với dữ liệu thử.

## 9. Triển khai

Migration chỉ thêm bảng, không sửa dữ liệu cũ. Deploy chỉ làm khi anh Quân yêu cầu. Sau deploy, anh Quân tự chốt tháng 10 và 11; hai tháng này sẽ mang điểm công nợ tại ngày chốt.

## 10. Ngoài phạm vi, cần biết

Trang `/api/kpi/report` hiện cho mọi tài khoản ADMIN, kể cả OPERATOR, xem điểm cả phòng. Thiết kế này chỉ giới hạn file xuất của OPERATOR, không đổi quyền xem trên trang.
