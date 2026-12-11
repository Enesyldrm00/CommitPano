import { describe, expect, it } from "vitest";
import { checkRemoval, checkRoleChange, hasRole, ROLES } from "./roles.ts";

describe("hasRole", () => {
  it("her rol kendi seviyesini karşılar", () => {
    for (const role of ROLES) expect(hasRole(role, role)).toBe(true);
  });

  it("üst rol alttakinin yerine geçer, tersi olmaz", () => {
    expect(hasRole("owner", "viewer")).toBe(true);
    expect(hasRole("admin", "member")).toBe(true);
    expect(hasRole("member", "admin")).toBe(false);
    expect(hasRole("viewer", "member")).toBe(false);
    expect(hasRole("admin", "owner")).toBe(false);
  });

  it("tüm ikililer sıradaki yere göre (4x4 tablo)", () => {
    for (const [i, role] of ROLES.entries()) {
      for (const [j, min] of ROLES.entries()) {
        expect(hasRole(role, min)).toBe(i >= j);
      }
    }
  });
});

describe("checkRoleChange", () => {
  const base = { ownerCount: 1 } as const;

  it.each([
    ["viewer", "member", "viewer"],
    ["member", "viewer", "member"],
    ["member", "member", "admin"], // kendini yükseltme
  ] as const)(
    "%s rol değiştiremez (%s → %s)",
    (actorRole, targetRole, newRole) => {
      expect(checkRoleChange({ ...base, actorRole, targetRole, newRole })).toBe(
        "forbidden",
      );
    },
  );

  it("admin, owner olmayanların rolünü değiştirir (admin yapmak dahil)", () => {
    expect(
      checkRoleChange({
        ...base,
        actorRole: "admin",
        targetRole: "viewer",
        newRole: "admin",
      }),
    ).toBe("ok");
    expect(
      checkRoleChange({
        ...base,
        actorRole: "admin",
        targetRole: "admin",
        newRole: "member",
      }),
    ).toBe("ok");
  });

  it("admin owner'a dokunamaz, son owner olmasa da", () => {
    expect(
      checkRoleChange({
        actorRole: "admin",
        targetRole: "owner",
        newRole: "member",
        ownerCount: 3,
      }),
    ).toBe("forbidden");
  });

  it("admin kimseyi owner yapamaz", () => {
    expect(
      checkRoleChange({
        ...base,
        actorRole: "admin",
        targetRole: "member",
        newRole: "owner",
      }),
    ).toBe("forbidden");
  });

  it("owner birini owner yapar", () => {
    expect(
      checkRoleChange({
        ...base,
        actorRole: "owner",
        targetRole: "member",
        newRole: "owner",
      }),
    ).toBe("ok");
  });

  it("son owner düşürülemez (kendini de)", () => {
    expect(
      checkRoleChange({
        actorRole: "owner",
        targetRole: "owner",
        newRole: "admin",
        ownerCount: 1,
      }),
    ).toBe("last_owner");
  });

  it("başka owner varken owner düşürülebilir", () => {
    expect(
      checkRoleChange({
        actorRole: "owner",
        targetRole: "owner",
        newRole: "admin",
        ownerCount: 2,
      }),
    ).toBe("ok");
  });

  it("owner'ı yine owner yapmak son owner'da da serbest (değişiklik yok)", () => {
    expect(
      checkRoleChange({
        actorRole: "owner",
        targetRole: "owner",
        newRole: "owner",
        ownerCount: 1,
      }),
    ).toBe("ok");
  });

  it("yetki kontrolü son-owner kontrolünden önce: admin son owner'ı düşürmeye çalışırsa forbidden", () => {
    expect(
      checkRoleChange({
        actorRole: "admin",
        targetRole: "owner",
        newRole: "viewer",
        ownerCount: 1,
      }),
    ).toBe("forbidden");
  });
});

describe("checkRemoval", () => {
  it.each(ROLES.filter((r) => r !== "owner"))(
    "%s kendi üyeliğinden ayrılabilir",
    (role) => {
      expect(
        checkRemoval({
          actorRole: role,
          targetRole: role,
          isSelf: true,
          ownerCount: 1,
        }),
      ).toBe("ok");
    },
  );

  it("son owner ayrılamaz", () => {
    expect(
      checkRemoval({
        actorRole: "owner",
        targetRole: "owner",
        isSelf: true,
        ownerCount: 1,
      }),
    ).toBe("last_owner");
  });

  it("başka owner varken owner ayrılabilir", () => {
    expect(
      checkRemoval({
        actorRole: "owner",
        targetRole: "owner",
        isSelf: true,
        ownerCount: 2,
      }),
    ).toBe("ok");
  });

  it.each(["viewer", "member"] as const)(
    "%s başkasını çıkaramaz",
    (actorRole) => {
      expect(
        checkRemoval({
          actorRole,
          targetRole: "viewer",
          isSelf: false,
          ownerCount: 1,
        }),
      ).toBe("forbidden");
    },
  );

  it("admin owner olmayanları (başka admin dahil) çıkarır", () => {
    for (const targetRole of ["viewer", "member", "admin"] as const) {
      expect(
        checkRemoval({
          actorRole: "admin",
          targetRole,
          isSelf: false,
          ownerCount: 1,
        }),
      ).toBe("ok");
    }
  });

  it("admin owner'ı çıkaramaz", () => {
    expect(
      checkRemoval({
        actorRole: "admin",
        targetRole: "owner",
        isSelf: false,
        ownerCount: 2,
      }),
    ).toBe("forbidden");
  });

  it("owner başka bir owner'ı çıkarır", () => {
    expect(
      checkRemoval({
        actorRole: "owner",
        targetRole: "owner",
        isSelf: false,
        ownerCount: 2,
      }),
    ).toBe("ok");
  });
});
