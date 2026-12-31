import { Plus } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AdminInbox, AdminUser } from "@/lib/api";
import { avatarColor, initials } from "@/lib/avatar";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 4;

function Avatar({ user, className }: { user: AdminUser; className?: string }) {
  const color = avatarColor(user.email);
  return (
    <span
      title={user.name ? `${user.name} (${user.email})` : user.email}
      data-testid="inbox-member-avatar"
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
        className,
      )}
      style={{ backgroundColor: color.bg, color: color.fg }}
    >
      {initials(user.name, user.email)}
    </span>
  );
}

interface InboxMembersProps {
  inbox: AdminInbox;
  members: AdminUser[];
  onToggle: (userId: string) => void;
}

/**
 * Who can see an inbox, as circles of initials. The circles and the plus open
 * one menu listing every member by name, where ticking assigns them.
 */
export default function InboxMembers({
  inbox,
  members,
  onToggle,
}: InboxMembersProps) {
  if (members.length === 0) {
    return (
      <span className="text-xs italic text-text-tertiary">Admins only</span>
    );
  }
  const assigned = members.filter((u) => inbox.assignedUserIds.includes(u.id));
  const extra = assigned.length - MAX_SHOWN;
  const names = assigned.map((u) => u.name || u.email).join(", ");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="inbox-members-button"
          aria-label={`Members of ${inbox.email}: ${names || "admins only"}`}
          className="flex items-center rounded-full focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/30"
        >
          {assigned.slice(0, MAX_SHOWN).map((u) => (
            <Avatar key={u.id} user={u} className="-mr-1.5 ring-2 ring-card" />
          ))}
          {extra > 0 && (
            <span className="-mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-bg-muted text-[10px] font-semibold text-text-secondary ring-2 ring-card">
              +{extra}
            </span>
          )}
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-dashed border-border-strong bg-card text-text-tertiary transition-colors hover:border-text-tertiary hover:text-text-primary",
              assigned.length > 0 && "ml-2.5",
            )}
          >
            <Plus size={12} />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64">
        <DropdownMenuLabel className="font-sans text-xs font-normal normal-case tracking-normal">
          Members who can use this inbox. Admins always can.
        </DropdownMenuLabel>
        {members.map((u) => {
          const on = inbox.assignedUserIds.includes(u.id);
          return (
            <DropdownMenuCheckboxItem
              key={u.id}
              checked={on}
              // Stay open, so several people can be ticked in one go.
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={() => onToggle(u.id)}
              data-testid="inbox-member-toggle"
              data-user-id={u.id}
              data-assigned={on}
              className="gap-2"
            >
              <Avatar user={u} />
              <span className="min-w-0">
                <span className="block truncate">{u.name || u.email}</span>
                {u.name && (
                  <span className="block truncate text-xs text-text-tertiary">
                    {u.email}
                  </span>
                )}
              </span>
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
