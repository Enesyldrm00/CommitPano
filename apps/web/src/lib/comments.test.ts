import type { Role } from "@commitpano/shared";
import { describe, expect, it } from "vitest";
import { canDeleteComment, canEditComment, type Comment } from "./comments";

const comment: Comment = {
  id: "c1",
  issueId: "i1",
  body: "x",
  createdAt: "2026-12-13T00:00:00.000Z",
  editedAt: null,
  author: { id: "yazar", name: "Yazar", username: "yazar", avatarUrl: null },
};

describe("canEditComment", () => {
  it.each<[Role, boolean]>([
    ["viewer", false],
    ["member", true],
    ["admin", true],
    ["owner", true],
  ])("yazar, rolü %s → %s", (role, expected) => {
    expect(canEditComment(comment, "yazar", role)).toBe(expected);
  });

  it.each<Role>(["viewer", "member", "admin", "owner"])(
    "yazar olmayan %s düzenleyemez",
    (role) => {
      expect(canEditComment(comment, "baskasi", role)).toBe(false);
    },
  );
});

describe("canDeleteComment", () => {
  it.each<[Role, boolean]>([
    ["viewer", false],
    ["member", true],
    ["admin", true],
    ["owner", true],
  ])("yazar, rolü %s → %s", (role, expected) => {
    expect(canDeleteComment(comment, "yazar", role)).toBe(expected);
  });

  it.each<[Role, boolean]>([
    ["viewer", false],
    ["member", false],
    ["admin", true],
    ["owner", true],
  ])("yazar olmayan %s → %s", (role, expected) => {
    expect(canDeleteComment(comment, "baskasi", role)).toBe(expected);
  });
});
