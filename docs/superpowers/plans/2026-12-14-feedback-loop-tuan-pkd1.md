# Kế hoạch: feedback loop tuần PKD1 (mục 1–4) — phương án B, chờ duyệt để code

Mục tiêu: họp tuần 30 phút chỉ xem đơn kẹt, quá hẹn. Pipeline = báo giá từ app báo giá (từ 10/10/2026). Khách mới 60 ngày giữ loop riêng.

**Đã chốt 14/12/2026:** phương án B. Ô "Việc tiếp theo" và "Ngày hẹn" đặt trong CRM, không sửa app báo giá. Chạy 3–4 tuần, nếu bỏ trống nhiều thì xét đưa vào app báo giá.

## 0. Đã xác minh trên app báo giá (đọc schema và mã ngày 14/12/2026, không đọc dữ liệu)

- `QuoteHistory`: `id`, `quoteRequestId`, `action`, `actorId`, `actorName`, `actorRole`, `details`, `createdAt`. **Không có cột từ/sang trạng thái**, chỉ có hành động.
- `QuoteRequest` có `quotedL1At`, `quotedL2At`, `quotedL3At`, `completedAt`, `lostReasonCategory`, `lostReason` (chữ tự do).
- Trạng thái: `CHO_BAO_GIA`, `DANG_TINH_GIA`, `CHO_BO_SUNG_THONG_TIN`, `BAO_GIA_MOT_PHAN`, `DA_CO_GIA_L1`, `KHACH_PHAN_HOI`, `DA_CO_GIA_L2`, `DA_CO_GIA_L3`, `DA_CHOT_PO`, `DA_HUY`.
- Lý do thua đang dùng 5 mã: `GIA_CAO`, `KHONG_KIP_TIEN_DO`, `KHACH_KHONG_PHAN_HOI`, `CHON_NCC_KHAC`, `KHAC`. Mã cũ (`KHACH_CHE_DAT`…) có thể còn trong dữ liệu.
- Đóng đơn thua luôn có mã, nhưng **giao diện chọn sẵn "Giá cao"** và server mặc định `KHAC`. Số "thua vì giá" có thể cao hơn thật.
- Đơn đã đóng có thể mở lại (`MO_LAI_DON`), lúc đó lý do thua bị xoá.

**Lỗi hiện có ở CRM:** `mapAppStatus` xếp `CHO_BO_SUNG_THONG_TIN` vào "đang thương thảo" dù chưa có giá. Sửa thành "chưa báo giá" trong đợt này (số trên trang Báo giá sẽ đổi theo).

## 1. Việc 1 — Chép lịch sử bước (câu 1, 5)

Migration chỉ thêm cột và bảng:

- `QuoteRequest` thêm, chép từ app: `quotedL1At`, `quotedL2At`, `quotedL3At`, `completedAt`, `stageSince`, `lostReasonApp`, `lostNoteApp`.
- `QuoteRequest` thêm, do CRM giữ (đồng bộ không đụng): `nextAction`, `nextActionAt`, `nextOwnerId`, `followUpAt`, `lostReason`, `lostNote`.
- Bảng mới `QuoteStageEvent`: `sourceId` (unique), `sourceCode`, `action`, `actorName`, `at`. Không chép `details` (chứa giá và nội dung khách, không cần).

Worker:

- `baoGiaApp.ts`: đọc thêm history và các cột trên. Ghi event bằng `createMany` + `skipDuplicates`, độc lập với việc `updatedAt` của báo giá có đổi hay không. Xoá báo giá thì xoá event cùng transaction.
- `baoGiaMapping.ts`: `stageSince` = thời điểm event đổi bước mới nhất (`TAO_DON`, `TIEP_NHAN`, `BAO_GIA_*`, `YEU_CAU_TINH_LAI`, `HOI_THEM_THONG_TIN`, `BO_SUNG_THONG_TIN`, `PHAN_HOI_*`, `CHOT_PO`, `HUY_DON`, `MO_LAI_DON`), không có thì `requestedAt`. Sửa nhóm trạng thái ở mục 0.
- Đơn mở lại (không còn `DA_HUY`) thì xoá `lostReason`, `lostNote` của CRM.
- Bù dữ liệu cũ: migration đặt `sourceUpdatedAt = NULL` cho dòng `BAOGIA_APP`, lần đồng bộ sau tự ghi lại hết.
- Test: thêm ca vào `apps/worker/tests/baoGiaApp.test.ts`.

## 2. Việc 2 — Việc tiếp theo, ngày hẹn, người làm (câu 2, 3)

- API `PATCH /api/quotes/[id]/follow-up`: `nextAction` (bắt buộc), `nextActionAt` (bắt buộc, từ hôm nay), `nextOwnerId`. Người phụ trách báo giá hoặc admin có quyền ghi; admin chỉ xem thì không.
- Nút sửa ngay trên dòng ở trang Báo giá và màn Họp tuần.
- `stageSince > followUpAt` (đã đổi bước mà chưa hẹn lại) thì coi là thiếu hẹn.

## 3. Việc 3 — Một danh sách lý do thua (câu 4)

Mở rộng `LOST_REASONS` (`apps/web/src/lib/new-customer.ts`), chuyển sang `packages/db` để web và worker dùng chung. Dữ liệu khách mới cũ giữ nguyên mã.

10 mã sẵn có + 3 mã mới: `COMPETITOR_CHEAPER` (đối thủ rẻ hơn), `SPEC_CHANGED` (khách đổi mẫu), `OTHER` (khác, bắt buộc ghi chú).

| Mã app báo giá | Mã chung |
|---|---|
| GIA_CAO, KHACH_CHE_DAT | PRICE |
| DOI_THU_RE_HON | COMPETITOR_CHEAPER |
| KHONG_KIP_TIEN_DO | LEAD_TIME |
| KHACH_KHONG_PHAN_HOI | NO_RESPONSE |
| CHON_NCC_KHAC | HAS_SUPPLIER |
| KHACH_DOI_MAU | SPEC_CHANGED |
| KHAC, HUY_KHAC, mã lạ | OTHER |

Lý do hiệu lực = lý do chọn trong CRM, không có thì lý do quy đổi từ app. Người phụ trách sửa được trong CRM khi mã app sai hoặc quá chung.
Đơn thua có lý do hiệu lực là `OTHER` mà không có ghi chú thì hiện là "thua thiếu lý do".

Nên làm thêm (1 sửa nhỏ ở app báo giá, **cần anh cho phép riêng**, không nằm trong kế hoạch này): bỏ chọn sẵn "Giá cao" để NVKD phải tự chọn.

## 4. Việc 4 — Màn hình "Họp tuần" (`/hop-tuan`, nhóm "Làm việc hằng ngày")

Ai cũng xem được. Lọc theo người. "Đơn mở" = nguồn app báo giá, chưa `DA_CHOT_PO`, chưa `DA_HUY`.

Mỗi đơn 1 dòng, gắn nhãn. Cột: khách, người phụ trách, bước, vào bước từ ngày, việc tiếp theo, người làm, ngày hẹn, lần cập nhật cuối.

| Nhãn | Định nghĩa (anh chỉnh số) |
|---|---|
| Quá hẹn | `nextActionAt` trước hôm nay (giờ VN) |
| Kẹt: chờ giá | chờ/đang tính giá, báo một phần, khách phản hồi chờ giá mới: hơn 3 ngày |
| Kẹt: chờ bổ sung | `CHO_BO_SUNG_THONG_TIN` hơn 2 ngày (việc của NVKD) |
| Kẹt: chờ khách | đã có giá L1/L2/L3 hơn 14 ngày chưa chốt/thua |
| Im 7 ngày | không đổi ở app báo giá và không ghi hẹn trong 7 ngày |
| Thiếu hẹn | chưa có việc tiếp theo, hoặc đổi bước sau lần hẹn cuối |
| Thua thiếu lý do | xem mục 3 |

Bảng tỉ lệ chuyển theo tháng yêu cầu, theo từng người: Yêu cầu → Có giá L1 (`quotedL1At`) → Chốt PO, kèm số Thua, số Còn mở, số ngày trung bình mỗi chặng. L2/L3 chỉ đếm số. Hiện cả số tuyệt đối vì mẫu nhỏ.

Người: nối `assigneeRaw` với `User.quoteAssigneeCode` (worker đã chuẩn hoá). Chỉ cần 4 NVKD đã điền "Mã Báo giá" ở trang Nhân viên.

Logic nhãn và tỉ lệ viết thuần hàm ở `apps/web/src/lib/weekly-review.ts`, có test.

## 5. Thứ tự, nghiệm thu

1. Migration + worker + test.
2. Lý do thua chung + API follow-up.
3. Màn Họp tuần, kiểm trên máy bằng dữ liệu giả.
4. Deploy: hỏi anh riêng. Không cần đổi compose.

Nghiệm thu trên production (cần anh duyệt vì đọc dữ liệu thật): số báo giá PKD1 khớp app báo giá; soát tay 5 đơn đúng bước và ngày vào bước.

Không làm đợt này: AI nhắc sáng thứ Hai (sau 3–4 tuần dữ liệu sạch), sửa loop khách mới, báo giá từ Google Sheet cũ.

## Cần anh duyệt

Ngưỡng kẹt 2 / 3 / 14 ngày và 13 mã lý do thua. Không chỉnh gì thì em code theo số trên.

## Khác so với kế hoạch khi code (14/12/2026)

- `LOST_REASONS` để nguyên ở web: worker chỉ chép mã gốc, không cần danh sách chung.
- Không đặt `sourceUpdatedAt = NULL`: worker so thêm `stageSince` nên dòng cũ tự được bù ở lần đồng bộ đầu.
