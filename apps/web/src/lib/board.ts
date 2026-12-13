import {
  ISSUE_STATUSES,
  type IssuePriority,
  type IssueStatus,
} from "@commitpano/shared";
import type { Issue } from "@/lib/projects";

// Kanban panosunun saf mantığı: React ve dnd-kit bilmez, birim testli.
// Pano, sütun → görev ID'leri (yukarıdan aşağı) olarak tutulur.

export type Columns = Record<IssueStatus, string[]>;

export const STATUS_LABELS: Record<IssueStatus, string> = {
  backlog: "Bekleyen",
  todo: "Yapılacak",
  in_progress: "Devam ediyor",
  in_review: "İncelemede",
  done: "Tamamlandı",
};

// "none" kartta gösterilmez.
export const PRIORITY_LABELS: Record<IssuePriority, string> = {
  none: "Öncelik yok",
  low: "Düşük",
  medium: "Orta",
  high: "Yüksek",
  urgent: "Acil",
};

export function isStatus(value: unknown): value is IssueStatus {
  return (ISSUE_STATUSES as readonly unknown[]).includes(value);
}

// Sunucunun sırasıyla aynı: önce sütun (backlog → done), sonra rank. Rank'lar
// karakter kodu sırasıyla karşılaştırılır (`<`); veritabanı da COLLATE "C" ile böyle sıralar.
export function compareIssues(a: Issue, b: Issue): number {
  const byStatus =
    ISSUE_STATUSES.indexOf(a.status) - ISSUE_STATUSES.indexOf(b.status);
  if (byStatus !== 0) return byStatus;
  return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
}

export function toColumns(issues: Issue[]): Columns {
  const columns = Object.fromEntries(
    ISSUE_STATUSES.map((s) => [s, [] as string[]]),
  ) as Columns;
  for (const issue of [...issues].sort(compareIssues)) {
    columns[issue.status].push(issue.id);
  }
  return columns;
}

export function findColumn(
  columns: Columns,
  id: string,
): IssueStatus | undefined {
  return ISSUE_STATUSES.find((s) => columns[s].includes(id));
}

// Kartı bulunduğu sütundan çıkarıp `to` sütununda `index`'e koyar. Yeni nesne döner
// (React durumu değiştirilmez). index sütunun uzunluğundan büyükse sona eklenir.
export function moveCard(
  columns: Columns,
  id: string,
  to: IssueStatus,
  index: number,
): Columns {
  const result = { ...columns };
  const from = findColumn(columns, id);
  if (from) result[from] = columns[from].filter((x) => x !== id);
  const target = [...result[to]];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, id);
  result[to] = target;
  return result;
}

// Kart bırakıldığında panonun son hâli. overId: kartın üstüne bırakıldığı kart ya da
// sütun (boş alan). Karta bırakıldıysa o kartın yerine geçer. Sütuna bırakıldıysa
// onDragOver önizlemesi kartı zaten oraya koymuştur; koymadıysa (önizleme henüz
// uygulanmadı) kart sütunun sonuna eklenir. Diğer durumlarda pano olduğu gibi kalır.
export function dropColumns(
  columns: Columns,
  id: string,
  to: IssueStatus,
  overId: string,
): Columns {
  if (!isStatus(overId) && overId !== id) {
    return moveCard(columns, id, to, columns[to].indexOf(overId));
  }
  if (!columns[to].includes(id)) {
    return moveCard(columns, id, to, columns[to].length);
  }
  return columns;
}

// Kartın sütunundaki komşuları: move ucunun beklediği biçim (null = sütunun ucu).
// Kart sütunda yoksa null/null: indexOf -1 ile ilk kartı "sonraki" sanmasın. Sütun
// doluysa sunucu bunu "pano eski" sayıp 409 döner, pano yeniden çekilir.
export function neighbors(
  column: string[],
  id: string,
): { afterId: string | null; beforeId: string | null } {
  const index = column.indexOf(id);
  if (index === -1) return { afterId: null, beforeId: null };
  return {
    afterId: column[index - 1] ?? null,
    beforeId: column[index + 1] ?? null,
  };
}

// Sunucudan dönen güncel görevi önbellekteki listeye yazar, sırayı korur.
export function upsertIssue(issues: Issue[], issue: Issue): Issue[] {
  return [...issues.filter((i) => i.id !== issue.id), issue].sort(
    compareIssues,
  );
}
