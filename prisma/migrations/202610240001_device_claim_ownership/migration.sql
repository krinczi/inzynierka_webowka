ALTER TABLE "ProvisioningToken"
ADD COLUMN "claimedByUserId" TEXT;

CREATE INDEX "ProvisioningToken_claimedByUserId_idx"
ON "ProvisioningToken"("claimedByUserId");
