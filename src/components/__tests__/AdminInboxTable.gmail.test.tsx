import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AdminInboxTable from "@/components/AdminInboxTable";
import {
  fetchAdminInboxes,
  fetchAdminUsers,
  fetchGmailAccounts,
  fetchOutlookAccounts,
  updateInboxSettings,
  type AdminInbox,
  type GmailAccount,
} from "@/lib/api";

vi.mock("@/lib/api", () => ({
  fetchAdminInboxes: vi.fn(),
  fetchAdminUsers: vi.fn(),
  fetchGmailAccounts: vi.fn(),
  // No Outlook mailboxes in these tests; the Outlook ones live below.
  fetchOutlookAccounts: vi.fn(() => Promise.resolve([])),
  // The fork's table also lists each inbox's rules.
  fetchRules: vi.fn(() => Promise.resolve([])),
  updateInboxSettings: vi.fn(),
  updateInboxAssignments: vi.fn(),
  createInbox: vi.fn(),
  deleteInbox: vi.fn(),
}));

// The fork's table links to the Automations page, so it renders in a router
// (`wrapper: MemoryRouter` below).

// The signature editor pulls in Tiptap/ProseMirror, which has nothing to do
// with the Source control and is slow to boot in jsdom.
vi.mock("@/components/TiptapEditor", () => ({
  default: () => <div data-testid="tiptap-stub" />,
}));

const mInboxes = vi.mocked(fetchAdminInboxes);
const mUsers = vi.mocked(fetchAdminUsers);
const mAccounts = vi.mocked(fetchGmailAccounts);
const mUpdate = vi.mocked(updateInboxSettings);

// The fork's per-inbox settings, at their defaults.
const forkInboxDefaults = {
  threadingMode: "relationship" as const,
  threadBackfill: null,
  spamThreshold: null,
  agentInstructions: null,
  agentAutodraft: false,
  purpose: "mail" as const,
  testRetentionDays: null,
  plusAddresses: false,
};

const inbox = (over: Partial<AdminInbox> & { email: string }): AdminInbox => ({
  ...forkInboxDefaults,
  spamFilter: { enabled: false, spamMessages: 0, hamMessages: 0, ready: false },
  displayName: null,
  displayMode: "chat",
  signatureHtml: null,
  forwardTo: null,
  assignedUserIds: [],
  source: "cloudflare",
  gmailAccountId: null,
  outlookAccountId: null,
  ...over,
});

const gmailAccount = (
  over: Partial<GmailAccount> & { id: string; emailAddress: string },
): GmailAccount => ({
  lastSyncedAt: null,
  lastError: null,
  lastGapAt: null,
  backfill: {
    status: "done",
    count: 0,
    completedAt: null,
    progress: 1,
    reachedAt: null,
  },
  // Unix seconds, like the worker writes — not milliseconds.
  createdAt: 1_700_000_000,
  connectedBy: null,
  ...over,
});

/**
 * Three inboxes and two connected mailboxes on purpose: a control that always
 * acted on the first row, or always sent the first account's id, would still
 * pass a one-row / one-account fixture.
 */
const BILLING = "billing@acme.dev";
const SUPPORT = "support@acme.dev";
const SALES = "sales@acme.dev";

const ACCT_OPS = gmailAccount({
  id: "acct_ops",
  emailAddress: "ops@gmail.test",
});
const ACCT_DESK = gmailAccount({
  id: "acct_desk",
  emailAddress: "desk@gmail.test",
});

function seed(over?: { inboxes?: AdminInbox[]; accounts?: GmailAccount[] }) {
  mInboxes.mockResolvedValue(
    over?.inboxes ?? [
      inbox({ email: BILLING }),
      inbox({ email: SUPPORT }),
      inbox({ email: SALES, source: "gmail", gmailAccountId: ACCT_DESK.id }),
    ],
  );
  mAccounts.mockResolvedValue(over?.accounts ?? [ACCT_OPS, ACCT_DESK]);
}

/** Row `<tr>` for an inbox, so assertions can't drift to a neighbouring row. */
async function rowFor(email: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const row = document.querySelector<HTMLElement>(
      `[data-testid="inbox-row"][data-inbox-email="${email}"]`,
    );
    if (!row) throw new Error(`no row for ${email}`);
    return row;
  });
}

async function sourceSelectFor(email: string): Promise<HTMLSelectElement> {
  const row = await rowFor(email);
  return within(row).getByTestId("inbox-source-select") as HTMLSelectElement;
}

/** The option text the admin actually sees in the closed select. */
function selectedLabel(select: HTMLSelectElement): string {
  return select.options[select.selectedIndex]?.textContent?.trim() ?? "";
}

beforeEach(() => {
  mInboxes.mockReset();
  mUsers.mockReset().mockResolvedValue([]);
  mAccounts.mockReset();
  mUpdate.mockReset();
});

describe("AdminInboxTable — Gmail source mapping", () => {
  it("shows Cloudflare for an inbox that isn't mapped to a mailbox", async () => {
    seed();
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SUPPORT);
    expect(select.value).toBe("cloudflare");
    expect(selectedLabel(select)).toBe("Cloudflare");
  });

  it("shows the mapped mailbox's address, not its id", async () => {
    seed();
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SALES);
    expect(selectedLabel(select)).toBe(ACCT_DESK.emailAddress);
    // The id is a storage detail; an admin can't act on it.
    const row = await rowFor(SALES);
    expect(row.textContent).not.toContain(ACCT_DESK.id);
    // ...and it is this inbox's mailbox, not just any connected one.
    expect(selectedLabel(select)).not.toBe(ACCT_OPS.emailAddress);
  });

  it("maps the chosen inbox to the chosen mailbox", async () => {
    seed();
    mUpdate.mockResolvedValue({
      ...forkInboxDefaults,
      email: SUPPORT,
      displayName: null,
      displayMode: "chat",
      signatureHtml: null,
      forwardTo: null,
      source: "gmail",
      gmailAccountId: ACCT_DESK.id,
      outlookAccountId: null,
    });
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    // Second row, second account: a control hard-wired to either "the first
    // one" would pass with a single-row fixture and fails here.
    const select = await sourceSelectFor(SUPPORT);
    fireEvent.change(select, { target: { value: ACCT_DESK.id } });

    await waitFor(() => expect(mUpdate).toHaveBeenCalledTimes(1));
    expect(mUpdate).toHaveBeenCalledWith(SUPPORT, {
      source: "gmail",
      gmailAccountId: ACCT_DESK.id,
    });

    await waitFor(async () =>
      expect((await sourceSelectFor(SUPPORT)).value).toBe(ACCT_DESK.id),
    );
    // The other rows were not touched.
    expect((await sourceSelectFor(BILLING)).value).toBe("cloudflare");
  });

  it("clears the mailbox id when switching back to Cloudflare", async () => {
    seed();
    mUpdate.mockResolvedValue({
      ...forkInboxDefaults,
      email: SALES,
      displayName: null,
      displayMode: "chat",
      signatureHtml: null,
      forwardTo: null,
      source: "cloudflare",
      gmailAccountId: null,
      outlookAccountId: null,
    });
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SALES);
    fireEvent.change(select, { target: { value: "cloudflare" } });

    await waitFor(() => expect(mUpdate).toHaveBeenCalledTimes(1));
    const [email, patch] = mUpdate.mock.calls[0];
    expect(email).toBe(SALES);
    expect(patch.source).toBe("cloudflare");
    // Explicitly null, not merely absent and not the stale id: a Cloudflare
    // row that still carries a gmailAccountId lies about itself.
    expect("gmailAccountId" in patch).toBe(true);
    expect(patch.gmailAccountId).toBeNull();

    await waitFor(async () =>
      expect(selectedLabel(await sourceSelectFor(SALES))).toBe("Cloudflare"),
    );
  });

  it("shows the server's rejection verbatim and reverts the control", async () => {
    const serverMessage =
      'ops@gmail.test cannot send as support@acme.dev. Add it under Gmail’s "Send mail as", then map this inbox again.';
    seed();
    mUpdate.mockRejectedValue(new Error(serverMessage));
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SUPPORT);
    fireEvent.change(select, { target: { value: ACCT_OPS.id } });

    await waitFor(() => expect(mUpdate).toHaveBeenCalledTimes(1));

    const row = await rowFor(SUPPORT);
    await waitFor(() =>
      expect(within(row).getByTestId("inbox-source-error").textContent).toBe(
        serverMessage,
      ),
    );
    // A generic message here would throw away the one thing the admin can act on.
    expect(screen.queryByText(/failed to update inbox/i)).toBeNull();

    // The row was not changed server-side, so the control must not claim it was.
    const after = await sourceSelectFor(SUPPORT);
    expect(after.value).toBe("cloudflare");
    expect(selectedLabel(after)).toBe("Cloudflare");
  });

  it("offers no mailbox when none is connected, and says to connect one", async () => {
    seed({ accounts: [] });
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SUPPORT);
    const labels = Array.from(select.options).map((o) => o.textContent?.trim());
    expect(labels).not.toContain(ACCT_OPS.emailAddress);
    expect(labels).not.toContain(ACCT_DESK.emailAddress);
    expect(select.disabled).toBe(true);
    expect(labels.some((l) => /connect a mailbox first/i.test(l ?? ""))).toBe(
      true,
    );
  });
});

describe("AdminInboxTable — re-reading after a mailbox changed", () => {
  it("re-reads both lists when the page signals a change", async () => {
    // The section above this table disconnects a mailbox in place, which also
    // unmaps the inboxes that read from it. Without the re-read the operator
    // keeps being offered a mailbox that no longer exists.
    seed();
    const { rerender } = render(<AdminInboxTable gmailVersion={0} />, {
      wrapper: MemoryRouter,
    });
    await sourceSelectFor(SALES);
    expect(mAccounts).toHaveBeenCalledTimes(1);
    expect(mInboxes).toHaveBeenCalledTimes(1);

    mAccounts.mockResolvedValue([ACCT_OPS]);
    mInboxes.mockResolvedValue([
      inbox({ email: BILLING }),
      inbox({ email: SUPPORT }),
      inbox({ email: SALES }),
    ]);
    rerender(<AdminInboxTable gmailVersion={1} />);

    await waitFor(() => expect(mAccounts).toHaveBeenCalledTimes(2));
    expect(mInboxes).toHaveBeenCalledTimes(2);
    // The disconnected mailbox is gone from the options, and the row that
    // pointed at it now reads Cloudflare rather than a dangling id.
    await waitFor(async () =>
      expect(selectedLabel(await sourceSelectFor(SALES))).toBe("Cloudflare"),
    );
    const labels = Array.from((await sourceSelectFor(SUPPORT)).options).map(
      (o) => o.textContent?.trim(),
    );
    expect(labels).not.toContain(ACCT_DESK.emailAddress);
    expect(labels).toContain(ACCT_OPS.emailAddress);
  });

  it("does not re-read the inboxes on first mount", async () => {
    // The initial load already fetched them; a second round trip on every
    // mount is the cost this signal exists to avoid.
    seed();
    render(<AdminInboxTable gmailVersion={0} />, { wrapper: MemoryRouter });
    await sourceSelectFor(SALES);
    expect(mInboxes).toHaveBeenCalledTimes(1);
  });
});

/**
 * "The mailbox is gone" and "we could not ask" look identical on a closed
 * <select>, and the first one talks the operator into unmapping a working
 * inbox. They must not share a label.
 */
describe("AdminInboxTable — a mapping we could not verify", () => {
  it("does not claim a mapped mailbox is disconnected when the list failed to load", async () => {
    mInboxes.mockResolvedValue([
      inbox({ email: SALES, source: "gmail", gmailAccountId: ACCT_DESK.id }),
    ]);
    mAccounts.mockRejectedValue(new Error("API error: 500"));
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SALES);
    // The visible label — the only text on a closed select — must not assert
    // a disconnection nobody observed.
    expect(selectedLabel(select)).not.toMatch(/no longer connected/i);
    expect(selectedLabel(select)).toMatch(/could ?n.t check/i);
    // And the control is locked, because switching it is a real PATCH that
    // would unmap an inbox that is probably fine.
    expect(select.disabled).toBe(true);
  });

  it("still says a mapping is orphaned when the list loaded without it", async () => {
    // The list came back, and this mapping's mailbox is genuinely not in it.
    mInboxes.mockResolvedValue([
      inbox({ email: SALES, source: "gmail", gmailAccountId: "acct_gone" }),
    ]);
    mAccounts.mockResolvedValue([ACCT_OPS]);
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SALES);
    expect(selectedLabel(select)).toMatch(/no longer connected/i);
    expect(selectedLabel(select)).not.toMatch(/could ?n.t check/i);
    // This one the operator can and should act on.
    expect(select.disabled).toBe(false);
  });

  it("locks an unmapped row and says why the list is empty", async () => {
    // Nothing to pick, so nothing to pick from: the row stays on Cloudflare
    // and is locked, with the reason readable in the dropdown rather than
    // silently offering an empty list.
    mInboxes.mockResolvedValue([inbox({ email: BILLING })]);
    mAccounts.mockRejectedValue(new Error("API error: 500"));
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(BILLING);
    expect(selectedLabel(select)).toBe("Cloudflare");
    expect(select.disabled).toBe(true);
    const labels = Array.from(select.options).map((o) => o.textContent?.trim());
    expect(
      labels.some((l) => /could ?n.t load connected mailboxes/i.test(l ?? "")),
    ).toBe(true);
  });

  /**
   * The case the first-load-fails tests cannot reach: the list loaded once,
   * then a re-fetch — the one every disconnect fires — failed. `accounts` is
   * still populated, so "the list is empty" no longer implies "the list is
   * unknown", and the lock has to come from the failure itself.
   */
  it("keeps naming the mailbox, and locks the row, when a re-fetch fails", async () => {
    seed();
    const { rerender } = render(<AdminInboxTable gmailVersion={0} />, {
      wrapper: MemoryRouter,
    });

    const before = await sourceSelectFor(SALES);
    expect(selectedLabel(before)).toBe(ACCT_DESK.emailAddress);
    expect(before.disabled).toBe(false);

    mAccounts.mockRejectedValue(new Error("API error: 500"));
    rerender(<AdminInboxTable gmailVersion={1} />);
    await waitFor(() => expect(mAccounts).toHaveBeenCalledTimes(2));

    const after = await sourceSelectFor(SALES);
    // We can still resolve this id from the last good list, so say the
    // address. Falling back to "Couldn't check — still mapped to <id>" shows
    // an opaque nanoid for a mapping we can perfectly well name.
    await waitFor(() =>
      expect(selectedLabel(after)).toBe(ACCT_DESK.emailAddress),
    );
    expect(selectedLabel(after)).not.toMatch(/could ?n.t check/i);
    // But the list is out of date, so changing the mapping — a real PATCH —
    // is refused until it is reloaded. This is the I4 hazard: an enabled
    // control here is one an operator unmaps a working inbox with.
    expect(after.disabled).toBe(true);
    // And exactly one option per value: a second option sharing the mapped
    // id would win the controlled select and decide the label.
    const values = Array.from(after.options).map((o) => o.value);
    expect(values.filter((v) => v === ACCT_DESK.id)).toHaveLength(1);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe("AdminInboxTable — Outlook mailboxes", () => {
  const mOutlook = vi.mocked(fetchOutlookAccounts);
  const OUTLOOK = gmailAccount({
    id: "ol_jane",
    emailAddress: "jane@contoso.com",
  });

  afterEach(() => {
    mOutlook.mockReset().mockResolvedValue([]);
  });

  it("offers both providers' mailboxes, grouped, and maps an inbox to Outlook", async () => {
    seed();
    mOutlook.mockResolvedValue([OUTLOOK]);
    mUpdate.mockResolvedValue({
      ...forkInboxDefaults,
      email: SUPPORT,
      displayName: null,
      displayMode: "chat",
      signatureHtml: null,
      forwardTo: null,
      source: "outlook",
      gmailAccountId: null,
      outlookAccountId: OUTLOOK.id,
    });
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const select = await sourceSelectFor(SUPPORT);
    await waitFor(() =>
      expect(
        Array.from(select.querySelectorAll("optgroup")).map((g) => g.label),
      ).toEqual(["Google", "Microsoft"]),
    );

    fireEvent.change(select, { target: { value: `outlook:${OUTLOOK.id}` } });

    await waitFor(() => expect(mUpdate).toHaveBeenCalledTimes(1));
    expect(mUpdate).toHaveBeenCalledWith(SUPPORT, {
      source: "outlook",
      outlookAccountId: OUTLOOK.id,
    });
    await waitFor(async () =>
      expect(selectedLabel(await sourceSelectFor(SUPPORT))).toBe(
        "jane@contoso.com",
      ),
    );
  });

  it("shows an inbox already mapped to Outlook by its mailbox address", async () => {
    seed({
      inboxes: [
        inbox({
          email: SUPPORT,
          source: "outlook",
          outlookAccountId: OUTLOOK.id,
        }),
      ],
    });
    mOutlook.mockResolvedValue([OUTLOOK]);
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    await waitFor(async () =>
      expect(selectedLabel(await sourceSelectFor(SUPPORT))).toBe(
        "jane@contoso.com",
      ),
    );
  });
});

describe("AdminInboxTable — Accept plus addresses", () => {
  const TEST = "e2e@acme.dev";

  it("shows the switch for a Cloudflare inbox only, and saves it", async () => {
    seed({
      inboxes: [
        inbox({ email: BILLING }),
        inbox({ email: TEST, purpose: "test" }),
        inbox({ email: SALES, source: "gmail", gmailAccountId: ACCT_DESK.id }),
      ],
    });
    mUpdate.mockResolvedValue({
      ...forkInboxDefaults,
      email: BILLING,
      displayName: null,
      displayMode: "chat",
      signatureHtml: null,
      forwardTo: null,
      source: "cloudflare",
      gmailAccountId: null,
      outlookAccountId: null,
      plusAddresses: true,
    });
    render(<AdminInboxTable />, { wrapper: MemoryRouter });

    const billing = await rowFor(BILLING);
    const toggle = within(billing).getByRole("switch", {
      name: `Accept plus addresses ${BILLING}`,
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(billing.textContent).toContain(
      "Mail to billing+anything@acme.dev lands here.",
    );
    expect(
      within(await rowFor(TEST)).queryByTestId("inbox-plus-addresses-toggle"),
    ).toBeNull();
    expect(
      within(await rowFor(SALES)).queryByTestId("inbox-plus-addresses-toggle"),
    ).toBeNull();

    fireEvent.click(toggle);
    await waitFor(() => expect(mUpdate).toHaveBeenCalledTimes(1));
    expect(mUpdate).toHaveBeenCalledWith(BILLING, { plusAddresses: true });
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
  });
});
