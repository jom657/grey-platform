-- Task C4 (parity spec §6.4): the `tool:analytics` feature key is on by default
-- for new agencies and backfilled on for existing ones. Data only; no schema
-- change. The house agency passes every feature check anyway.
UPDATE "Agency"
   SET features = array_append(features, 'tool:analytics')
 WHERE NOT ('tool:analytics' = ANY (features));
