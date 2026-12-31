import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor, fireEvent, within } from "@testing-library/react";
import AdminInboxTable from "@/components/AdminInboxTable";
import {
  fetchAdminInboxes,
  fetchAdminUsers,
  fetchGmailAccounts,
  updateInboxSettings,
  type AdminInbox,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  fetchAdminInboxes: vi.fn(),
  fetchAdminUsers: vi.fn(),
  fetchMailDomains: vi.fn(() =>
    Promise.resolve({ managedBy: null, domains: [] }),
  ),
  fetchGmailAccounts: vi.fn(),
  fetchOutlookAccounts: vi.fn(() => Promise.resolve([])),
  updateInboxSettings: vi.fn(),
  updateInboxAssignments: vi.fn(),
  createInbox: vi.fn(),
  deleteInbox: vi.fn(),
}));

vi.mock("@/components/TiptapEditor", () => ({
  default: () => <div data-testid="tiptap-stub" />,
}));

const SUPPORT = "support@acme.dev";
const SALES = "sales@acme.dev";
const SYNCED = "hello@acme.dev";

const inbox = (over: Partial<AdminInbox> & { email: string }): AdminInbox => ({
  displayName: null,
  displayMode: "chat",
  signatureHtml: null,
  forwardTo: null,
  forwardReplyMode: "direct",
  assignedUserIds: [],
  aliases: [],
  aliasOf: null,
  source: "cloudflare",
  gmailAccountId: null,
  outlookAccountId: null,
  ...over,
});

async function rowFor(email: string): Promise<HTMLElement> {
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>(
      `[data-testid="inbox-row"][data-inbox-email="${email}"]`,
    );
    if (!el) throw new Error(`no row for ${email}`);
    return el;
  });
}

const SELECT = "inbox-forward-reply-mode-select";

beforeEach(() => {
  vi.mocked(fetchAdminUsers).mockReset().mockResolvedValue([]);
  vi.mocked(fetchGmailAccounts).mockReset().mockResolvedValue([]);
  vi.mocked(updateInboxSettings).mockReset();
  vi.mocked(fetchAdminInboxes)
    .mockReset()
    .mockResolvedValue([
      inbox({ email: SUPPORT, forwardTo: "me@gmail.com" }),
      inbox({ email: SALES }),
      inbox({
        email: SYNCED,
        forwardTo: "me@gmail.com",
        source: "gmail",
        gmailAccountId: "acct-1",
      }),
    ]);
});

describe("AdminInboxTable — reply mode for forwarded mail", () => {
  it("is offered only once a forward destination is set", async () => {
    render(<AdminInboxTable />);

    expect(within(await rowFor(SUPPORT)).getByTestId(SELECT)).toBeTruthy();
    expect(within(await rowFor(SALES)).queryByTestId(SELECT)).toBeNull();
  });

  it("saves the chosen mode and shows what the server stored", async () => {
    vi.mocked(updateInboxSettings).mockResolvedValue({
      email: SUPPORT,
      displayName: null,
      displayMode: "chat",
      signatureHtml: null,
      forwardTo: "me@gmail.com",
      forwardReplyMode: "relay",
      source: "cloudflare",
      gmailAccountId: null,
      outlookAccountId: null,
    });
    render(<AdminInboxTable />);

    const select = within(await rowFor(SUPPORT)).getByTestId(
      SELECT,
    ) as HTMLSelectElement;
    expect(select.value).toBe("direct");
    fireEvent.change(select, { target: { value: "relay" } });

    await waitFor(() => expect(select.value).toBe("relay"));
    expect(updateInboxSettings).toHaveBeenCalledWith(SUPPORT, {
      forwardReplyMode: "relay",
    });
  });

  it("shows the server's reason when the mode is refused", async () => {
    vi.mocked(updateInboxSettings).mockRejectedValue(
      new Error("This inbox's address is too long to carry a reply address."),
    );
    render(<AdminInboxTable />);

    const row = await rowFor(SUPPORT);
    const select = within(row).getByTestId(SELECT) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "relay" } });

    const error = await within(row).findByTestId("inbox-forward-to-error");
    expect(error.textContent).toContain("too long");
    expect(select.value).toBe("direct");
  });

  it("is locked for an inbox that does not receive through Cloudflare", async () => {
    render(<AdminInboxTable />);

    const select = within(await rowFor(SYNCED)).getByTestId(
      SELECT,
    ) as HTMLSelectElement;
    expect(select.disabled).toBe(true);
  });
});
