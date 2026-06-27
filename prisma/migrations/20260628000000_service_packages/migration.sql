-- Collapse ServiceCode from 8 values to 3 (SEO / WEB / ADS) and add
-- ProjectService.packageKey. Old codes are remapped, not dropped:
--   LOCAL_SEO, GBP            -> SEO
--   WEB_DESIGN, BRAND_LOGO    -> WEB
--   PPC_GOOGLE, LSA, META_ADS -> ADS

-- 1. Dedup: when multiple old codes on the SAME project map to the SAME new
--    code, keep the earliest row and delete the rest (avoids a unique
--    collision on @@unique([projectId, code]) after the remap).
DELETE FROM "ProjectService" a
USING "ProjectService" b
WHERE a.ctid > b.ctid
  AND a."projectId" = b."projectId"
  AND (CASE
        WHEN a."code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
        WHEN a."code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
        WHEN a."code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
        ELSE a."code"::text
      END)
    = (CASE
        WHEN b."code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
        WHEN b."code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
        WHEN b."code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
        ELSE b."code"::text
      END);

-- 2. New enum type.
CREATE TYPE "ServiceCode_new" AS ENUM ('SEO', 'WEB', 'ADS');

-- 3. Remap + retype the column in one shot.
ALTER TABLE "ProjectService"
  ALTER COLUMN "code" TYPE "ServiceCode_new"
  USING (CASE
    WHEN "code" IN ('WEB_DESIGN','BRAND_LOGO') THEN 'WEB'
    WHEN "code" IN ('PPC_GOOGLE','LSA','META_ADS') THEN 'ADS'
    WHEN "code" IN ('LOCAL_SEO','GBP') THEN 'SEO'
    ELSE "code"::text
  END::"ServiceCode_new");

-- 4. Swap the type name.
DROP TYPE "ServiceCode";
ALTER TYPE "ServiceCode_new" RENAME TO "ServiceCode";

-- 5. New package column.
ALTER TABLE "ProjectService" ADD COLUMN "packageKey" TEXT;
