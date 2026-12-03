SET lock_timeout = '5s';

-- A6: the Projects list pages by keyset on (name, id).
CREATE INDEX "Project_name_id_idx" ON "Project"("name", "id");
