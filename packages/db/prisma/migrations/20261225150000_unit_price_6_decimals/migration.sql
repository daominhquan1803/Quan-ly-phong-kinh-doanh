-- Keep AMIS unit prices exactly (e.g. 0.0169); 2 decimals rounded them to 0.02.
ALTER TABLE "OrderItem" ALTER COLUMN "unitPrice" TYPE DECIMAL(18,6);
ALTER TABLE "ShipmentSlipItem" ALTER COLUMN "unitPrice" TYPE DECIMAL(18,6);
ALTER TABLE "PoTrackingLine" ALTER COLUMN "actualPrice" TYPE DECIMAL(18,6), ALTER COLUMN "contractPrice" TYPE DECIMAL(18,6);
