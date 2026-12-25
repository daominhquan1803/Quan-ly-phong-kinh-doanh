-- Keep AMIS unit prices exactly (e.g. 0.0169); 2 decimals rounded them to 0.02.
ALTER TABLE "order_items" ALTER COLUMN "unitPrice" TYPE DECIMAL(18,6);
ALTER TABLE "shipment_slip_items" ALTER COLUMN "unitPrice" TYPE DECIMAL(18,6);
ALTER TABLE "po_tracking_lines" ALTER COLUMN "actualPrice" TYPE DECIMAL(18,6), ALTER COLUMN "contractPrice" TYPE DECIMAL(18,6);
