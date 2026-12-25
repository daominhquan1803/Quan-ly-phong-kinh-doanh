-- Khoá dòng Sheet đã xoá vì trùng khách: đồng bộ Sheet bỏ qua để không tạo lại. Chỉ thêm bảng mới.
CREATE TABLE "lead_prospect_ignored" (
  "sourceKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "keptId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_prospect_ignored_pkey" PRIMARY KEY ("sourceKey")
);
