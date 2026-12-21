import { deleteDraft, fetchDraft, type Draft } from "@/lib/api";

/**
 * A message sent with Undo Send keeps its draft until it has really gone, so
 * reloading the tab during the delay doesn't lose it. Meanwhile its draft
 * slot is held:
 *
 * - a composer opened on that slot doesn't restore the message being sent
 *   (unless the hold is `restorable`: a composer whose Undo reopens it from
 *   the draft);
 * - once the message is sent, its draft is deleted only if the slot still
 *   holds the draft it had when Send was pressed, so a newer draft another
 *   composer saved meanwhile survives.
 *
 * A draft's version is the server's `updatedAt`, read once the sending
 * composer's last save has landed.
 */
const UNKNOWN = Symbol("unknown");
type Version = number | null | typeof UNKNOWN;

interface Hold {
  version: Promise<Version>;
  restorable: boolean;
}

const holds = new Map<string, Set<Hold>>();

export interface DraftHold {
  /** The message was sent: delete its draft unless a newer one took the slot. */
  deleteIfUnchanged(): Promise<void>;
  /** The message came back (Undo, or a failed send): its composer owns the slot. */
  release(): void;
}

export function holdDraft(
  contextKey: string,
  opts: {
    /** The sending composer's last draft save. */
    after?: Promise<unknown>;
    restorable?: boolean;
  } = {},
): DraftHold {
  const version: Promise<Version> = Promise.resolve(opts.after)
    .catch(() => undefined)
    .then(() => fetchDraft(contextKey))
    .then((draft) => draft?.updatedAt ?? null)
    .catch(() => UNKNOWN);
  const hold: Hold = { version, restorable: opts.restorable ?? false };
  let set = holds.get(contextKey);
  if (!set) {
    set = new Set();
    holds.set(contextKey, set);
  }
  set.add(hold);
  const release = () => {
    set.delete(hold);
    if (set.size === 0 && holds.get(contextKey) === set)
      holds.delete(contextKey);
  };
  return {
    release,
    async deleteIfUnchanged() {
      try {
        const sentFrom = await version;
        // The slot was empty at Send: whatever is there now is newer.
        if (sentFrom === null) return;
        if (sentFrom !== UNKNOWN) {
          const now = await fetchDraft(contextKey);
          if (!now || now.updatedAt > sentFrom) return;
        }
        // Version unknown (the read failed): delete, as before holds.
        await deleteDraft(contextKey);
      } catch {
        // The draft stays; the user can discard it.
      } finally {
        release();
      }
    },
  };
}

/** Whether `draft` belongs to a message being sent (don't restore it). */
export async function isHeldForSend(
  contextKey: string,
  draft: Draft,
): Promise<boolean> {
  const set = holds.get(contextKey);
  if (!set) return false;
  for (const hold of [...set]) {
    if (hold.restorable) continue;
    const version = await hold.version;
    if (version === UNKNOWN || (version !== null && draft.updatedAt <= version))
      return true;
  }
  return false;
}
