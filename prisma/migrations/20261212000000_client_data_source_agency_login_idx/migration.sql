-- Index the agency reporting login foreign key (fk-index-coverage test).
CREATE INDEX "ClientDataSource_agencyLoginId_idx" ON "ClientDataSource"("agencyLoginId");
