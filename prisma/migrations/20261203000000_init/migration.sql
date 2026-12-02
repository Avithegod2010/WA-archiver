-- CreateTable
CREATE TABLE "Chat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "isGroup" BOOLEAN NOT NULL DEFAULT false,
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "mediaCount" INTEGER NOT NULL DEFAULT 0,
    "firstAt" DATETIME,
    "lastAt" DATETIME,
    "lastPreview" TEXT NOT NULL DEFAULT '',
    "lastSender" TEXT,
    "lastType" TEXT NOT NULL DEFAULT 'text',
    "sourceFile" TEXT NOT NULL DEFAULT '',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "chatId" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "ts" DATETIME NOT NULL,
    "sender" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT 'text',
    "mediaPath" TEXT,
    "mediaName" TEXT,
    "starred" BOOLEAN NOT NULL DEFAULT false,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "forwardedFrom" TEXT,
    "pollOptions" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "reactions" TEXT,
    "replyToId" TEXT,
    CONSTRAINT "Message_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "Chat" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ScheduledMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "chatId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sender" TEXT NOT NULL DEFAULT 'You',
    "deliverAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending'
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "Message_chatId_idx_idx" ON "Message"("chatId", "idx");

-- CreateIndex
CREATE INDEX "Message_chatId_ts_idx" ON "Message"("chatId", "ts");

-- CreateIndex
CREATE INDEX "ScheduledMessage_chatId_status_idx" ON "ScheduledMessage"("chatId", "status");

-- CreateIndex
CREATE INDEX "ScheduledMessage_status_deliverAt_idx" ON "ScheduledMessage"("status", "deliverAt");
