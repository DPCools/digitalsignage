-- Migration: add_api_key_site_lock
-- Applies to: all tenant schemas (tenant_<slug>)
-- Run via: pnpm db:migrate:tenant or manually with apply-tenant-migrations.ts
--
-- Changes:
--   1. Add ApiKey.allowedSiteIds (ScreenGroup ids this key may trigger against;
--      empty array = unrestricted, matching the loose-array-of-ids convention
--      already used for targetGroupIds/recipientListIds elsewhere)

ALTER TABLE "ApiKey"
    ADD COLUMN IF NOT EXISTS "allowedSiteIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
