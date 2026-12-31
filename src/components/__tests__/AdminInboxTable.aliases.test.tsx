import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminInboxTable from "@/components/AdminInboxTable";
import {
  addInboxAlias,
  createInbox,
  fetchMailDomains,
  updateInboxAssignments,
  type AdminUser,
  fetchAdminInboxes,
  fetchAdminUsers,
  type AdminInbox,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  fetchAdminInboxes: vi.fn(),
  fetchAdminUsers: vi.fn(),
  fetchMailDomains: vi.fn(() =>
    Promise.resolve({ managedBy: null, domains: [] }),
  ),
  fetchGmailAccounts: vi.fn(() => Promise.resolve([])),
  fetchOutlookAccounts: vi.fn(() => Promise.resolve([])),
  addInboxAlias: vi.fn(),
  createInbox: vi.fn(),
  updateInboxAssignments: vi.fn(),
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
    fireEvent.click(screen.getByText("brand.org"));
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

  it("offers the configured domains, only receiving ones for an alias", async () => {
    vi.mocked(fetchMailDomains).mockResolvedValue({
      managedBy: "cli",
      domains: [
        { domain: "acme.com", receives: true, sends: true, source: "cli" },
        { domain: "brand.org", receives: true, sends: false, source: "cli" },
        { domain: "news.net", receives: false, sends: true, source: "cli" },
      ],
    });
    vi.mocked(fetchAdminInboxes).mockResolvedValue([inbox("a@acme.com")]);
    vi.mocked(createInbox).mockRejectedValue(new Error("stop"));
    render(<AdminInboxTable />);
    const select = (await screen.findByTestId(
      "inbox-create-email-domain",
    )) as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      "acme.com",
      "brand.org",
      "news.net (sends only)",
    ]);
    const list = screen.getByTestId("mail-domains").textContent;
    expect(list).toContain("brand.orgReceives only");
    expect(list).toContain("npx saasmail domains add");

    const local = screen.getByTestId("inbox-create-email") as HTMLInputElement;
    fireEvent.change(local, { target: { value: "sales" } });
    fireEvent.change(select, { target: { value: "news.net" } });
    fireEvent.submit(local.closest("form")!);
    await screen.findByText("stop");
    expect(createInbox).toHaveBeenLastCalledWith({
      email: "sales@news.net",
      displayName: null,
    });

    // A pasted address is taken apart; one on another domain is explained.
    fireEvent.change(local, { target: { value: "x@brand.org" } });
    expect([local.value, select.value]).toEqual(["x", "brand.org"]);
    fireEvent.change(local, { target: { value: "x@other.io" } });
    expect(screen.getByRole("alert").textContent).toContain("other.io");

    fireEvent.click(screen.getByTestId("inbox-alias-add"));
    const alias = screen.getByTestId(
      "inbox-alias-input-domain",
    ) as HTMLSelectElement;
    expect([...alias.options].map((o) => o.value)).toEqual([
      "acme.com",
      "brand.org",
    ]);
  });

  it("shows assigned members as initials and assigns from the menu", async () => {
    const user = (id: string, name: string) =>
      ({ id, name, email: `${id}@x.com`, role: "member" }) as AdminUser;
    vi.mocked(fetchAdminUsers).mockResolvedValue([
      user("u1", "Jane Doe"),
      user("u2", "Sam Lee"),
    ]);
    vi.mocked(fetchAdminInboxes).mockResolvedValue([
      inbox("a@acme.com", { assignedUserIds: ["u1"] }),
    ]);
    vi.mocked(updateInboxAssignments).mockRejectedValue(new Error("offline"));
    render(<AdminInboxTable />);
    const button = await screen.findByTestId("inbox-members-button");
    expect(button.textContent).toBe("JD");
    expect(button.getAttribute("aria-label")).toContain("Jane Doe");
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(await screen.findByText("Sam Lee"));
    expect(button.textContent).toBe("JDSL");
    expect(updateInboxAssignments).toHaveBeenCalledWith("a@acme.com", [
      "u1",
      "u2",
    ]);
    // A failed save goes back to what is stored.
    await waitFor(() => expect(button.textContent).toBe("JD"));
  });
});
