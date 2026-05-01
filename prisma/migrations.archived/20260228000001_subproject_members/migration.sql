-- CreateTable: _SubprojectMembers join table (many-to-many Subproject <-> User)
CREATE TABLE "_SubprojectMembers" (
  "A" TEXT NOT NULL,
  "B" TEXT NOT NULL,
  PRIMARY KEY ("A", "B"),
  FOREIGN KEY ("A") REFERENCES "Subproject"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "_SubprojectMembers_B_index" ON "_SubprojectMembers"("B");
