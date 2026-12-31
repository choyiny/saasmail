import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminInboxTable from "@/components/AdminInboxTable";
import {
  addInboxAlias,
  fetchAdminInboxes,
  fetchAdminUsers,
  type AdminInbox,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  fetchAdminInboxes: vi.fn(),
  fetchAdminUsers: vi.fn(),
  fetchGmailAccounts: vi.fn(() => Promise.resolve([])),
  fetchOutlookAccounts: vi.fn(() => Promise.resolve([])),
  addInboxAlias: vi.fn(),
  removeInboxAlias: vi.fn(),
}));
vi.mock("@/components/TiptapEditor", () => ({ default: () => null }));

const inbox = (email: string, over: Partial<AdminInbox> = {}): AdminInbox => ({
  email,
  displayName: null,
  displayMode: "chat",
  signatureHtml: null,
  forwardTo: null,
  forwardReplyMode: "direct",
  assignedUserIds: [],
  source: "cloudflare",
  gmailAccountId: null,
  outlookAccountId: null,
  aliases: [],
  aliasOf: null,
  ...over,
});
const rows = () =>
  screen.getAllByTestId("inbox-row").map((r) => r.dataset.inboxEmail);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchAdminUsers).mockResolvedValue([]);
});

describe("AdminInboxTable aliases and domains", () => {
  it("adds an alias, showing the server's reason when refused", async () => {
    vi.mocked(fetchAdminInboxes)
      .mockResolvedValueOnce([inbox("support@acme.com")])
      .mockResolvedValue([
        inbox("support@acme.com", { aliases: ["hello@brand.org"] }),
      ]);
    vi.mocked(addInboxAlias)
      .mockRejectedValueOnce(new Error("hello@brand.org is already an inbox."))
      .mockResolvedValueOnce({
        email: "support@acme.com",
        aliases: ["hello@brand.org"],
      });
    render(<AdminInboxTable />);
    fireEvent.click(await screen.findByTestId("inbox-alias-add"));
    const input = screen.getByTestId("inbox-alias-input");
    fireEvent.change(input, { target: { value: "Hello@brand.org" } });
    fireEvent.submit(input.closest("form")!);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "already an inbox",
    );
    fireEvent.submit(input.closest("form")!);
    expect((await screen.findByTestId("inbox-alias")).textContent).toContain(
      "hello@brand.org",
    );
    expect(addInboxAlias).toHaveBeenLastCalledWith(
      "support@acme.com",
      "hello@brand.org",
    );
    expect(screen.queryByTestId("inbox-alias-input")).toBeNull();
  });

  it("filters by domain, counting aliases, and drops hidden selections", async () => {
    vi.mocked(fetchAdminInboxes).mockResolvedValue([
      inbox("a@acme.com"),
      inbox("b@acme.com", { aliases: ["b@brand.org"] }),
      inbox("c@brand.org"),
    ]);
    render(<AdminInboxTable />);
    fireEvent.click(await screen.findByLabelText("Select a@acme.com"));
    fireEvent.click(screen.getByRole("button", { name: /^brand\.org/ }));
    expect(rows()).toEqual(["b@acme.com", "c@brand.org"]);
    expect(screen.queryByText("selected")).toBeNull();
    fireEvent.click(screen.getByLabelText("Select all inboxes"));
    expect(screen.getByText("selected").previousSibling?.textContent).toBe("2");
  });

  it("shows no filter for a single domain", async () => {
    vi.mocked(fetchAdminInboxes).mockResolvedValue([
      inbox("a@acme.com"),
      inbox("b@acme.com"),
    ]);
    render(<AdminInboxTable />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByTestId("inbox-domain-filter")).toBeNull();
  });
});
