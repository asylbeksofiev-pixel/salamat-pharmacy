-- Order pickup by barcode (docs/pickup-barcode.md).
-- Additive only: new enum value, two nullable columns, one new table. Code deployed before this migration keeps
-- working against the migrated database (it never reads the new columns; the CASHIER role row is added by the seed,
-- and nobody holds that role until the new code is live).
-- Existing orders get their pickup code lazily, the first time the customer opens their order page.

-- AlterEnum
ALTER TYPE "RoleCode" ADD VALUE 'CASHIER';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "issuedAt" TIMESTAMP(3),
ADD COLUMN     "issuedById" TEXT;

-- AlterTable
ALTER TABLE "OrderEvent" ADD COLUMN     "via" TEXT;

-- CreateTable
CREATE TABLE "OrderPickupCode" (
    "orderId" TEXT NOT NULL,
    "seed" TEXT NOT NULL,
    "barcodeHash" TEXT NOT NULL,
    "shortCodeHash" TEXT NOT NULL,
    "activeShortHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderPickupCode_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderPickupCode_barcodeHash_key" ON "OrderPickupCode"("barcodeHash");

-- CreateIndex
CREATE UNIQUE INDEX "OrderPickupCode_activeShortHash_key" ON "OrderPickupCode"("activeShortHash");

-- CreateIndex
CREATE INDEX "OrderPickupCode_shortCodeHash_idx" ON "OrderPickupCode"("shortCodeHash");

-- CreateIndex
CREATE INDEX "OrderPickupCode_expiresAt_idx" ON "OrderPickupCode"("expiresAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderPickupCode" ADD CONSTRAINT "OrderPickupCode_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An order can carry an issue time only once it is completed (set in the same UPDATE as the status).
ALTER TABLE "Order" ADD CONSTRAINT "Order_issuedAt_completed_check" CHECK ("issuedAt" IS NULL OR "status" = 'COMPLETED');
