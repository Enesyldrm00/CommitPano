"use client";

import type { IssueStatus } from "@commitpano/shared";
import { ISSUE_STATUSES } from "@commitpano/shared";
import {
  closestCorners,
  DndContext,
  KeyboardCode,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  IssueCardView,
  SortableIssueCard,
} from "@/components/board/issue-card";
import { QuickAdd } from "@/components/board/quick-add";
import { ApiError, apiFetch } from "@/lib/api";
import {
  findColumn,
  isStatus,
  moveCard,
  neighbors,
  STATUS_LABELS,
  toColumns,
  upsertIssue,
  type Columns,
} from "@/lib/board";
import {
  issuePath,
  projectKeys,
  type Issue,
  type Label,
  type Project,
} from "@/lib/projects";
import type { Member } from "@/lib/workspaces";

type MoveBody = {
  status: IssueStatus;
  afterId: string | null;
  beforeId: string | null;
};

// Kanban panosu: 5 sabit sütun, sütun içi ve sütunlar arası sürükleme (fare ve klavye).
// Sürükleme sırasında kartların yeri yerel durumda (columns) tutulur; bırakınca move
// çağrılır. Sunucu reddederse yerel durum önbellekteki (sunucunun onayladığı) hâle döner.
export function KanbanBoard({
  project,
  issues,
  labels,
  members,
  canEdit,
  onOpenIssue,
}: {
  project: Project;
  issues: Issue[];
  labels: Label[];
  members: Member[];
  canEdit: boolean;
  onOpenIssue: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const issuesKey = projectKeys.issues(project.id);

  const [columns, setColumns] = useState(() => toColumns(issues));
  // Önbellek değişince (yeni görev, sunucudan dönen taşıma) panoyu ondan yeniden kur.
  // Effect yerine render sırasında: React'in "önceki prop'u sakla" kalıbı, fazladan render yok.
  const [activeId, setActiveId] = useState<string | null>(null);
  // Sürükleme sürerken yapılmaz (kartın önizlemesi zıplamasın); bırakınca ya da iptalde
  // pano zaten önbellekten yeniden kuruluyor.
  const [syncedIssues, setSyncedIssues] = useState(issues);
  if (issues !== syncedIssues && activeId === null) {
    setSyncedIssues(issues);
    setColumns(toColumns(issues));
  }
  const [error, setError] = useState<string | null>(null);

  const issuesById = useMemo(
    () => new Map(issues.map((i) => [i.id, i])),
    [issues],
  );
  const labelsById = useMemo(
    () => new Map(labels.map((l) => [l.id, l])),
    [labels],
  );
  const membersById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const sensors = useSensors(
    // 5 piksel hareket etmeden sürükleme başlamaz: karta tıklamak detay panelini açar.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Klavyede Space kartı alır/bırakır; Enter (varsayılanda o da alıyordu) detay panelini açar.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Tab],
      },
    }),
  );

  function resetToServer() {
    setColumns(toColumns(queryClient.getQueryData<Issue[]>(issuesKey) ?? []));
  }

  const move = useMutation({
    mutationFn: ({ id, body }: { id: string; body: MoveBody }) =>
      apiFetch<{ issue: Issue }>(`${issuePath(id)}/move`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: ({ issue }) => {
      // Sunucunun hesapladığı rank ile önbellek güncellenir; pano ondan yeniden kurulur.
      queryClient.setQueryData<Issue[]>(issuesKey, (old) =>
        upsertIssue(old ?? [], issue),
      );
    },
    onError: (err) => {
      // Kart eski yerine döner.
      resetToServer();
      setError(
        err instanceof ApiError && err.status === 409
          ? "Pano başka biri tarafından değiştirilmiş; yenilendi."
          : `Kart taşınamadı: ${err.message}`,
      );
      // Her hatada güncel hâli çek: pano araya kart girdiği için (409) ya da komşu başka
      // sütuna taşındığı/silindiği için (400) eski olabilir; eski panoyla tekrar denemek
      // hep aynı hatayı verirdi.
      void queryClient.invalidateQueries({ queryKey: issuesKey });
    },
  });

  // Bırakılan yer bir sütun (boş alan) ya da bir kart olabilir; ikisinden de sütunu bul.
  function columnOf(id: UniqueIdentifier): IssueStatus | undefined {
    const value = String(id);
    return isStatus(value) ? value : findColumn(columns, value);
  }

  function onDragStart({ active }: DragStartEvent) {
    setActiveId(String(active.id));
    setError(null);
  }

  // Kart başka bir sütunun üstüne gelince o sütuna geçer (sütunlar arası önizleme).
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const id = String(active.id);
    const from = findColumn(columns, id);
    const to = columnOf(over.id);
    if (!from || !to || from === to) return;
    const overId = String(over.id);
    const index = isStatus(overId)
      ? columns[to].length
      : columns[to].indexOf(overId);
    setColumns((current) => moveCard(current, id, to, index));
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    const id = String(active.id);
    const to = over ? columnOf(over.id) : undefined;
    const original = issuesById.get(id);
    if (!over || !to || !original) {
      resetToServer();
      return;
    }

    // Aynı sütunda bir kartın üstüne bırakıldıysa o kartın yerine geçer.
    let next: Columns = columns;
    const overId = String(over.id);
    if (!isStatus(overId) && overId !== id) {
      next = moveCard(columns, id, to, columns[to].indexOf(overId));
    }
    setColumns(next);

    const body = { status: to, ...neighbors(next[to], id) };
    const before = neighbors(toColumns(issues)[original.status], id);
    const unchanged =
      original.status === to &&
      before.afterId === body.afterId &&
      before.beforeId === body.beforeId;
    if (!unchanged) move.mutate({ id, body });
  }

  function onDragCancel() {
    setActiveId(null);
    resetToServer();
  }

  // Ekran okuyucu için Türkçe duyurular (dnd-kit'in varsayılanı İngilizce ve ID okuyor).
  const title = (id: UniqueIdentifier) =>
    issuesById.get(String(id))?.title ?? "Görev";
  // "Yapılacak sütununda, 2/3. sırada": aynı sütunda klavyeyle taşıyan da konumu duysun.
  const place = (id: UniqueIdentifier) => {
    const status = columnOf(id);
    if (!status) return "bilinmeyen";
    const index = columns[status].indexOf(String(id));
    const position =
      index === -1 ? "" : `, ${index + 1}/${columns[status].length}. sırada`;
    return `${STATUS_LABELS[status]} sütununda${position}`;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${title(active.id)} kartı alındı.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${title(active.id)} kartı ${place(over.id)}.`
        : `${title(active.id)} kartı bir sütunun üstünde değil.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${title(active.id)} kartı bırakıldı: ${place(over.id)}.`
        : `${title(active.id)} kartı bırakıldı.`,
    onDragCancel: ({ active }) =>
      `Taşıma iptal edildi; ${title(active.id)} kartı eski yerinde.`,
  };

  function cardData(issue: Issue) {
    return {
      issue,
      projectKey: project.key,
      assignee: issue.assigneeId
        ? membersById.get(issue.assigneeId)
        : undefined,
      labels: issue.labelIds.flatMap((lid) => labelsById.get(lid) ?? []),
    };
  }

  const activeIssue = activeId ? issuesById.get(activeId) : undefined;

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "Görevi açmak için Enter'a basın. Kartı almak için boşluk tuşuna basın; ok tuşlarıyla taşıyın, bırakmak için tekrar boşluk, iptal için Escape.",
          },
        }}
      >
        <div className="flex gap-4 overflow-x-auto pb-4">
          {ISSUE_STATUSES.map((status) => (
            <BoardColumn
              key={status}
              status={status}
              ids={columns[status]}
              projectId={project.id}
              canEdit={canEdit}
            >
              {columns[status].flatMap((id) => {
                const issue = issuesById.get(id);
                return issue
                  ? [
                      <SortableIssueCard
                        key={id}
                        // Önceki taşıma sunucuda bitmeden yenisi başlamasın: komşular
                        // sunucuda henüz eski yerinde olabilir.
                        disabled={!canEdit || move.isPending}
                        // Sürükleme sürerken Enter paneli açmasın.
                        onOpen={() => activeId === null && onOpenIssue(id)}
                        {...cardData(issue)}
                      />,
                    ]
                  : [];
              })}
            </BoardColumn>
          ))}
        </div>
        {/* Hep bağlı kalır, içeriği değişir: dnd-kit bırakma animasyonu böyle çalışıyor. */}
        <DragOverlay>
          {activeIssue ? (
            <IssueCardView
              {...cardData(activeIssue)}
              className="cursor-grabbing shadow-lg"
            />
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function BoardColumn({
  status,
  ids,
  projectId,
  canEdit,
  children,
}: {
  status: IssueStatus;
  ids: string[];
  projectId: string;
  canEdit: boolean;
  children: React.ReactNode;
}) {
  // Sütunun kendisi de bırakma hedefi: boş sütuna kart bırakılabilsin.
  const { setNodeRef } = useDroppable({ id: status });
  const headingId = `column-${status}`;

  return (
    <section
      aria-labelledby={headingId}
      className="flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted/50 p-3"
    >
      <h2
        id={headingId}
        className="flex items-center justify-between text-sm font-medium"
      >
        {STATUS_LABELS[status]}
        <span className="text-xs text-muted-foreground">{ids.length}</span>
      </h2>
      {canEdit && <QuickAdd projectId={projectId} status={status} />}
      <SortableContext
        id={status}
        items={ids}
        strategy={verticalListSortingStrategy}
      >
        <ul ref={setNodeRef} className="flex min-h-24 flex-col gap-2">
          {children}
        </ul>
      </SortableContext>
    </section>
  );
}
