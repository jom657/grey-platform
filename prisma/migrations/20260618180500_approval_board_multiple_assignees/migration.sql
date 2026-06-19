-- CreateTable: implicit many-to-many ApprovalBoard <-> User (assignees)
CREATE TABLE "_ApprovalBoardAssignees" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ApprovalBoardAssignees_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_ApprovalBoardAssignees_B_index" ON "_ApprovalBoardAssignees"("B");

-- Preserve existing single-assignee data before dropping the column.
INSERT INTO "_ApprovalBoardAssignees" ("A", "B")
SELECT "id", "assigneeId" FROM "ApprovalBoard" WHERE "assigneeId" IS NOT NULL;

-- DropForeignKey + DropColumn (replaced by the join table above)
ALTER TABLE "ApprovalBoard" DROP CONSTRAINT "ApprovalBoard_assigneeId_fkey";
ALTER TABLE "ApprovalBoard" DROP COLUMN "assigneeId";

-- AddForeignKey
ALTER TABLE "_ApprovalBoardAssignees" ADD CONSTRAINT "_ApprovalBoardAssignees_A_fkey" FOREIGN KEY ("A") REFERENCES "ApprovalBoard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ApprovalBoardAssignees" ADD CONSTRAINT "_ApprovalBoardAssignees_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
