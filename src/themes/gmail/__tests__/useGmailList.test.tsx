// docs/mailbox-state.md § Folders: Trash hides a row in every folder but
// Trash, All Mail included, so trashing a row there takes it off the list.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useGmailList } from "@/themes/gmail/useGmailList";
import {
  fetchGroupedPeople,
  fetchStats,
  undoMailState,
  updateMailState,
  type GroupedItem,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  deletePerson: vi.fn(),
  fetchGroupedIds: vi.fn(),
  fetchGroupedPeople: vi.fn(),
  fetchStats: vi.fn(),
  markConversationsRead: vi.fn(),
  markPeopleRead: vi.fn(),
  undoMailState: vi.fn(),
  updateMailState: vi.fn(),
}));
vi.mock("@/hooks/useRealtimeUpdates", () => ({
  useRealtimeUpdates: () => {},
}));
vi.mock("@/lib/toast", () => ({ showToast: vi.fn() }));

const mFetch = vi.mocked(fetchGroupedPeople);
const mUpdate = vi.mocked(updateMailState);
const mUndo = vi.mocked(undoMailState);

function row(id: string): GroupedItem {
  return {
    type: "person",
    id,
    starred: false,
    pinned: false,
    archivedAt: null,
    snoozedUntil: null,
    trashedAt: null,
    unreadCount: 0,
  } as unknown as GroupedItem;
}

const page = (data: GroupedItem[]) =>
  ({ data, total: data.length }) as unknown as Awaited<
    ReturnType<typeof fetchGroupedPeople>
  >;

beforeEach(() => {
  mFetch.mockReset();
  mUpdate.mockReset();
  mUndo.mockReset();
  vi.mocked(fetchStats).mockResolvedValue(null as never);
});

describe("useGmailList in All Mail", () => {
  it("takes a trashed row off the list, and Undo brings it back", async () => {
    const [a, b] = [row("a"), row("b")];
    mFetch.mockResolvedValue(page([a, b]));
    const undo = [{ kind: "state", refs: ["received:1"], change: {} }];
    mUpdate.mockResolvedValue({ data: [], undo } as never);
    mUndo.mockResolvedValue(undefined);

    const { result } = renderHook(() => useGmailList({ folder: "all" }));
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    // What the server lists for All Mail once `a` is in Trash.
    mFetch.mockResolvedValue(page([b]));
    await act(() => result.current.actions.trash([a]));
    expect(result.current.items.map((it) => it.id)).toEqual(["b"]);
    expect(result.current.total).toBe(1);

    mFetch.mockResolvedValue(page([a, b]));
    act(() => result.current.undoLast());
    await waitFor(() =>
      expect(result.current.items.map((it) => it.id)).toEqual(["a", "b"]),
    );
    expect(mUndo).toHaveBeenCalledWith(undo);
  });
});
