-- AlterTable
ALTER TABLE "auth"."User" ADD COLUMN "clerkUserId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_clerkUserId_key" ON "auth"."User"("clerkUserId");
