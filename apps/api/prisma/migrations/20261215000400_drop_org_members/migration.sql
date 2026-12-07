-- DropForeignKey
ALTER TABLE "org_members" DROP CONSTRAINT "org_members_characterId_fkey";

-- DropForeignKey
ALTER TABLE "org_members" DROP CONSTRAINT "org_members_organizationId_fkey";

-- DropTable
DROP TABLE "org_members";
