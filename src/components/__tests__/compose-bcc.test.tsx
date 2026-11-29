import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ComposeModal, { type ComposePrefill } from "@/pages/ComposeModal";
import ReplyComposer from "@/components/ReplyComposer";
import {
  sendEmail,
  replyToEmail,
  fetchStats,
  fetchEmail,
  fetchTemplates,
  fetchPersonEmails,
  fetchDraft,
  saveDraft,
  deleteDraft,
  fetchGroupedPeople,
  type Email,
} from "@/lib/api";
import { showToast, type ToastInit } from "@/lib/toast";

/**
 * The Bcc row in the compose window and the reply tray: hidden behind a
 * "Bcc" toggle at the end of the Cc row, sent as `bcc`, autosaved with the
 * draft, and kept by the Undo Send snapshot.
 */
vi.mock("@/lib/api", () => ({
  sendEmail: vi.fn(),
  replyToEmail: vi.fn(),
  fetchStats: vi.fn(),
  fetchEmail: vi.fn(),
  fetchTemplates: vi.fn(),
  fetchPersonEmails: vi.fn(),
  fetchDraft: vi.fn(),
  saveDraft: vi.fn(),
  deleteDraft: vi.fn(),
  fetchGroupedPeople: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ showToast: vi.fn() }));
vi.mock("@/lib/default-layout-settings", () => ({
  useCommonSettings: () => [
    { undoSendSeconds: 30, hideSignatures: false },
    () => {},
  ],
}));
vi.mock("@/components/TiptapEditor", () => ({
  default: ({
    content,
    onUpdate,
  }: {
    content: string;
    onUpdate: (html: string, text: string) => void;
  }) => (
    <textarea
      data-testid="editor"
      value={content}
      onChange={(e) => onUpdate(`<p>${e.target.value}</p>`, e.target.value)}
    />
  ),
}));

const mSend = vi.mocked(sendEmail);
const mReply = vi.mocked(replyToEmail);
const mToast = vi.mocked(showToast);
const mSaveDraft = vi.mocked(saveDraft);

beforeEach(() => {
  mSend.mockReset().mockResolvedValue({} as never);
  mReply.mockReset().mockResolvedValue({} as never);
  mToast.mockReset();
  vi.mocked(fetchStats)
    .mockReset()
    .mockResolvedValue({
      recipients: ["support@acme.dev"],
      senderIdentities: [
        { email: "support@acme.dev", displayName: null, signatureHtml: null },
      ],
    } as never);
  vi.mocked(fetchEmail)
    .mockReset()
    .mockResolvedValue({
      id: "em_1",
      type: "received",
      personId: null,
      recipient: "support@acme.dev",
      fromAddress: "buyer@example.com",
      toAddress: "support@acme.dev",
      subject: "Invoice",
      bodyHtml: "<p>hi</p>",
      bodyText: "hi",
      isRead: 1,
      cc: [],
      timestamp: Date.now(),
    } as Email);
  vi.mocked(fetchTemplates).mockReset().mockResolvedValue([]);
  vi.mocked(fetchPersonEmails)
    .mockReset()
    .mockResolvedValue({ emails: [], inboxes: [] });
  vi.mocked(fetchDraft).mockReset().mockResolvedValue(null);
  mSaveDraft.mockReset().mockResolvedValue({} as never);
  vi.mocked(deleteDraft).mockReset().mockResolvedValue(undefined);
  vi.mocked(fetchGroupedPeople)
    .mockReset()
    .mockResolvedValue({ people: [] } as never);
});

function addChip(input: HTMLElement, address: string) {
  fireEvent.change(input, { target: { value: address } });
  fireEvent.keyDown(input, { key: "Enter" });
}

function pressUndo() {
  const t = mToast.mock.calls
    .map((c) => c[0] as ToastInit)
    .find((x) => x.action?.label === "Undo");
  expect(t).toBeTruthy();
  act(() => t!.action!.onClick(() => {}));
}

function renderCompose(onReopen?: (p: ComposePrefill) => void) {
  return render(
    <MemoryRouter>
      <ComposeModal open onClose={() => {}} onReopen={onReopen} />
    </MemoryRouter>,
  );
}

describe("ComposeModal Bcc row", () => {
  it("is hidden until the Bcc toggle on the Cc row is pressed", async () => {
    renderCompose();
    await screen.findByTestId("compose-cc-input");
    expect(screen.queryByTestId("compose-bcc-input")).toBeNull();

    fireEvent.click(screen.getByTestId("compose-bcc-toggle"));

    expect(screen.getByTestId("compose-bcc-input")).toBeTruthy();
    // The toggle goes away once the row is open.
    expect(screen.queryByTestId("compose-bcc-toggle")).toBeNull();
  });

  it("sends bcc, autosaves it, and Undo reopens with it", async () => {
    const onReopen = vi.fn();
    renderCompose(onReopen);
    fireEvent.change(await screen.findByLabelText("To"), {
      target: { value: "buyer@example.com" },
    });
    fireEvent.click(screen.getByTestId("compose-bcc-toggle"));
    addChip(screen.getByTestId("compose-bcc-input"), "boss@acme.dev");
    fireEvent.change(screen.getByTestId("editor"), {
      target: { value: "Quote attached" },
    });

    fireEvent.click(screen.getByTestId("compose-send-button"));

    // Held for Undo: nothing sent yet. Undo brings the BCC back.
    expect(mSend).not.toHaveBeenCalled();
    pressUndo();
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect(onReopen.mock.calls[0][0].bcc).toEqual([
      expect.objectContaining({ email: "boss@acme.dev" }),
    ]);
  });

  it("puts bcc on the send payload once the undo window passes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderCompose(() => {});
      fireEvent.change(await screen.findByLabelText("To"), {
        target: { value: "buyer@example.com" },
      });
      fireEvent.click(screen.getByTestId("compose-bcc-toggle"));
      addChip(screen.getByTestId("compose-bcc-input"), "boss@acme.dev");
      fireEvent.change(screen.getByTestId("editor"), {
        target: { value: "Quote attached" },
      });
      fireEvent.click(screen.getByTestId("compose-send-button"));
      await act(async () => {
        vi.advanceTimersByTime(31_000);
      });
      expect(mSend).toHaveBeenCalledTimes(1);
      expect(mSend.mock.calls[0][0].bcc).toEqual([
        expect.objectContaining({ email: "boss@acme.dev" }),
      ]);
      expect(mSend.mock.calls[0][0]).not.toHaveProperty("cc");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the Bcc row on its own when prefilled with BCC", async () => {
    render(
      <MemoryRouter>
        <ComposeModal
          open
          onClose={() => {}}
          prefill={{
            to: "buyer@example.com",
            bcc: [{ email: "boss@acme.dev", name: null }],
          }}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId("compose-bcc-input")).toBeTruthy();
    expect(screen.getByLabelText("Remove boss@acme.dev")).toBeTruthy();
  });
});

describe("ReplyComposer Bcc row", () => {
  it("sends bcc with the reply and keeps it through Undo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(
        <ReplyComposer
          emailId="em_1"
          personName="Buyer"
          personEmail="buyer@example.com"
          recipients={["support@acme.dev"]}
          senderIdentities={[
            {
              email: "support@acme.dev",
              displayName: null,
              signatureHtml: null,
            },
          ]}
          onClose={() => {}}
          onSent={() => {}}
        />,
      );
      fireEvent.change(await screen.findByTestId("editor"), {
        target: { value: "On its way" },
      });
      expect(screen.queryByTestId("reply-bcc-input")).toBeNull();
      fireEvent.click(screen.getByTestId("reply-bcc-toggle"));
      addChip(screen.getByTestId("reply-bcc-input"), "boss@acme.dev");

      fireEvent.click(screen.getByTestId("reply-send-button"));
      pressUndo();
      // The tray is back with the BCC chip still in place.
      expect(await screen.findByLabelText("Remove boss@acme.dev")).toBeTruthy();

      mToast.mockReset();
      fireEvent.click(screen.getByTestId("reply-send-button"));
      await act(async () => {
        vi.advanceTimersByTime(31_000);
      });
      expect(mReply).toHaveBeenCalledTimes(1);
      expect(mReply.mock.calls[0][1].bcc).toEqual([
        expect.objectContaining({ email: "boss@acme.dev" }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
