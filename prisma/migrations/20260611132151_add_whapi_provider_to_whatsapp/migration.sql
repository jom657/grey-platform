-- CreateEnum
CREATE TYPE "WhatsappProviderType" AS ENUM ('BAILEYS', 'WHAPI');

-- AlterTable
ALTER TABLE "WhatsappConnection" ADD COLUMN     "providerType" "WhatsappProviderType" NOT NULL DEFAULT 'BAILEYS',
ADD COLUMN     "whapiChannelId" TEXT,
ADD COLUMN     "whapiTokenEnc" TEXT;

-- AlterTable
ALTER TABLE "WhatsappMessage" ADD COLUMN     "isOutbound" BOOLEAN NOT NULL DEFAULT false;
