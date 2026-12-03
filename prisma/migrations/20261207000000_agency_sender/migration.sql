-- Task E1: client email in the agency's name (parity design §6.7).
ALTER TABLE "Agency" ADD COLUMN "replyToEmail" TEXT;
ALTER TABLE "Agency" ADD COLUMN "clientEmailStartsAt" TIMESTAMP(3);
