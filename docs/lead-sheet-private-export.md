# Đọc Google Sheet khách tiềm năng mà không cần chia sẻ công khai

App đang kéo Sheet qua link xuất xlsx công khai ("Bất kỳ ai có link đều xem được"). Đường riêng tư thay link đó bằng Apps Script sẵn có của Sheet: app gửi một khoá bí mật, Apps Script trả file xlsx của chính Sheet. Khoá nằm ở Script Properties và biến môi trường trên máy chủ, không nằm trong repo, chat hay tài liệu.

## Việc cần làm (khoảng 10 phút, chỉ làm một lần)
1. Mở Sheet "Theo dõi khách tiềm năng - PKD1 Hoàng Gia" > Tiện ích mở rộng > Apps Script (là script đang nhận dữ liệu quét Facebook).
2. Dán đoạn mã bên dưới vào cuối file, KHÔNG sửa các hàm đang có. Trong hàm `doPost` hiện tại, thêm dòng này ngay sau dòng `var d = JSON.parse(e.postData.contents);` và trước dòng kiểm tra token cũ:
   `if (d.action === 'export') return exportXlsx_(d, out);`
3. Cài khoá bí mật: Cài đặt dự án (biểu tượng bánh răng) > Thuộc tính tập lệnh > Thêm thuộc tính: tên `EXPORT_TOKEN`, giá trị là một chuỗi ngẫu nhiên dài (tối thiểu 32 ký tự, khác khoá quét Facebook đang dùng).
4. Triển khai > Quản lý bản triển khai > sửa bản đang chạy > Phiên bản mới > Triển khai. Lần đầu Google hỏi cấp quyền (đọc Google Sheet/Drive): chọn tài khoản chủ Sheet và cho phép. Giữ nguyên "Thực thi bằng: Tôi", "Quyền truy cập: Bất kỳ ai" (đường dẫn web app, không phải Sheet; ai không có khoá thì không lấy được gì).
5. Trên máy chủ (file `.env` cạnh docker-compose), đặt:
   - `LEAD_SHEET_EXPORT_URL` = URL web app (kết thúc bằng `/exec`)
   - `LEAD_SHEET_EXPORT_TOKEN` = đúng chuỗi ở bước 3
   - `LEAD_SHEET_PUBLIC_FALLBACK=1` (giữ như vậy cho đến khi kiểm tra xong)
   Rồi khởi động lại web.

## Kiểm tra trước khi đóng link công khai
1. Ngay sau khi khởi động lại: bấm đồng bộ Sheet trong app (hoặc đợi lượt mỗi giờ) và xem log web: không được có dòng "Đọc Sheet qua Apps Script lỗi, thử link công khai". Nếu có dòng đó, đường mới chưa chạy (sai URL, sai khoá hoặc chưa cấp quyền).
2. Đặt `LEAD_SHEET_PUBLIC_FALLBACK=0`, khởi động lại web, đồng bộ lại: phải thành công. Nếu thất bại, đặt lại 1 và kiểm lại các bước trên.
3. Chỉ khi bước 2 thành công: Chia sẻ Sheet > Quyền truy cập chung > đổi từ "Bất kỳ ai có link" sang "Bị hạn chế". Giữ nguyên danh sách người được mời.
4. Đồng bộ thêm một lần sau khi đóng link để chắc chắn. Muốn quay lại thì bật lại chia sẻ và đặt `LEAD_SHEET_PUBLIC_FALLBACK=1`.

## Đoạn mã dán vào Apps Script
```javascript
// Trả file xlsx của Sheet này cho app quản lý (action "export"). Khoá nằm ở Thuộc tính tập lệnh EXPORT_TOKEN.
function exportXlsx_(d, out) {
  var expected = PropertiesService.getScriptProperties().getProperty('EXPORT_TOKEN');
  if (!expected || expected.length < 32 || d.token !== expected) return out({ok: false, error: 'token'});
  var id = SpreadsheetApp.getActiveSpreadsheet().getId();
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + id + '/export?format=xlsx', {
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return out({ok: false, error: 'export ' + res.getResponseCode()});
  return out({ok: true, xlsxBase64: Utilities.base64Encode(res.getContent())});
}
```
Ghi chú: nếu Google báo thiếu quyền khi chạy, vào Cài đặt dự án > bật "Hiện tệp kê khai appsscript.json" và thêm `https://www.googleapis.com/auth/drive.readonly` vào `oauthScopes`, rồi triển khai lại.
