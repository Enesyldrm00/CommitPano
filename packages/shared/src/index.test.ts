import { describe, expect, it } from "vitest";
import {
  ACTIVITY_TYPES,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  NOTIFICATION_TYPES,
  ROLES,
} from "./index.ts";

describe("sabit değerler", () => {
  it("hiçbir listede tekrar eden değer yok", () => {
    for (const list of [
      ISSUE_STATUSES,
      ISSUE_PRIORITIES,
      ROLES,
      ACTIVITY_TYPES,
      NOTIFICATION_TYPES,
    ]) {
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it("roller yetkiye göre küçükten büyüğe sıralı (requireRole bu sıraya güvenir)", () => {
    expect(ROLES).toEqual(["viewer", "member", "admin", "owner"]);
  });

  it("pano sütunları soldan sağa doğru sırada", () => {
    expect(ISSUE_STATUSES).toEqual([
      "backlog",
      "todo",
      "in_progress",
      "in_review",
      "done",
    ]);
  });
});
