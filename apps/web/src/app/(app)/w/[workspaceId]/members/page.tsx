"use client";

import {
  checkRemoval,
  checkRoleChange,
  hasRole,
  ROLES,
  type Role,
} from "@commitpano/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/auth";
import {
  type Member,
  useMembers,
  useWorkspace,
  workspaceKeys,
  workspacePath,
} from "@/lib/workspaces";

const selectClass =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm disabled:opacity-50";

// Davetle verilebilecek roller (owner davetle verilemez).
const INVITE_ROLES = ["viewer", "member", "admin"] as const;

export default function MembersPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const workspace = useWorkspace(workspaceId);
  const members = useMembers(workspaceId);

  // Rol değişince ya da biri çıkınca liste, kenar çubuğu ve kendi rolüm tazelensin.
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: workspaceKeys.all });

  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      apiFetch(
        `${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ role }),
        },
      ),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<void>(
        `${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`,
        {
          method: "DELETE",
        },
      ),
    onSuccess: async (_, userId) => {
      // Kendi üyeliğinden ayrıldıysa bu sayfayı artık göremez.
      if (userId === me.data?.id) router.replace("/");
      await refresh();
    },
  });

  if (workspace.isPending || members.isPending || !me.data) {
    return <p className="text-sm text-muted-foreground">Yükleniyor…</p>;
  }
  if (workspace.isError || members.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {(workspace.error ?? members.error)?.message}
      </p>
    );
  }

  const myId = me.data.id;
  const myRole = workspace.data.role;
  const ownerCount = members.data.filter((m) => m.role === "owner").length;
  const error = changeRole.error ?? remove.error;

  // Bu üyeye verilebilecek roller: kurallar API ile aynı fonksiyondan (shared).
  // Sadece kullanıcıya anlamsız seçenek göstermemek için; asıl kontrol API'de.
  function roleOptions(member: Member): Role[] {
    return ROLES.filter(
      (newRole) =>
        newRole === member.role ||
        checkRoleChange({
          actorRole: myRole,
          targetRole: member.role,
          newRole,
          ownerCount,
        }) === "ok",
    );
  }

  function canRemove(member: Member): boolean {
    return (
      checkRemoval({
        actorRole: myRole,
        targetRole: member.role,
        isSelf: member.id === myId,
        ownerCount,
      }) === "ok"
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">{workspace.data.name} · Üyeler</h1>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}

      <Card>
        <CardContent>
          <ul className="flex flex-col divide-y">
            {members.data.map((member) => {
              const options = roleOptions(member);
              const isSelf = member.id === myId;
              return (
                <li
                  key={member.id}
                  className="flex items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {member.name} {isSelf && "(sen)"}
                    </p>
                    <p className="text-muted-foreground">@{member.username}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {options.length > 1 ? (
                      <select
                        aria-label={`${member.name} rolü`}
                        className={selectClass}
                        value={member.role}
                        disabled={changeRole.isPending}
                        onChange={(e) =>
                          changeRole.mutate({
                            userId: member.id,
                            role: e.target.value as Role,
                          })
                        }
                      >
                        {options.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-muted-foreground">
                        {member.role}
                      </span>
                    )}
                    {canRemove(member) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={remove.isPending}
                        onClick={() => {
                          const question = isSelf
                            ? "Bu çalışma alanından ayrılmak istediğine emin misin?"
                            : `${member.name} çalışma alanından çıkarılsın mı?`;
                          if (window.confirm(question))
                            remove.mutate(member.id);
                        }}
                      >
                        {isSelf ? "Ayrıl" : "Çıkar"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {hasRole(myRole, "admin") && <InviteCard workspaceId={workspaceId} />}
    </div>
  );
}

function InviteCard({ workspaceId }: { workspaceId: string }) {
  const [role, setRole] = useState<(typeof INVITE_ROLES)[number]>("member");
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () =>
      apiFetch<{ invite: { url: string; expiresAt: string } }>(
        `${workspacePath(workspaceId)}/invites`,
        { method: "POST", body: JSON.stringify({ role }) },
      ),
    onSuccess: () => setCopied(false),
  });

  // Link sadece bu yanıtta var (sunucuda hash'i duruyor); sayfa yenilenince kaybolur.
  const invite = create.data?.invite;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Davet linki</CardTitle>
        <CardDescription>
          Link 7 gün geçerli ve tek kullanımlık. Sadece bir kez gösterilir.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <select
            aria-label="Davet rolü"
            className={selectClass}
            value={role}
            onChange={(e) =>
              setRole(e.target.value as (typeof INVITE_ROLES)[number])
            }
          >
            {INVITE_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <Button onClick={() => create.mutate()} disabled={create.isPending}>
            Link oluştur
          </Button>
        </div>
        {create.error && (
          <p role="alert" className="text-sm text-destructive">
            {create.error.message}
          </p>
        )}
        {invite && (
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={invite.url}
              aria-label="Davet linki"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              variant="outline"
              onClick={() =>
                void navigator.clipboard
                  .writeText(invite.url)
                  .then(() => setCopied(true))
              }
            >
              {copied ? "Kopyalandı" : "Kopyala"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
