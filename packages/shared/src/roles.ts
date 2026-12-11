// Roller ve rol kuralları (ROADMAP Bölüm 6). Hepsi saf fonksiyon: veritabanı ya da
// HTTP bilmezler. API yetki kontrolünde, web hangi butonu göstereceğinde aynı kuralı kullanır.

// Yetkiden en düşükten en yükseğe sıralı (viewer < member < admin < owner).
export const ROLES = ["viewer", "member", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

// `role`, `min` rolünün yaptığı her şeyi yapabilir mi?
// ROLES düşükten yükseğe sıralı; sıradaki yeri karşılaştırmak yetiyor.
export function hasRole(role: Role, min: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(min);
}

// "forbidden" → rol yetmiyor (403). "last_owner" → izinli ama çalışma alanı
// sahipsiz kalırdı (409). Önce yetki kontrol edilir: yetkisi olmayan, işlemin
// başka bir sebeple de engelleneceğini öğrenmez.
export type MemberChangeResult = "ok" | "forbidden" | "last_owner";

// actorRole: işlemi yapan, targetRole: değiştirilen üyenin şu anki rolü,
// ownerCount: çalışma alanındaki owner sayısı (hedef dahil).
export function checkRoleChange(input: {
  actorRole: Role;
  targetRole: Role;
  newRole: Role;
  ownerCount: number;
}): MemberChangeResult {
  const { actorRole, targetRole, newRole, ownerCount } = input;
  if (!hasRole(actorRole, "admin")) return "forbidden";
  // Admin owner'a dokunamaz ve kimseyi owner yapamaz; bunlar sadece owner'ın işi.
  if (
    actorRole !== "owner" &&
    (targetRole === "owner" || newRole === "owner")
  ) {
    return "forbidden";
  }
  if (targetRole === "owner" && newRole !== "owner" && ownerCount <= 1) {
    return "last_owner";
  }
  return "ok";
}

// isSelf: kişi kendi üyeliğinden ayrılıyor (rolü ne olursa olsun serbest).
export function checkRemoval(input: {
  actorRole: Role;
  targetRole: Role;
  isSelf: boolean;
  ownerCount: number;
}): MemberChangeResult {
  const { actorRole, targetRole, isSelf, ownerCount } = input;
  if (!isSelf) {
    if (!hasRole(actorRole, "admin")) return "forbidden";
    if (actorRole !== "owner" && targetRole === "owner") return "forbidden";
  }
  if (targetRole === "owner" && ownerCount <= 1) return "last_owner";
  return "ok";
}
