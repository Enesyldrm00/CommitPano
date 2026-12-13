"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ComponentProps } from "react";
import { PRIORITY_LABELS } from "@/lib/board";
import type { Issue, Label } from "@/lib/projects";
import { issueKey } from "@/lib/projects";
import { cn } from "@/lib/utils";
import type { Member } from "@/lib/workspaces";

type CardData = {
  issue: Issue;
  projectKey: string;
  assignee: Member | undefined;
  labels: Label[];
};

// Kartın görünümü; sürükleme bilmez. Hem panoda hem sürüklenirken imlecin altındaki
// kopyada (DragOverlay) kullanılır: dnd-kit kopyada useSortable çağrılmamasını istiyor.
export function IssueCardView({
  issue,
  projectKey,
  assignee,
  labels,
  className,
  ...props
}: CardData & ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs",
        className,
      )}
      {...props}
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-mono">{issueKey(projectKey, issue.number)}</span>
        {issue.priority !== "none" && (
          <span className="rounded bg-muted px-1.5 py-0.5">
            {PRIORITY_LABELS[issue.priority]}
          </span>
        )}
      </div>
      <p className="break-words">{issue.title}</p>
      {(labels.length > 0 || assignee) && (
        <div className="flex items-end justify-between gap-2">
          <ul className="flex flex-wrap gap-1">
            {labels.map((label) => (
              <li
                key={label.id}
                className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
              >
                {/* Renk API'de #rrggbb olarak doğrulanıyor; style'a serbest metin girmiyor. */}
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: label.color }}
                />
                {label.name}
              </li>
            ))}
          </ul>
          {assignee && <Avatar member={assignee} />}
        </div>
      )}
    </div>
  );
}

function Avatar({ member }: { member: Member }) {
  const label = `Atanan: ${member.name}`;
  if (member.avatarUrl) {
    return (
      // GitHub'dan gelen küçük bir avatar; next/image için uzak alan adı ayarı gerekmesin.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={member.avatarUrl}
        alt={label}
        title={label}
        className="size-6 shrink-0 rounded-full"
      />
    );
  }
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
    >
      {member.name.charAt(0).toLocaleUpperCase("tr")}
    </span>
  );
}

// Panodaki sürüklenebilir kart. Tıklayınca ya da Enter'la detay paneli açılır. Klavyeyle
// de taşınır: odaklanıp boşlukla alınır, ok tuşlarıyla gezilir (dnd-kit'in KeyboardSensor'ı).
export function SortableIssueCard({
  disabled,
  onOpen,
  ...data
}: CardData & { disabled: boolean; onOpen: () => void }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: data.issue.id, disabled });

  // li sadece liste öğesi; dnd-kit'in role="button" vb. öznitelikleri içteki karta:
  // li'ye verilse ul > li liste anlamı bozulurdu.
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        // Asıl kart yerinde soluk kalır, imlecin altındaki kopya (DragOverlay) taşınır.
        isDragging && "opacity-40",
      )}
    >
      <IssueCardView
        {...data}
        {...attributes}
        // dnd-kit sürükleme kapalıyken (viewer) kartı aria-disabled yapıyor; ama kart
        // hâlâ tıklanınca paneli açıyor. Kapalı olan sadece sürükleme.
        aria-disabled={undefined}
        {...listeners}
        // Sürükleme bırakılınca click oluşmaz (imleç DragOverlay'in üstünde bırakılıyor).
        onClick={onOpen}
        // Capture: listeners'taki dnd-kit onKeyDown'ı (boşlukla alma) ezilmesin.
        onKeyDownCapture={(event) => {
          if (event.key === "Enter") onOpen();
        }}
        aria-label={`${issueKey(data.projectKey, data.issue.number)} ${data.issue.title}`}
        className={cn(
          "outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          disabled ? "cursor-pointer" : "cursor-grab",
        )}
      />
    </li>
  );
}
