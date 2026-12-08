CREATE TYPE "ProjectTheme" AS ENUM ('loreum', 'flat', 'fantasy', 'console');
ALTER TABLE "projects" ADD COLUMN "theme" "ProjectTheme" NOT NULL DEFAULT 'loreum';
