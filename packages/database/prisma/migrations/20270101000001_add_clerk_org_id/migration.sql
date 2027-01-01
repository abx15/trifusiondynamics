-- AlterTable
ALTER TABLE "auth"."Organization" ADD COLUMN "clerkOrgId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Organization_clerkOrgId_key" ON "auth"."Organization"("clerkOrgId");
