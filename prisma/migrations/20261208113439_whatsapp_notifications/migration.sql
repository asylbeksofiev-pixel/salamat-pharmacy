-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'FAILED');

-- CreateTable
CREATE TABLE "BranchNotificationRecipient" (
    "id" TEXT NOT NULL,
    "pharmacyId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchNotificationRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderNotification" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "recipientId" TEXT,
    "recipientLabel" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "event" TEXT NOT NULL DEFAULT 'ORDER_CREATED',
    "dedupeKey" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "providerMessageId" TEXT,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BranchNotificationRecipient_pharmacyId_isActive_idx" ON "BranchNotificationRecipient"("pharmacyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "BranchNotificationRecipient_pharmacyId_phone_key" ON "BranchNotificationRecipient"("pharmacyId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "OrderNotification_dedupeKey_key" ON "OrderNotification"("dedupeKey");

-- CreateIndex
CREATE INDEX "OrderNotification_status_nextAttemptAt_idx" ON "OrderNotification"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "OrderNotification_orderId_idx" ON "OrderNotification"("orderId");

-- CreateIndex
CREATE INDEX "OrderNotification_providerMessageId_idx" ON "OrderNotification"("providerMessageId");

-- AddForeignKey
ALTER TABLE "BranchNotificationRecipient" ADD CONSTRAINT "BranchNotificationRecipient_pharmacyId_fkey" FOREIGN KEY ("pharmacyId") REFERENCES "Pharmacy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderNotification" ADD CONSTRAINT "OrderNotification_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderNotification" ADD CONSTRAINT "OrderNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "BranchNotificationRecipient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
