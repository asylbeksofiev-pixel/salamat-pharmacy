-- CreateEnum
CREATE TYPE "QuestionStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'ANSWERED', 'CLOSED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "forOther" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ownerKeyHash" TEXT,
ADD COLUMN     "recipientName" TEXT,
ADD COLUMN     "recipientPhone" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "catalogItemId" TEXT;

-- CreateTable
CREATE TABLE "PharmacistQuestion" (
    "id" TEXT NOT NULL,
    "variantId" TEXT,
    "catalogItemId" TEXT,
    "productName" TEXT NOT NULL,
    "productArticle" TEXT,
    "topic" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "consentAt" TIMESTAMP(3) NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "clientIpHash" TEXT,
    "status" "QuestionStatus" NOT NULL DEFAULT 'NEW',
    "handledById" TEXT,
    "handledAt" TIMESTAMP(3),
    "staffNote" TEXT,
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PharmacistQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PharmacistQuestion_status_createdAt_idx" ON "PharmacistQuestion"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PharmacistQuestion_createdAt_idx" ON "PharmacistQuestion"("createdAt");

-- CreateIndex
CREATE INDEX "Order_ownerKeyHash_idx" ON "Order"("ownerKeyHash");

-- AddForeignKey
ALTER TABLE "PharmacistQuestion" ADD CONSTRAINT "PharmacistQuestion_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacistQuestion" ADD CONSTRAINT "PharmacistQuestion_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
