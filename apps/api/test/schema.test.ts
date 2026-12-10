import {
  ACTIVITY_TYPES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  NOTIFICATION_TYPES,
  ROLES,
} from "@commitpano/shared";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/db.js";
import {
  ActivityType,
  IssuePriority,
  IssueStatus,
  NotificationType,
  Role,
} from "../src/generated/prisma/enums.js";

describe("veritabanı şeması", () => {
  // Değerler iki yerde tanımlı (shared ve Prisma enum'u); biri değişip diğeri unutulursa bu test kırılır.
  it.each([
    ["IssueStatus", IssueStatus, ISSUE_STATUSES],
    ["IssuePriority", IssuePriority, ISSUE_PRIORITIES],
    ["Role", Role, ROLES],
    ["ActivityType", ActivityType, ACTIVITY_TYPES],
    ["NotificationType", NotificationType, NOTIFICATION_TYPES],
  ])(
    "Prisma %s enum'u shared'daki sabitle aynı",
    (_name, prismaEnum, shared) => {
      expect(Object.values(prismaEnum)).toEqual([...shared]);
    },
  );

  // Migration elle düzenlendi; COLLATE "C" kaybolursa sıralama sessizce bozulur.
  it('issues.rank kolonu COLLATE "C"', async () => {
    const rows = await prisma.$queryRaw<{ collation_name: string | null }[]>`
      SELECT collation_name FROM information_schema.columns
      WHERE table_name = 'issues' AND column_name = 'rank'`;

    expect(rows).toEqual([{ collation_name: "C" }]);
  });
});
