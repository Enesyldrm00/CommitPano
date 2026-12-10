// Sunucu ve istemcinin paylaştığı sabit değerler ve tipler (ROADMAP Bölüm 4).
// Bu listeler tek kaynaktır: Zod şemaları ve arayüz bunlardan türetilir.
// `as const` dizinin elemanlarını string yerine birebir değer tipleri yapar.

// Kanban sütunları, panodaki soldan sağa sırasıyla.
export const ISSUE_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = [
  "none",
  "low",
  "medium",
  "high",
  "urgent",
] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

// Yetkiden en düşükten en yükseğe sıralı (viewer < member < admin < owner).
export const ROLES = ["viewer", "member", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIVITY_TYPES = [
  "issue_created",
  "status_changed",
  "assignee_changed",
  "priority_changed",
  "commit_closed",
  "commit_mentioned",
  "pr_opened",
  "pr_merged",
  "pr_closed",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const NOTIFICATION_TYPES = ["mention"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
