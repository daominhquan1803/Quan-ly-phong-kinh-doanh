-- Unit prices of foreign-currency AMIS orders need the rate to convert to VND.
ALTER TABLE "orders" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'VND', ADD COLUMN "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1;
