import type { BlockDocument } from "@worker/lib/blocks/schema";
import { statusFallbackMessage } from "@/lib/error-message";

export interface Person {
  id: string;
  email: string;
  name: string | null;
  recipient: string;
  lastEmailAt: number;
  unreadCount: number;
  totalCount: number;
  latestSubject?: string | null;
}

export interface GroupedPerson {
  type: "person";
  id: string;
  email: string;
  name: string | null;
  lastEmailAt: number;
  unreadCount: number;
  totalCount: number;
  recipientCount: number;
  recipients: string[];
  hasAttachment: number;
  linkedCount: number;
  /** Mail state (star and pin are the caller's own; archive, snooze and
   *  trash are shared per inbox) and list-row extras. */
  starred: boolean;
  pinned: boolean;
  /** Unix seconds; set only while the row is archived. */
  archivedAt: number | null;
  /** Unix seconds; set only while the row is snoozed. */
  snoozedUntil: number | null;
  /** Unix seconds; set only while the row is in Trash (shared per inbox). */
  trashedAt: number | null;
  hasSent: boolean;
  latestSubject: string | null;
  snippet: string | null;
  /** Gmail-style tab: bulk mail = promotions, social networks, automated = updates. */
  category: MailCategory;
}

/**
 * A multi-participant conversation surfaced in the inbox list. Created when
 * a thread has 2+ external participants. Internal teammates can be CC'd
 * without changing the conversation identity — they show up under
 * `ccParticipants`, not as standalone rows.
 */
export interface GroupedConversation {
  type: "group";
  id: string;
  inbox: string;
  participants: Array<{
    id: string;
    email: string;
    name: string | null;
  }>;
  ccParticipants: Array<{
    email: string;
    name: string | null;
  }>;
  lastEmailAt: number;
  unreadCount: number;
  totalCount: number;
  hasAttachment: number;
  /** Mail state (star and pin are the caller's own; archive, snooze and
   *  trash are shared per inbox) and list-row extras. */
  starred: boolean;
  pinned: boolean;
  /** Unix seconds; set only while the row is archived. */
  archivedAt: number | null;
  /** Unix seconds; set only while the row is snoozed. */
  snoozedUntil: number | null;
  /** Unix seconds; set only while the row is in Trash (shared per inbox). */
  trashedAt: number | null;
  hasSent: boolean;
  latestSubject: string | null;
  snippet: string | null;
  /** Gmail-style tab: bulk mail = promotions, social networks, automated = updates. */
  category: MailCategory;
}

/** Row state for a grouped item built on the client (not from the list). */
export const EMPTY_MAIL_ROW_STATE = {
  starred: false,
  pinned: false,
  archivedAt: null,
  snoozedUntil: null,
  trashedAt: null,
  hasSent: false,
  latestSubject: null,
  snippet: null,
  category: "primary",
} as const;

export type MailCategory = "primary" | "promotions" | "social" | "updates";

/** Discriminated union — anything that shows up in the inbox sidebar/table. */
export type GroupedItem = GroupedPerson | GroupedConversation;

export interface CcEntry {
  email: string;
  name?: string | null;
}

/** What the provider reported after accepting a sent message (docs/suppressions.md). */
export interface DeliveryProblem {
  kind: "bounced" | "complained" | "failed" | "rejected";
  bounceType: "hard" | "soft" | null;
  recipient: string;
  smtpStatus: string | null;
  detail: string | null;
  occurredAt: number;
}

export interface Email {
  id: string;
  type: "received" | "sent";
  personId: string | null;
  recipient: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  isRead: number | null;
  cc: CcEntry[];
  timestamp: number;
  /**
   * Delivery status for sent messages: "sent" | "failed" | "retrying", or for
   * a delayed send "scheduled" | "canceled". Null for received.
   */
  status?: string | null;
  attachmentCount?: number;
  attachments?: Attachment[];
  /**
   * Where a reply to this received message goes when that is not its sender:
   * the first Reply-To address that isn't one of our own inboxes. Null when
   * replies go to the sender.
   */
  replyTo?: string | null;
  /**
   * Every address a reply to this received message reaches when it follows
   * Reply-To: the first is To, the others are copied. Empty when the reply
   * simply goes to the sender.
   */
  replyRecipients?: CcEntry[];
  /** Set when this was a campaign send rather than mail someone wrote. */
  campaignId?: string | null;
  /** Sent messages: bounces and complaints the provider reported. */
  deliveryProblems?: DeliveryProblem[];
  /** Received messages that were checked: the prompt-injection verdict. */
  injectionVerdict?: "safe" | "flagged" | null;
}

export type InboxDisplayMode = "thread" | "chat";

export interface InboxMeta {
  email: string;
  displayName: string | null;
  displayMode: InboxDisplayMode;
}

export interface PersonEmailsResponse {
  emails: Email[];
  inboxes: InboxMeta[];
}

export interface Attachment {
  id: string;
  emailId: string;
  filename: string;
  contentType: string;
  size: number;
  contentId: string | null;
}

export interface Stats {
  totalPeople: number;
  totalEmails: number;
  unreadCount: number;
  recipients: string[];
  /** Unread received emails per inbox address. */
  inboxUnread: Record<string, number>;
  senderIdentities: Array<{
    email: string;
    displayName: string | null;
    signatureHtml: string | null;
  }>;
}

/** A failed API call: the server's message, its HTTP status and its `code`. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Throws the server's own `{ error }` message whenever it sends one, and the
 * bare status code only when it doesn't. The body is the actionable part —
 * a 400 naming the address that can't be sent from, a 502 saying a Gmail
 * reply was rejected *and not queued for retry* — and a UI handed only
 * "API error: 502" has nothing left to tell the user to do.
 */
async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...options,
  });
  if (!res.ok) {
    let message = statusFallbackMessage(res.status);
    let code: string | null = null;
    try {
      const body = (await res.json()) as { error?: unknown; code?: unknown };
      if (typeof body.error === "string" && body.error.trim()) {
        message = body.error;
      }
      if (typeof body.code === "string") code = body.code;
    } catch {
      // Keep the status fallback when the server did not return JSON.
    }
    throw new ApiError(message, res.status, code);
  }
  return res.json();
}

/** The header that makes a retry of the same send return the first answer. */
function idempotencyHeaders(key: string | undefined): HeadersInit | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export interface AgentStatus {
  configured: boolean;
  provider: "anthropic" | "openai" | "workers-ai" | null;
  model: string | null;
}

export interface AgentSession {
  id: string;
  title: string | null;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
  instanceName: string;
}

export async function fetchAgentApprovalSummary(
  toolName: string,
  input: Record<string, unknown>,
): Promise<{ summary: string }> {
  return apiFetch("/api/agent/approval-summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ toolName, input }),
  });
}

export interface SuggestedReply {
  id: string;
  emailId: string;
  inbox: string;
  bodyText: string;
  model: string;
  status: "pending" | "used" | "dismissed";
  createdAt: number;
  updatedAt: number;
}

export async function fetchSuggestedReply(
  emailId: string,
): Promise<SuggestedReply | null> {
  const result = await apiFetch<{ suggestion: SuggestedReply | null }>(
    `/api/suggested-replies?emailId=${encodeURIComponent(emailId)}`,
  );
  return result.suggestion;
}

export async function useSuggestedReply(id: string): Promise<SuggestedReply> {
  return apiFetch(`/api/suggested-replies/${encodeURIComponent(id)}/use`, {
    method: "POST",
  });
}

export async function dismissSuggestedReply(
  id: string,
): Promise<SuggestedReply> {
  return apiFetch(`/api/suggested-replies/${encodeURIComponent(id)}/dismiss`, {
    method: "POST",
  });
}

export async function fetchAgentStatus(): Promise<AgentStatus> {
  return apiFetch("/api/agent/status");
}

export async function fetchAgentSessions(): Promise<{
  sessions: AgentSession[];
}> {
  return apiFetch("/api/agent/sessions");
}

export async function createAgentSession(
  title?: string,
): Promise<AgentSession> {
  return apiFetch("/api/agent/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(title ? { title } : {}),
  });
}

export async function updateAgentSession(
  id: string,
  patch: { title?: string | null; archived?: boolean },
): Promise<AgentSession> {
  return apiFetch(`/api/agent/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function deleteAgentSession(
  id: string,
): Promise<{ success: true }> {
  return apiFetch(`/api/agent/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export interface Customer {
  id: string;
  displayName: string | null;
  people: Array<{ id: string; email: string; name: string | null }>;
}

export async function fetchCustomerByPerson(
  personId: string,
): Promise<{ customer: Customer | null }> {
  return apiFetch(`/api/customers/by-person/${encodeURIComponent(personId)}`);
}

export async function linkCustomerPeople(
  personId: string,
  otherPersonId: string,
): Promise<Customer> {
  return apiFetch("/api/customers/link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personId, otherPersonId }),
  });
}

export async function unlinkCustomerPerson(
  personId: string,
): Promise<{ success: true }> {
  return apiFetch("/api/customers/unlink", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personId }),
  });
}

export async function updateCustomer(
  id: string,
  displayName: string | null,
): Promise<Customer> {
  return apiFetch(`/api/customers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayName }),
  });
}

export interface PaginatedPeople {
  data: Person[];
  total: number;
  page: number;
  limit: number;
}

export async function fetchPeople(params?: {
  q?: string;
  recipient?: string;
  personId?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedPeople> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.recipient) qs.set("recipient", params.recipient);
  if (params?.personId) qs.set("personId", params.personId);
  if (params?.page) qs.set("page", params.page.toString());
  if (params?.limit) qs.set("limit", params.limit.toString());
  return apiFetch(`/api/people?${qs}`);
}

export async function fetchPerson(id: string): Promise<Person> {
  return apiFetch(`/api/people/${id}`);
}

export interface InboxAggregates {
  /** Number of rows with at least one unread email in the filtered set. */
  unreadRowCount: number;
  /** Number of rows that have at least one downloadable attachment. */
  attachmentRowCount: number;
  /** Number of person rows that span 2+ inboxes (groups don't count). */
  multiInboxRowCount: number;
  /** Sum of unread email counts across the filtered set. */
  totalUnreadEmails: number;
}

export interface PaginatedGroupedPeople {
  /** Mixed list of person + group rows, sorted by the requested key. */
  data: GroupedItem[];
  /** Total rows in the filtered set (across all pages). */
  total: number;
  page: number;
  limit: number;
  /** Aggregates over the *filtered* set so stat tiles don't lie when paged. */
  aggregates: InboxAggregates;
  /** Present when withTabCounts was requested. */
  tabCounts?: Record<MailCategory, { unread: number; new: number }> | null;
}

export type InboxSort = "recency" | "unread" | "inbox" | "attachments";
export type InboxSortDirection = "asc" | "desc";

export interface InboxSortSpec {
  key: InboxSort;
  direction: InboxSortDirection;
}

/** The natural direction for each sort key. Recency/unread/attachments
 *  default to desc (most recent / most unread / has-attachments-first);
 *  inbox defaults to asc (alphabetical). */
export function defaultDirectionFor(key: InboxSort): InboxSortDirection {
  return key === "inbox" ? "asc" : "desc";
}

export type MailFolder =
  | "all"
  | "inbox"
  | "starred"
  | "snoozed"
  | "archive"
  | "sent"
  | "trash";

export type MailItemRef = { type: "person" | "group"; id: string };

export interface MailItemState {
  type: "person" | "group";
  id: string;
  starred: boolean;
  pinned: boolean;
  archivedAt: number | null;
  snoozedUntil: number | null;
  trashedAt: number | null;
}

/**
 * How to undo a row-state change exactly: the message refs it changed and
 * their previous value, replayed by `undoMailState`.
 */
export type MailStateUndoStep =
  | {
      kind: "mailbox";
      refs: string[];
      change: { archived: boolean } | { trashed: boolean };
    }
  | { kind: "user"; refs: string[]; change: { starred: boolean } }
  | { kind: "snooze"; refs: string[]; until: number | null };

/**
 * Star, pin, archive, snooze or trash inbox rows (at most 100). Star and pin
 * are the caller's own; archive, snooze and trash change the rows' messages
 * for everyone in the inbox, as in /mail. `snoozedUntil` is unix seconds;
 * null wakes the row. On failure the list should be refetched: a failure
 * after the first write leaves part of the change applied.
 */
export async function updateMailState(
  items: MailItemRef[],
  patch: {
    starred?: boolean;
    pinned?: boolean;
    archived?: boolean;
    snoozedUntil?: number | null;
    /** The inbox's shared Trash; permanent delete is deletePerson. */
    trashed?: boolean;
  },
): Promise<{ data: MailItemState[]; undo: MailStateUndoStep[] }> {
  return apiFetch(`/api/mail-state`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, ...patch }),
  });
}

/**
 * Replay `updateMailState`'s undo steps, newest first, through the message
 * state routes: only the messages the change touched go back. A previous
 * snooze that has since passed wakes the conversation instead.
 */
export async function undoMailState(undo: MailStateUndoStep[]): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  for (const step of [...undo].reverse()) {
    for (let i = 0; i < step.refs.length; i += 500) {
      const refs = step.refs.slice(i, i + 500);
      if (step.kind === "snooze") {
        await snoozeMessages(
          refs,
          step.until !== null && step.until > now ? step.until : null,
        );
      } else {
        await setMessageState({ refs, ...step.change });
      }
    }
  }
}

export type UiTheme = "default" | "gmail" | "outlook";
export type ColorMode = "light" | "dark" | "system";
export type Density = "comfortable" | "compact";
export type Palette =
  | "navy"
  | "ink"
  | "slate"
  | "indigo"
  | "forest"
  | "claret"
  | "paper";

export interface UserPreferences {
  uiTheme: UiTheme;
  colorMode: ColorMode;
  density: Density;
  /** Colour theme of the default layout. */
  palette: Palette;
  /** Per-layout view settings, keyed by layout. */
  layoutSettings: Record<string, Record<string, unknown>>;
  /** Unix seconds each inbox tab was last viewed. */
  tabSeen: Partial<Record<MailCategory, number>>;
}

export async function fetchPreferences(): Promise<UserPreferences> {
  return apiFetch(`/api/user/preferences`);
}

export async function updatePreferences(
  patch: Partial<UserPreferences>,
): Promise<UserPreferences> {
  return apiFetch(`/api/user/preferences`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export type GroupedQuery = NonNullable<
  Parameters<typeof fetchGroupedPeople>[0]
>;

/**
 * Every row matching a list query (capped at 5000), for whole-folder
 * actions like "Mark all as read" or "Archive all".
 */
function groupedQueryString(params: GroupedQuery): URLSearchParams {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.recipient) qs.set("recipient", params.recipient);
  if (params.unread) qs.set("unread", "1");
  if (params.drafts) qs.set("drafts", "1");
  if (params.sequenced) qs.set("sequenced", "1");
  if (params.folder && params.folder !== "all") qs.set("folder", params.folder);
  if (params.hasAttachment) qs.set("hasAttachment", "1");
  if (params.from) qs.set("from", params.from);
  if (params.category) qs.set("category", params.category);
  if (params.starred) qs.set("starred", "1");
  if (params.pinned) qs.set("pinned", "1");
  if (params.after !== undefined) qs.set("after", String(params.after));
  if (params.before !== undefined) qs.set("before", String(params.before));
  if (params.subject) qs.set("subject", params.subject);
  if (params.withTabCounts) qs.set("withTabCounts", "1");
  if (params.sort && params.sort !== "recency") qs.set("sort", params.sort);
  // Only send direction when it differs from the natural default —
  // keeps the URL stable for the common case and avoids cache-busting.
  if (
    params.sort &&
    params.direction &&
    params.direction !== defaultDirectionFor(params.sort)
  ) {
    qs.set("direction", params.direction);
  }
  if (params.page) qs.set("page", params.page.toString());
  if (params.limit) qs.set("limit", params.limit.toString());
  return qs;
}

export async function fetchGroupedIds(
  params: Omit<GroupedQuery, "page" | "limit" | "withTabCounts">,
): Promise<{
  data: Array<{
    type: "person" | "group";
    id: string;
    unread: boolean;
    pinned: boolean;
  }>;
  total: number;
  truncated: boolean;
}> {
  const qs = groupedQueryString(params);
  return apiFetch(`/api/people/grouped/ids?${qs}`);
}

/** Move senders to a tab for this user ("Move to Primary"); null clears. */
export async function setCategoryOverride(
  senders: string[],
  category: MailCategory | null,
): Promise<void> {
  await apiFetch(`/api/people/category`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ senders, category }),
  });
}

export async function fetchGroupedPeople(params?: {
  q?: string;
  recipient?: string;
  unread?: boolean;
  drafts?: boolean;
  sequenced?: boolean;
  /** Mail folder; omitted means "all" (ignores star/archive/snooze). */
  folder?: MailFolder;
  /** Only rows with a real (non-inline) attachment. */
  hasAttachment?: boolean;
  /** Sender name or address contains this. */
  from?: string;
  category?: MailCategory;
  starred?: boolean;
  pinned?: boolean;
  /** Unix seconds: only rows with activity at or after. */
  after?: number;
  /** Unix seconds: only rows whose latest activity is before. */
  before?: number;
  /** A message subject contains this. */
  subject?: string;
  /** Also return per-tab unread / new counts (inbox). */
  withTabCounts?: boolean;
  sort?: InboxSort;
  /** Optional explicit direction. Server applies the natural default if omitted. */
  direction?: InboxSortDirection;
  page?: number;
  limit?: number;
}): Promise<PaginatedGroupedPeople> {
  const qs = groupedQueryString(params ?? {});
  return apiFetch(`/api/people/grouped?${qs}`);
}

export interface ConversationDetail {
  conversation: {
    id: string;
    inbox: string;
    participants: Array<{
      id: string;
      email: string;
      name: string | null;
    }>;
  };
  emails: Email[];
}

/** Fetch the full chronological timeline for a group conversation. */
export async function fetchConversationEmails(
  conversationId: string,
): Promise<ConversationDetail> {
  return apiFetch(`/api/conversations/${conversationId}/emails`);
}

export async function fetchPersonEmails(
  personId: string,
  params?: {
    q?: string;
    recipient?: string;
    page?: number;
    limit?: number;
    allAddresses?: boolean;
  },
): Promise<PersonEmailsResponse> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.recipient) qs.set("recipient", params.recipient);
  if (params?.page) qs.set("page", params.page.toString());
  if (params?.limit) qs.set("limit", params.limit.toString());
  if (params?.allAddresses) qs.set("allAddresses", "true");
  return apiFetch(`/api/emails/by-person/${personId}?${qs}`);
}

export async function fetchEmail(id: string): Promise<Email> {
  return apiFetch(`/api/emails/${id}`);
}

// Mirrors the worker's SearchHit/SearchEmailsResult (worker/src/lib/queries/
// search.ts). Kept as a local copy rather than imported through `@worker/*`
// because that module's dependency chain pulls worker-only types into the
// frontend typecheck.
export interface SearchHit {
  id: string;
  type: "received" | "sent";
  personId: string | null;
  personEmail: string | null;
  personName: string | null;
  inbox: string;
  subject: string | null;
  snippet: string | null;
  timestamp: number;
  isRead: number | null;
}
export interface SearchResult {
  hits: SearchHit[];
  hasMore: boolean;
  truncated: boolean;
}
export async function searchEmails(params: {
  q: string;
  inbox?: string;
  personId?: string;
  after?: number;
  before?: number;
  page?: number;
  limit?: number;
}): Promise<SearchResult> {
  const qs = new URLSearchParams({ q: params.q });
  if (params.inbox) qs.set("inbox", params.inbox);
  if (params.personId) qs.set("personId", params.personId);
  if (params.after !== undefined) qs.set("after", String(params.after));
  if (params.before !== undefined) qs.set("before", String(params.before));
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  return apiFetch(`/api/emails/search?${qs}`);
}

// Mirrors the worker's UnifiedMessage + state response from GET /api/messages.
// Kept local rather than imported through `@worker/*` because worker message
// modules pull server-only dependencies into the frontend typecheck.
export interface MailAddress {
  email: string;
  name?: string | null;
}

export interface MailMessageState {
  seen: boolean;
  starredAt: number | null;
  archivedAt: number | null;
  spamAt: number | null;
  trashedAt: number | null;
  mailboxIds: string[];
  conversationKey: string | null;
  snoozedUntil: number | null;
  assignedUserId?: string | null;
}

export interface MailMessage {
  ref: string;
  direction: "inbound" | "outbound";
  inbox: string;
  personId: string | null;
  conversationId: string | null;
  messageId: string | null;
  inReplyTo: string | null;
  from: MailAddress | null;
  to: MailAddress;
  additionalTo?: MailAddress[];
  cc: MailAddress[];
  bcc?: MailAddress[];
  /**
   * The addresses a reply to this received message would use, from its
   * Reply-To header without our own inboxes: the first is To, the others are
   * copied. Empty when the reply simply goes to the sender, and for sent
   * messages.
   */
  replyTo?: MailAddress[];
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  occurredAt: number;
  isRead: boolean | null;
  /** Received mail's score from its inbox's learning filter, when scored. */
  spamProbability?: number | null;
  source: {
    campaignId: string | null;
    sequenceId: string | null;
    sequenceEnrollmentId: string | null;
  };
  delivery: { status: string } | null;
  /** Sent messages: bounces and complaints the provider reported. */
  deliveryProblems?: DeliveryProblem[];
  /** Received messages that were checked: the prompt-injection verdict. */
  injectionVerdict?: "safe" | "flagged" | null;
  attachmentCount?: number;
  state: MailMessageState;
}

export interface MessageListResult {
  messages: MailMessage[];
  nextCursor: string | null;
}

export async function fetchMessages(params?: {
  inbox?: string;
  folder?: "inbox" | "sent" | "archive" | "junk" | "trash" | "snoozed";
  mailboxId?: string;
  starred?: boolean;
  unseen?: boolean;
  includeTrashed?: boolean;
  includeSpam?: boolean;
  personId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
  excludeCampaignSends?: boolean;
  assignedTo?: string;
}): Promise<MessageListResult> {
  const qs = new URLSearchParams();
  if (params?.inbox) qs.set("inbox", params.inbox);
  if (params?.folder) qs.set("folder", params.folder);
  if (params?.mailboxId) qs.set("mailboxId", params.mailboxId);
  if (params?.starred !== undefined) qs.set("starred", String(params.starred));
  if (params?.unseen !== undefined) qs.set("unseen", String(params.unseen));
  if (params?.includeTrashed !== undefined) {
    qs.set("includeTrashed", String(params.includeTrashed));
  }
  if (params?.includeSpam !== undefined) {
    qs.set("includeSpam", String(params.includeSpam));
  }
  if (params?.personId) qs.set("personId", params.personId);
  if (params?.q) qs.set("q", params.q);
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.excludeCampaignSends !== undefined) {
    qs.set("excludeCampaignSends", String(params.excludeCampaignSends));
  }
  if (params?.assignedTo) qs.set("assignedTo", params.assignedTo);
  return apiFetch(`/api/messages?${qs}`);
}

/** The colours a custom folder may have. */
export const MAILBOX_COLORS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "teal",
  "cyan",
  "blue",
  "violet",
  "purple",
  "pink",
] as const;
export type MailboxColor = (typeof MAILBOX_COLORS)[number];

export interface Mailbox {
  id: string;
  inbox: string;
  name: string;
  role: string | null;
  parentId: string | null;
  sortOrder: number;
  color: MailboxColor | null;
  /** What belongs here, for AI filing; null when the AI does not file into it. */
  aiDescription: string | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  ruleCount: number;
}

export async function fetchMailboxes(inbox: string): Promise<Mailbox[]> {
  const qs = new URLSearchParams({ inbox });
  const result = await apiFetch<{ mailboxes: Mailbox[] }>(
    `/api/mailboxes?${qs}`,
  );
  return result.mailboxes;
}

export async function createMailbox(data: {
  inbox: string;
  name: string;
  parentId?: string | null;
  color?: MailboxColor | null;
  aiDescription?: string | null;
}): Promise<Mailbox> {
  return apiFetch("/api/mailboxes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function renameMailbox(
  id: string,
  name: string,
): Promise<Mailbox> {
  return updateMailbox(id, { name });
}

export async function updateMailbox(
  id: string,
  changes: {
    name?: string;
    color?: MailboxColor | null;
    aiDescription?: string | null;
  },
): Promise<Mailbox> {
  return apiFetch(`/api/mailboxes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
}

/** Asks the AI to file messages into their inbox's described folders. */
export async function fileWithAi(
  refs: string[],
): Promise<{ queued: number; skipped: number }> {
  return apiFetch("/api/messages/ai-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refs }),
  });
}

export async function deleteMailbox(id: string): Promise<{ success: boolean }> {
  return apiFetch(`/api/mailboxes/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function setMailboxMembership(data: {
  refs: string[];
  add?: string[];
  remove?: string[];
}): Promise<{ success: boolean }> {
  return apiFetch("/api/messages/mailbox-membership", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function snoozeMessages(
  refs: string[],
  until: number | null,
): Promise<{ conversations: number }> {
  return apiFetch("/api/messages/snooze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refs, until }),
  });
}

export interface InboxAssignee {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export async function fetchInboxAssignees(
  inbox: string,
): Promise<InboxAssignee[]> {
  const qs = new URLSearchParams({ inbox });
  return apiFetch(`/api/messages/assignees?${qs}`);
}

export async function assignMessages(
  refs: string[],
  userId: string | null,
): Promise<{ conversations: number }> {
  return apiFetch("/api/messages/assign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refs, userId }),
  });
}

export async function setMessageState(data: {
  refs: string[];
  seen?: boolean;
  starred?: boolean;
  archived?: boolean;
  spam?: boolean;
  trashed?: boolean;
  snoozeUntil?: number | null;
}): Promise<{ success: boolean }> {
  if (data.seen !== undefined || data.starred !== undefined) {
    await apiFetch("/api/messages/user-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        refs: data.refs,
        seen: data.seen,
        starred: data.starred,
      }),
    });
  }
  if (
    data.archived !== undefined ||
    data.spam !== undefined ||
    data.trashed !== undefined
  ) {
    await apiFetch("/api/messages/mailbox-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        refs: data.refs,
        archived: data.archived,
        spam: data.spam,
        trashed: data.trashed,
      }),
    });
  }
  if (data.snoozeUntil !== undefined) {
    await snoozeMessages(data.refs, data.snoozeUntil);
  }
  return { success: true };
}

export async function markEmailRead(
  id: string,
  isRead: boolean,
): Promise<void> {
  await apiFetch(`/api/emails/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isRead }),
  });
}

export async function deleteEmail(
  id: string,
): Promise<{ success: boolean; attachmentsDeleted: number }> {
  return apiFetch(`/api/emails/${id}`, { method: "DELETE" });
}

export interface ReassignPersonResult {
  success: boolean;
  type: "received" | "sent";
  email: {
    id: string;
    personId: string | null;
    toAddress: string | null;
    fromAddress: string | null;
  };
  person: {
    id: string;
    email: string;
    name: string | null;
    created: boolean;
  } | null;
}

/**
 * Re-target a message to a different/new person. For received messages, `email`
 * re-attributes the sender's person. For sent messages, `email` also rewrites
 * the recipient (`toAddress`) so replies route there, and `fromAddress` can
 * switch the sending identity.
 */
export async function reassignEmailPerson(
  emailId: string,
  body: { email?: string; name?: string | null; fromAddress?: string },
): Promise<ReassignPersonResult> {
  return apiFetch(`/api/emails/${emailId}/person`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function deletePerson(id: string): Promise<{ success: boolean }> {
  return apiFetch(`/api/people/${id}`, { method: "DELETE" });
}

/** Mark all unread emails for the given people as read.
 *  Optional `recipient` narrows the scope to a single inbox. */
export async function markPeopleRead(
  personIds: string[],
  recipient?: string,
): Promise<{ success: boolean; affected: number }> {
  return apiFetch(`/api/people/mark-read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personIds, recipient }),
  });
}

/** Mark all unread emails in the given group conversations as read. */
export async function markConversationsRead(
  conversationIds: string[],
): Promise<{ success: boolean; affected: number }> {
  return apiFetch(`/api/conversations/mark-read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationIds }),
  });
}

export interface AttachedFile {
  /** Raw browser File object; included in multipart body. */
  file: File;
}

export async function sendEmail(data: {
  to: string;
  fromAddress: string;
  cc?: CcEntry[];
  subject: string;
  bodyHtml: string;
  bodyText?: string;
  files?: AttachedFile[];
  /** The same on every attempt of one message (see `sendKeyFor`). */
  idempotencyKey?: string;
}): Promise<{ id: string; attachmentIds: string[]; status: string }> {
  const { files = [], idempotencyKey, ...payload } = data;
  const fd = new FormData();
  // Manually composed emails are 1:1 transactional messages: no unsubscribe
  // footer or List-Unsubscribe headers, and they bypass the suppression list
  // (mirrors replies, which are always transactional).
  fd.append("payload", JSON.stringify({ ...payload, transactional: true }));
  for (const af of files) fd.append("files", af.file, af.file.name);
  return apiFetch("/api/send", {
    method: "POST",
    headers: idempotencyHeaders(idempotencyKey),
    body: fd, // do not set Content-Type; the browser sets the multipart boundary
  });
}

export type ReplyRecipient = "reply_to" | "sender";

export async function replyToEmail(
  emailId: string,
  data: {
    bodyHtml?: string;
    bodyText?: string;
    fromAddress: string;
    cc?: CcEntry[];
    templateSlug?: string;
    variables?: Record<string, string>;
    files?: AttachedFile[];
    /**
     * "sender" answers the message's From even when it has a Reply-To. The
     * default follows the Reply-To.
     */
    recipient?: ReplyRecipient;
    /** The same on every attempt of one reply (see `sendKeyFor`). */
    idempotencyKey?: string;
  },
): Promise<{
  id: string;
  attachmentIds: string[];
  status: string;
  /** The address the reply was sent to. */
  to: string;
  /** Every address it was copied to. */
  cc: string[];
  repliedTo: ReplyRecipient;
}> {
  const { files = [], idempotencyKey, ...payload } = data;
  const fd = new FormData();
  fd.append("payload", JSON.stringify(payload));
  for (const af of files) fd.append("files", af.file, af.file.name);
  return apiFetch(`/api/send/reply/${emailId}`, {
    method: "POST",
    headers: idempotencyHeaders(idempotencyKey),
    body: fd,
  });
}

export async function fetchStats(recipient?: string): Promise<Stats> {
  const qs = recipient ? `?recipient=${recipient}` : "";
  return apiFetch(`/api/stats${qs}`);
}

export interface EmailTemplate {
  id: string;
  slug: string;
  name: string;
  subject: string;
  /**
   * The rendering source for every send path. For a block template this is
   * compiled by the server from `bodyJson` — the client never writes it.
   */
  bodyHtml: string;
  format: "html" | "block";
  bodyJson: BlockDocument | null;
  createdAt: number;
  updatedAt: number;
}

export async function fetchTemplates(): Promise<EmailTemplate[]> {
  return apiFetch("/api/email-templates");
}

export async function fetchTemplate(slug: string): Promise<EmailTemplate> {
  return apiFetch(`/api/email-templates/${slug}`);
}

export async function createTemplate(data: {
  slug: string;
  name: string;
  subject: string;
  format?: "html" | "block";
  bodyHtml?: string;
  bodyJson?: BlockDocument;
}): Promise<EmailTemplate> {
  return apiFetch("/api/email-templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateTemplate(
  slug: string,
  data: {
    name?: string;
    subject?: string;
    format?: "html" | "block";
    bodyHtml?: string;
    bodyJson?: BlockDocument;
  },
): Promise<EmailTemplate> {
  return apiFetch(`/api/email-templates/${slug}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteTemplate(
  slug: string,
): Promise<{ success: boolean }> {
  return apiFetch(`/api/email-templates/${slug}`, {
    method: "DELETE",
  });
}

// --- Compose Drafts (autosave) ---

/** An autosaved compose draft, keyed per user by `contextKey`. */
export interface Draft {
  id: string;
  contextKey: string;
  fromAddress: string | null;
  toAddress: string | null;
  cc: CcEntry[] | null;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  replyToEmailId: string | null;
  updatedAt: number;
}

export interface DraftListItem {
  id: string;
  contextKey: string;
  fromAddress: string | null;
  toAddress: string | null;
  subject: string | null;
  replyToEmailId: string | null;
  updatedAt: number;
}

export interface DraftInput {
  contextKey: string;
  fromAddress?: string;
  to?: string;
  cc?: CcEntry[];
  subject?: string;
  bodyHtml?: string;
  bodyText?: string;
  replyToEmailId?: string | null;
}

export async function fetchDraftList(params?: {
  inbox?: string;
  limit?: number;
  offset?: number;
  /** Also list drafts made in a mail client (read-only), on the first page. */
  includeMailClient?: boolean;
}): Promise<{ drafts: DraftListItem[] }> {
  const qs = new URLSearchParams();
  if (params?.inbox) qs.set("inbox", params.inbox);
  if (params?.includeMailClient) qs.set("includeMailClient", "1");
  if (params?.limit !== undefined) qs.set("limit", String(params.limit));
  if (params?.offset !== undefined) qs.set("offset", String(params.offset));
  const query = qs.toString();
  return apiFetch(`/api/drafts/list${query ? `?${query}` : ""}`);
}

export async function fetchDraft(contextKey: string): Promise<Draft | null> {
  const res = await apiFetch<{ draft: Draft | null }>(
    `/api/drafts?contextKey=${encodeURIComponent(contextKey)}`,
  );
  return res.draft;
}

export async function saveDraft(data: DraftInput): Promise<Draft> {
  const res = await apiFetch<{ draft: Draft }>("/api/drafts", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.draft;
}

export async function deleteDraft(contextKey: string): Promise<void> {
  await apiFetch(`/api/drafts?contextKey=${encodeURIComponent(contextKey)}`, {
    method: "DELETE",
  });
}

/** A draft written in a mail client, as the web shows it (read-only). */
export interface JmapDraftPreview {
  contextKey: string;
  from: { email: string; name: string | null } | null;
  to: { email: string; name: string | null }[];
  cc: { email: string; name: string | null }[];
  bcc: { email: string; name: string | null }[];
  subject: string;
  html: string | null;
  text: string | null;
  attachments: { name: string | null; type: string; size: number }[];
  updatedAt: number;
}

export async function fetchJmapDraftPreview(
  contextKey: string,
): Promise<JmapDraftPreview> {
  const res = await apiFetch<{ draft: JmapDraftPreview }>(
    `/api/drafts/jmap-preview?contextKey=${encodeURIComponent(contextKey)}`,
  );
  return res.draft;
}

export type PublishDraftStatus =
  | "published"
  | "unchanged"
  | "skipped"
  | "gone"
  | "notFound";

/**
 * Shared drafts: publish a compose surface's draft so JMAP clients see it.
 * `gone` means it was sent or deleted from a JMAP client.
 */
export async function publishDraft(
  contextKey: string,
): Promise<{ status: PublishDraftStatus; reason?: string }> {
  return apiFetch("/api/drafts/publish", {
    method: "POST",
    body: JSON.stringify({ contextKey }),
  });
}

// --- User Management Types ---

export interface Invite {
  id: string;
  token: string;
  role: string;
  email: string | null;
  expiresAt: number;
  usedBy: string | null;
  usedAt: number | null;
  createdBy: string;
  createdAt: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string | null;
  createdAt: number;
  hasPasskey: boolean;
}

export interface InviteInfo {
  valid: boolean;
  role?: string;
  email?: string | null;
}

// --- Admin API ---

export async function createInvite(data: {
  role: "admin" | "member";
  email?: string;
  expiresInDays?: number;
}): Promise<Invite> {
  return apiFetch<Invite>("/api/admin/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function fetchInvites(): Promise<Invite[]> {
  return apiFetch<Invite[]>("/api/admin/invites");
}

export async function fetchUsers(): Promise<User[]> {
  return apiFetch<User[]>("/api/admin/users");
}

export async function updateUserRole(
  id: string,
  role: "admin" | "member",
): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(`/api/admin/users/${id}/role`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });
}

export async function deleteUser(id: string): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(`/api/admin/users/${id}`, {
    method: "DELETE",
  });
}

export async function revokeInvite(id: string): Promise<{ success: true }> {
  return apiFetch<{ success: true }>(`/api/admin/invites/${id}`, {
    method: "DELETE",
  });
}

// --- Public Invite API ---

export async function validateInvite(token: string): Promise<InviteInfo> {
  return apiFetch<InviteInfo>(`/api/invites/${token}`);
}

export async function acceptInvite(data: {
  token: string;
  name: string;
  email: string;
  password: string;
}): Promise<{ success: boolean; userId: string }> {
  return apiFetch<{ success: boolean; userId: string }>("/api/invites/accept", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

// --- User API ---

export async function fetchPasskeyStatus(): Promise<{ hasPasskey: boolean }> {
  return apiFetch<{ hasPasskey: boolean }>("/api/user/passkeys");
}

// --- API Keys ---

export interface ApiKeyInfo {
  prefix: string;
  createdAt: number;
}

export async function fetchApiKeyInfo(): Promise<{ key: ApiKeyInfo | null }> {
  return apiFetch<{ key: ApiKeyInfo | null }>("/api/api-keys");
}

export async function generateApiKey(): Promise<{
  key: string;
  prefix: string;
  createdAt: number;
}> {
  return apiFetch("/api/api-keys", { method: "POST" });
}

export async function revokeApiKey(): Promise<{ success: boolean }> {
  return apiFetch("/api/api-keys", { method: "DELETE" });
}

// --- Webhook (admin, global instance config) ---

export type WebhookEvent =
  | "message.received"
  | "message.sent"
  | "message.bounced"
  | "message.complained"
  | "message.failed";

export const WEBHOOK_EVENTS: WebhookEvent[] = [
  "message.received",
  "message.sent",
  "message.bounced",
  "message.complained",
  "message.failed",
];

export interface WebhookConfigInfo {
  url: string;
  hasSecret: boolean;
  events: WebhookEvent[];
  disabledAt: number | null;
  disabledReason: string | null;
}

export async function fetchWebhookConfig(): Promise<WebhookConfigInfo> {
  return apiFetch<WebhookConfigInfo>("/api/webhook");
}

export async function saveWebhookConfig(body: {
  url: string;
  secret?: string | null;
  events?: WebhookEvent[];
}): Promise<WebhookConfigInfo> {
  return apiFetch("/api/webhook", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function testWebhook(event?: WebhookEvent): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
}> {
  if (event) {
    return apiFetch("/api/webhook/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
    });
  }
  return apiFetch("/api/webhook/test", { method: "POST" });
}

export async function enableWebhook(): Promise<WebhookConfigInfo> {
  return apiFetch<WebhookConfigInfo>("/api/webhook/enable", {
    method: "POST",
  });
}

export interface WebhookDeliveryInfo {
  id: string;
  event: string;
  messageId: string;
  status: "pending" | "delivered" | "failed" | "cancelled";
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export async function fetchWebhookDeliveries(
  limit = 20,
): Promise<{ deliveries: WebhookDeliveryInfo[] }> {
  return apiFetch<{ deliveries: WebhookDeliveryInfo[] }>(
    `/api/webhook/deliveries?limit=${limit}`,
  );
}

// --- Sequences ---

export interface SequenceStep {
  order: number;
  templateSlug: string;
  delayHours: number;
}

export interface Sequence {
  id: string;
  name: string;
  steps: SequenceStep[];
  createdAt: number;
  updatedAt: number;
}

export interface SequenceEmail {
  id: string;
  enrollmentId: string;
  stepOrder: number;
  templateSlug: string;
  scheduledAt: number;
  status: string;
  sentAt: number | null;
  sentEmailId: string | null;
}

export interface SequenceEnrollment {
  id: string;
  sequenceId: string;
  personId: string;
  status: string;
  variables: Record<string, string>;
  enrolledAt: number;
  cancelledAt: number | null;
}

export interface EnrollmentWithDetails extends SequenceEnrollment {
  personEmail: string;
  personName: string | null;
  totalSteps: number;
  sentSteps: number;
}

export interface PersonEnrollmentInfo {
  enrollment: SequenceEnrollment | null;
  scheduledEmails: SequenceEmail[];
  sequenceName: string | null;
}

export async function fetchSequences(): Promise<Sequence[]> {
  return apiFetch("/api/sequences");
}

export async function fetchSequence(id: string): Promise<Sequence> {
  return apiFetch(`/api/sequences/${id}`);
}

export async function createSequence(data: {
  name: string;
  steps: SequenceStep[];
}): Promise<Sequence> {
  return apiFetch("/api/sequences", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateSequence(
  id: string,
  data: { name?: string; steps?: SequenceStep[] },
): Promise<Sequence> {
  return apiFetch(`/api/sequences/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteSequence(
  id: string,
): Promise<{ success: boolean }> {
  return apiFetch(`/api/sequences/${id}`, { method: "DELETE" });
}

export async function enrollPerson(
  sequenceId: string,
  data: {
    personId: string;
    fromAddress: string;
    variables?: Record<string, string>;
    skipSteps?: number[];
    delayOverrides?: Record<string, number>;
  },
): Promise<{
  enrollment: SequenceEnrollment;
  scheduledEmails: SequenceEmail[];
}> {
  return apiFetch(`/api/sequences/${sequenceId}/enroll`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function fetchPersonEnrollment(
  personId: string,
): Promise<PersonEnrollmentInfo> {
  return apiFetch(`/api/sequences/people/${personId}/enrollment`);
}

export async function cancelEnrollment(
  enrollmentId: string,
): Promise<{ success: boolean }> {
  return apiFetch(`/api/sequences/enrollments/${enrollmentId}`, {
    method: "DELETE",
  });
}

export async function fetchSequenceEnrollments(
  sequenceId: string,
): Promise<EnrollmentWithDetails[]> {
  return apiFetch(`/api/sequences/${sequenceId}/enrollments`);
}

// --- Admin Inboxes ---

/**
 * How an inbox groups mail into conversations: by customer (`relationship`,
 * the default) or by In-Reply-To/References threads (`headers`).
 */
export type ThreadingMode = "relationship" | "headers";

/** The inbox's last regrouping after a conversation-mode change. */
export interface ThreadBackfillStatus {
  id: string;
  mode: ThreadingMode;
  status: "running" | "completed" | "failed";
  processed: number;
  total: number;
}

export interface AdminInbox {
  email: string;
  displayName: string | null;
  displayMode: InboxDisplayMode;
  threadingMode: ThreadingMode;
  threadBackfill: ThreadBackfillStatus | null;
  signatureHtml: string | null;
  /** Destination address for per-inbox forwarding; null = forwarding off. */
  forwardTo: string | null;
  /** SpamAssassin-style X-Spam-Score cutoff; null = automatic filing off. */
  spamThreshold: number | null;
  /** Optional per-inbox instructions appended to the native agent prompt. */
  agentInstructions: string | null;
  /** Whether eligible inbound messages get AI-generated suggested replies. */
  agentAutodraft: boolean;
  assignedUserIds: string[];
  /** Where this inbox's mail comes from. */
  source: "cloudflare" | "gmail" | "outlook";
  /** Connected mailbox id when source is "gmail"; null otherwise. */
  gmailAccountId: string | null;
  /** Connected mailbox id when source is "outlook"; null otherwise. */
  outlookAccountId: string | null;
  /** The inbox's learning spam filter. */
  spamFilter: SpamFilterStatus;
  /** `test`: a test inbox (docs/inboxes.md, "Test inboxes"). */
  purpose: InboxPurpose;
  /** Days a test inbox keeps its mail; null = 3. */
  testRetentionDays: number | null;
  /**
   * Mail to `local+detail@` lands in this inbox (docs/inboxes.md, "Plus
   * addresses"). Cloudflare-routed inboxes only.
   */
  plusAddresses: boolean;
}

export type InboxPurpose = "mail" | "test";

export interface SpamFilterStatus {
  enabled: boolean;
  spamMessages: number;
  hamMessages: number;
  /** Trained on 20 of each: it scores new mail. */
  ready: boolean;
}

export async function setSpamFilter(
  email: string,
  enabled: boolean,
): Promise<SpamFilterStatus> {
  return apiFetch(
    `/api/admin/inboxes/${encodeURIComponent(email)}/spam-filter`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
  );
}

export async function resetSpamFilter(
  email: string,
): Promise<SpamFilterStatus> {
  return apiFetch(
    `/api/admin/inboxes/${encodeURIComponent(email)}/spam-filter/reset`,
    { method: "POST" },
  );
}

export async function fetchAdminInboxes(): Promise<AdminInbox[]> {
  return apiFetch("/api/admin/inboxes");
}

/**
 * POST /inboxes answers without `source`/`gmailAccountId` — a freshly created
 * inbox is always a Cloudflare one. The caller fills the defaults in rather
 * than pretending the server sent them.
 */
export async function createInbox(data: {
  email: string;
  displayName?: string | null;
  displayMode?: InboxDisplayMode;
}): Promise<
  Omit<AdminInbox, "source" | "gmailAccountId" | "outlookAccountId">
> {
  return apiFetch("/api/admin/inboxes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function updateInboxSettings(
  email: string,
  patch: {
    displayName?: string | null;
    displayMode?: InboxDisplayMode;
    signatureHtml?: string | null;
    forwardTo?: string | null;
    spamThreshold?: number | null;
    agentInstructions?: string;
    agentAutodraft?: boolean;
    threadingMode?: ThreadingMode;
    source?: "cloudflare" | "gmail" | "outlook";
    /** Pass null to clear the mapping; omit to leave it unchanged. */
    gmailAccountId?: string | null;
    /** Same, for an Outlook mailbox. */
    outlookAccountId?: string | null;
    purpose?: InboxPurpose;
    testRetentionDays?: number | null;
    plusAddresses?: boolean;
  },
): Promise<{
  email: string;
  displayName: string | null;
  displayMode: InboxDisplayMode;
  threadingMode: ThreadingMode;
  threadBackfill: ThreadBackfillStatus | null;
  signatureHtml: string | null;
  forwardTo: string | null;
  spamThreshold: number | null;
  agentInstructions: string | null;
  agentAutodraft: boolean;
  source: "cloudflare" | "gmail" | "outlook";
  gmailAccountId: string | null;
  outlookAccountId: string | null;
  purpose: InboxPurpose;
  testRetentionDays: number | null;
  plusAddresses: boolean;
}> {
  // The failure body is the whole point here: a rejected Gmail mapping answers
  // with the one sentence that tells the operator how to fix it ("add it under
  // Gmail's Send mail as…"). `apiFetch` throws it verbatim.
  return apiFetch(`/api/admin/inboxes/${encodeURIComponent(email)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function deleteInbox(
  email: string,
): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(
    `/api/admin/inboxes/${encodeURIComponent(email)}`,
    { method: "DELETE" },
  );
}

export async function updateInboxAssignments(
  email: string,
  userIds: string[],
): Promise<{ email: string; assignedUserIds: string[] }> {
  return apiFetch(
    `/api/admin/inboxes/${encodeURIComponent(email)}/assignments`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userIds }),
    },
  );
}

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string | null;
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  return apiFetch("/api/admin/users");
}

// --- Audit log ---

export interface AuditEvent {
  id: string;
  /** Unix seconds. */
  at: number;
  /** user, api_key, mcp, jmap, agent, rule or system. */
  actorType: string;
  actorUserId: string | null;
  actorLabel: string;
  /** web, api, mcp, jmap, agent, rule, inbound, cron, queue or import. */
  channel: string;
  /** A dotted name such as `mail.archived`. */
  action: string;
  targetType: string | null;
  targetId: string | null;
  inbox: string | null;
  summary: string;
  details: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
}

export interface AuditFilters {
  action?: string;
  /** Every action that starts with this, e.g. `mail.`. */
  actionPrefix?: string;
  actorUserId?: string;
  inbox?: string;
  /** Unix seconds, inclusive. */
  from?: number;
  to?: number;
  q?: string;
}

function auditQuery(filters: AuditFilters): URLSearchParams {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") qs.set(key, String(value));
  }
  return qs;
}

export async function fetchAuditEvents(
  filters: AuditFilters = {},
  cursor?: string | null,
): Promise<{ events: AuditEvent[]; nextCursor: string | null }> {
  const qs = auditQuery(filters);
  if (cursor) qs.set("cursor", cursor);
  const query = qs.toString();
  return apiFetch(`/api/admin/audit${query ? `?${query}` : ""}`);
}

export async function fetchAuditActions(): Promise<{ actions: string[] }> {
  return apiFetch("/api/admin/audit/actions");
}

/** Where the browser downloads the filtered log as CSV (at most 10,000 rows). */
export function auditExportUrl(filters: AuditFilters = {}): string {
  const query = auditQuery(filters).toString();
  return `/api/admin/audit/export.csv${query ? `?${query}` : ""}`;
}

// --- Automations ---

export type RuleCondition =
  | {
      field: "from_address";
      operator: "equals" | "contains" | "ends_with";
      value: string;
    }
  | { field: "from_domain"; operator: "equals"; value: string }
  | {
      field: "subject";
      operator: "contains" | "equals" | "starts_with";
      value: string;
    }
  | { field: "body"; operator: "contains"; value: string }
  | { field: "has_attachments"; operator: "is"; value: boolean }
  | { field: "spam_score"; operator: "gte" | "lte"; value: number }
  | { field: "spam_probability"; operator: "gte" | "lte"; value: number }
  | {
      field: "header";
      name: string;
      operator: "equals" | "contains";
      value: string;
    };

export type RuleAction =
  | { type: "archive" }
  | { type: "mark_spam" }
  | { type: "move_to_folder"; mailboxId: string }
  | { type: "snooze"; hours: number }
  | { type: "assign"; userId: string }
  | { type: "auto_reply"; subject?: string; bodyText: string }
  | { type: "reject"; reason?: string }
  | { type: "ai_file"; archiveWhenFiled?: boolean };

export type RuleWarning = {
  actionIndex: number;
  code: "missing_folder" | "assignee_unavailable" | "no_ai_folders";
};

export interface AutomationRule {
  id: string;
  name: string;
  inbox: string | null;
  trigger: "message.received";
  conditions: RuleCondition[];
  actions: RuleAction[];
  warnings: RuleWarning[];
  position: number;
  stopProcessing: boolean;
  enabled: boolean;
  matchCount: number;
  lastMatchedAt: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationRuleInput {
  name: string;
  inbox: string | null;
  trigger?: "message.received";
  conditions: RuleCondition[];
  actions: RuleAction[];
  position: number;
  stopProcessing: boolean;
  enabled: boolean;
}

export interface RuleTestResult {
  matched: boolean;
  /** Matched with a reject action: the message would be refused. */
  wouldReject: boolean;
  conditionResults: Array<{
    condition: RuleCondition;
    matched: boolean;
  }>;
}

export async function fetchRules(): Promise<AutomationRule[]> {
  return apiFetch("/api/admin/rules");
}

export async function createRule(
  rule: AutomationRuleInput,
): Promise<AutomationRule> {
  return apiFetch("/api/admin/rules", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(rule),
  });
}

export async function updateRule(
  id: string,
  patch: Partial<AutomationRuleInput>,
): Promise<AutomationRule> {
  return apiFetch(`/api/admin/rules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function deleteRule(id: string): Promise<{ success: true }> {
  return apiFetch(`/api/admin/rules/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function reorderRules(ids: string[]): Promise<{ success: true }> {
  return apiFetch("/api/admin/rules/reorder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export async function testRule(
  conditions: RuleCondition[],
  emailId: string,
  actions?: RuleAction[],
): Promise<RuleTestResult> {
  return apiFetch("/api/admin/rules/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rule: { conditions, actions }, emailId }),
  });
}

// --- Admin Gmail ---

/** A Google mailbox connected via OAuth, as the admin API reports it. */
export interface GmailAccount {
  id: string;
  emailAddress: string;
  /** Unix **seconds** of the last successful sync; null = never synced yet. */
  lastSyncedAt: number | null;
  /** Last sync failure. Non-null means this mailbox has stopped syncing. */
  lastError: string | null;
  /**
   * Unix **seconds** of the last sync-cursor re-seed — an expired history
   * cursor, or a reconnect. Mail that arrived during that window was never
   * synced and cannot be recovered. The worker stores and returns these
   * columns in seconds, not milliseconds; render them accordingly.
   */
  lastGapAt: number | null;
  /**
   * The one-off import of the last year: "pending" until it starts,
   * "running" while it pages through, "done" at the end. `count` is messages
   * handled so far; `completedAt` is unix **seconds**. Imports run one
   * mailbox at a time, so a "pending" one may be waiting for another.
   */
  backfill: {
    status: "pending" | "running" | "done";
    count: number;
    completedAt: number | null;
    /**
     * 0 to 1: how far back through its window the import has walked, by date
     * (it goes newest first; Gmail gives no reliable total). 1 when done.
     */
    progress: number;
    /** Unix **seconds**: Gmail date of the oldest message reached so far. */
    reachedAt: number | null;
  };
  /** Unix **seconds** of the connection, like the two fields above. */
  createdAt: number;
  /**
   * The admin who last connected or reconnected this mailbox. Null on a row
   * connected before the server recorded it; `name` and `email` are null when
   * that user has since been deleted — the id is kept either way, because it
   * is what the row actually stores.
   */
  connectedBy: {
    id: string;
    name: string | null;
    email: string | null;
  } | null;
}

export async function fetchGmailAccounts(): Promise<GmailAccount[]> {
  // The endpoint wraps the list: { accounts: [...] }.
  //
  // No trailing slash. Hono matches paths exactly and does no trailing-slash
  // normalisation, so `/api/admin/gmail/` matches nothing and falls through
  // to the SPA catch-all — which in production answers `index.html` with a
  // 200, so `res.json()` throws a parse error rather than a clean 404. The
  // shipped contract test sends this literal string through the real worker.
  const res = await apiFetch<{ accounts: GmailAccount[] }>("/api/admin/gmail");
  return res.accounts;
}

export async function disconnectGmailAccount(
  id: string,
): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(
    `/api/admin/gmail/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

/**
 * Ask the worker for the Google consent URL to send the operator to.
 *
 * This endpoint answers `{ authUrl }` with a 200; it does **not** redirect.
 * Linking an anchor straight at it lands the operator on a page of raw JSON,
 * so the caller must fetch the URL and navigate to `authUrl` itself.
 *
 * `email` names the mailbox being *re*connected. It becomes Google's
 * `login_hint` and is sealed into the OAuth state, so the callback refuses a
 * grant for any other mailbox rather than re-seeding that one's sync cursor.
 * Omit it for a first connection, where any account is a valid answer.
 *
 * On an instance with no OAuth secrets it answers 503 with
 * `{ error: "Gmail integration is not configured" }`, which `apiFetch`
 * rethrows verbatim — show it rather than navigating.
 */
export async function startGmailConnect(
  email?: string,
): Promise<{ authUrl: string }> {
  const qs = email ? `?email=${encodeURIComponent(email)}` : "";
  return apiFetch<{ authUrl: string }>(`/api/admin/gmail/connect${qs}`);
}

// --- Outlook (Microsoft Graph) ---

/** A connected Outlook mailbox. The same shape as `GmailAccount`. */
export type OutlookAccount = GmailAccount;

export async function fetchOutlookAccounts(): Promise<OutlookAccount[]> {
  // No trailing slash, for the reason given on `fetchGmailAccounts`.
  const res = await apiFetch<{ accounts: OutlookAccount[] }>(
    "/api/admin/outlook",
  );
  return res.accounts;
}

export async function disconnectOutlookAccount(
  id: string,
): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(
    `/api/admin/outlook/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

/** The Microsoft sign-in URL to send the admin to; see `startGmailConnect`. */
export async function startOutlookConnect(
  email?: string,
): Promise<{ authUrl: string }> {
  const qs = email ? `?email=${encodeURIComponent(email)}` : "";
  return apiFetch<{ authUrl: string }>(`/api/admin/outlook/connect${qs}`);
}

// --- Suppressions ---

export interface Suppression {
  id: string;
  email: string;
  reason:
    | "unsubscribe"
    | "manual"
    | "hard_bounce"
    | "soft_bounce"
    | "complaint"
    | "provider";
  source: string | null;
  note: string | null;
  createdAt: number;
}

export interface SuppressionsPage {
  items: Suppression[];
  nextCursor: string | null;
}

export async function fetchSuppressions(
  cursor?: string | null,
): Promise<SuppressionsPage> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch(`/api/suppressions${qs}`);
}

export async function createSuppression(email: string): Promise<Suppression> {
  return apiFetch("/api/suppressions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

export async function deleteSuppression(
  id: string,
): Promise<{ deleted: true }> {
  return apiFetch(`/api/suppressions/${id}`, { method: "DELETE" });
}

// --- Blocklist ---

export type BlockRuleType = "email" | "domain";

export interface BlockRule {
  id: string;
  type: BlockRuleType;
  value: string;
  note: string | null;
  createdBy: string | null;
  createdAt: number;
}

export interface BlocklistPageResult {
  items: BlockRule[];
  nextCursor: string | null;
}

export async function fetchBlocklist(
  cursor?: string,
): Promise<BlocklistPageResult> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch(`/api/blocklist${qs}`);
}

export async function addBlock(input: {
  type: BlockRuleType;
  value: string;
  note?: string;
}): Promise<BlockRule> {
  return apiFetch("/api/blocklist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function removeBlock(id: string): Promise<{ deleted: true }> {
  return apiFetch(`/api/blocklist/${id}`, { method: "DELETE" });
}

export async function purgeBlockedMail(): Promise<{
  emailsDeleted: number;
  peopleDeleted: number;
}> {
  return apiFetch("/api/blocklist/mail", { method: "DELETE" });
}

// ---- Outbox ----

export interface OutboxItem {
  id: string;
  sentEmailId: string;
  fromAddress: string;
  toAddress: string;
  subject: string;
  status: "pending" | "failed";
  attempts: number;
  lastError: string | null;
  nextRetryAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export async function fetchOutbox(
  cursor?: string,
): Promise<{ items: OutboxItem[]; nextCursor: string | null }> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch(`/api/outbox${qs}`);
}

export async function fetchOutboxCount(): Promise<{
  pending: number;
  /** Pending sends held because outbound sending is paused. */
  held: number;
  paused: boolean;
}> {
  return apiFetch("/api/outbox/count");
}

export type SendChannel = "web" | "api" | "mcp" | "jmap";
/** Messages a user may send a UTC day per channel; `null` is unlimited. */
export type DailySendLimits = Record<SendChannel, number | null>;

export interface AdminSettings {
  brandName: string;
  outboundPaused: boolean;
  /** Unix seconds and who, while paused. */
  outboundPause: { since: number; byLabel: string } | null;
  dailySendLimits: DailySendLimits;
  /** Inbound mail to an address that is not an inbox is refused. */
  rejectUnknownRecipients: boolean;
  /** Inbound mail is checked for prompt injection before AI filing and the agent. */
  injectionGuard: boolean;
}

export async function fetchAdminSettings(): Promise<AdminSettings> {
  return apiFetch("/api/admin/settings");
}

export async function updateAdminSettings(changes: {
  outboundPaused?: boolean;
  dailySendLimits?: Partial<DailySendLimits>;
  rejectUnknownRecipients?: boolean;
  injectionGuard?: boolean;
}): Promise<AdminSettings> {
  return apiFetch("/api/admin/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
}

/** Addresses with recent mail that are not inboxes: what rejection would refuse. */
export async function fetchUnknownRecipients(): Promise<{
  addresses: { address: string; count: number; lastReceivedAt: number }[];
}> {
  return apiFetch("/api/admin/settings/unknown-recipients");
}

export interface SendUsage {
  day: string;
  limits: DailySendLimits;
  usage: {
    channel: string;
    userId: string;
    email: string | null;
    count: number;
  }[];
}

export async function fetchSendUsage(): Promise<SendUsage> {
  return apiFetch("/api/admin/send-usage");
}

export async function retryOutboxItem(id: string): Promise<{
  outcome: "sent" | "suppressed" | "retrying" | "failed" | "pending";
}> {
  return apiFetch(`/api/outbox/${id}/retry`, { method: "POST" });
}

export async function cancelOutboxItem(
  id: string,
): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/outbox/${id}`, { method: "DELETE" });
}

/** A delayed send a JMAP client scheduled; only its author sees it. */
export interface ScheduledSend {
  id: string;
  sentEmailId: string;
  fromAddress: string;
  toAddress: string;
  subject: string;
  /** Unix seconds when it goes out. */
  sendAt: number;
}

export async function fetchScheduledSends(): Promise<{
  items: ScheduledSend[];
}> {
  return apiFetch("/api/outbox/scheduled");
}

/**
 * Cancel a delayed send, then move its message back to Drafts. Rejects (409)
 * once the send has started.
 */
/**
 * Cancel a scheduled Sent message's delayed send without moving it back to
 * Drafts (the mail UI trashes it itself). `cannotUnsend` once the send has
 * started; `notYours` when it isn't the caller's scheduled send.
 */
export async function cancelScheduledByMessage(
  sentEmailId: string,
): Promise<"canceled" | "cannotUnsend" | "notYours"> {
  const res = await fetch(
    `/api/outbox/scheduled/by-message/${encodeURIComponent(sentEmailId)}/cancel`,
    { method: "POST", credentials: "include" },
  );
  if (res.ok) return "canceled";
  if (res.status === 409) return "cannotUnsend";
  if (res.status === 404) return "notYours";
  throw new Error(`API error: ${res.status}`);
}

export async function cancelScheduledSend(
  id: string,
): Promise<{ canceled: true; movedToDrafts: boolean; willMove: boolean }> {
  return apiFetch(`/api/outbox/scheduled/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
  });
}

// --- Newsletters: lists, members, campaigns ----------------------------------

export interface SubscriberList {
  id: string;
  name: string;
  description: string | null;
  fromAddress: string;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export type MemberStatus = "subscribed" | "unsubscribed";

export interface ListMember {
  id: string;
  listId: string;
  contactId: string;
  email: string;
  name: string | null;
  status: MemberStatus;
  source: "api" | "import";
  consentSource: "api" | "import";
  consentAt: number | null;
  subscribedAt: number | null;
  unsubscribedAt: number | null;
  /** `hard_bounce` or `complaint` when the provider reported it. */
  unsubscribeReason?: string | null;
  createdAt: number;
}

export interface ImportJob {
  jobId: string;
  status: "running" | "completed" | "failed" | "cancelled";
  totalRows: number | null;
  processedRows: number;
  importedCount: number;
  skippedCount: number;
  errors: Array<{ row: number; reason: string }>;
}

export type CampaignStatus =
  | "draft"
  | "scheduled"
  | "overdue"
  | "preparing"
  | "sending"
  | "sent"
  | "completed_with_failures"
  | "cancelled"
  | "stalled";

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  /** What the campaign was seeded from, if anything. Provenance only. */
  templateSlug: string | null;
  format: "html" | "block";
  bodyJson: BlockDocument | null;
  /** The campaign's own editable body — the thing that actually gets sent. */
  bodyHtml: string;
  fromAddress: string;
  listId: string;
  status: CampaignStatus;
  scheduledAt: number | null;
  sentAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CampaignStats {
  targeted: number;
  delivered: number;
  suppressed: number;
  retryableFailed: number;
  permanentFailed: number;
  unsubscribes: number;
  /** Approximate — see the tracking caveat in docs/newsletters.md. */
  uniqueOpeners: number;
  /** Approximate, and identical to "unique clickers" by schema construction. */
  uniqueClicks: number;
  /** Bounces and spam complaints the provider reported for this campaign. */
  bounces: number;
  complaints: number;
}

export type CampaignDetail = Campaign & { stats: CampaignStats };

export interface CampaignTimeseriesPoint {
  hour: number;
  opens: number;
  clicks: number;
}

export interface CampaignLinkStat {
  url: string;
  clicks: number;
  clickRate: number;
}

export async function fetchLists(params?: {
  includeArchived?: boolean;
}): Promise<{ items: SubscriberList[]; nextCursor: string | null }> {
  const qs = params?.includeArchived ? "?includeArchived=true" : "";
  return apiFetch(`/api/lists${qs}`);
}

export async function fetchList(id: string): Promise<SubscriberList> {
  return apiFetch(`/api/lists/${id}`);
}

export async function createList(body: {
  name: string;
  description?: string | null;
  fromAddress: string;
}): Promise<SubscriberList> {
  return apiFetch("/api/lists", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateList(
  id: string,
  body: Partial<{
    name: string;
    description: string | null;
    fromAddress: string;
  }>,
): Promise<SubscriberList> {
  return apiFetch(`/api/lists/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Archives instead of deleting once the list has campaign history. */
export async function deleteList(id: string): Promise<void> {
  await apiFetch(`/api/lists/${id}`, { method: "DELETE" });
}

export async function fetchListMembers(
  id: string,
  params?: { status?: MemberStatus; cursor?: string; limit?: number },
): Promise<{ items: ListMember[]; nextCursor: string | null }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.limit) qs.set("limit", String(params.limit));
  return apiFetch(`/api/lists/${id}/members?${qs}`);
}

export async function addListMember(
  id: string,
  body: { email: string; name?: string | null },
): Promise<ListMember> {
  return apiFetch(`/api/lists/${id}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Sets `status = 'unsubscribed'`; the consent record is never deleted. */
export async function unsubscribeListMember(
  id: string,
  memberId: string,
): Promise<void> {
  await apiFetch(`/api/lists/${id}/members/${memberId}`, { method: "DELETE" });
}

export function listMembersExportUrl(id: string): string {
  return `/api/lists/${id}/members/export`;
}

export async function startListImport(
  id: string,
  file: File,
): Promise<{ jobId: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/lists/${id}/members/import`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchImportJob(
  id: string,
  jobId: string,
): Promise<ImportJob> {
  return apiFetch(`/api/lists/${id}/members/import/${jobId}`);
}

export async function cancelImportJob(
  id: string,
  jobId: string,
): Promise<void> {
  await apiFetch(`/api/lists/${id}/members/import/${jobId}`, {
    method: "DELETE",
  });
}

export async function fetchCampaigns(): Promise<{
  items: Campaign[];
  nextCursor: string | null;
}> {
  return apiFetch("/api/campaigns");
}

export async function fetchCampaign(id: string): Promise<CampaignDetail> {
  return apiFetch(`/api/campaigns/${id}`);
}

export async function createCampaign(body: {
  name: string;
  subject: string;
  /** Optional: copies that template's content in as a starting point. */
  templateSlug?: string;
  listId: string;
  format?: "html" | "block";
  bodyHtml?: string;
  bodyJson?: BlockDocument;
}): Promise<Campaign> {
  return apiFetch("/api/campaigns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function updateCampaign(
  id: string,
  body: Partial<{
    name: string;
    subject: string;
    listId: string;
    format: "html" | "block";
    bodyHtml: string;
    bodyJson: BlockDocument;
  }>,
): Promise<Campaign> {
  return apiFetch(`/api/campaigns/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function deleteCampaign(id: string): Promise<void> {
  await apiFetch(`/api/campaigns/${id}`, { method: "DELETE" });
}

/**
 * Campaign actions. Each answers 409 when the campaign's current status does
 * not permit it — the state machine is enforced server-side, and the UI only
 * mirrors it.
 */
async function campaignAction<T>(
  id: string,
  action: string,
  body?: unknown,
): Promise<T> {
  return apiFetch(`/api/campaigns/${id}/${action}`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

export const sendCampaign = (id: string) =>
  campaignAction<{ status: string }>(id, "send");
export const scheduleCampaign = (id: string, scheduledAt: number) =>
  campaignAction<{ status: string }>(id, "schedule", { scheduledAt });
export const cancelCampaign = (id: string) =>
  campaignAction<{ status: string }>(id, "cancel");
export const retryCampaign = (id: string) =>
  campaignAction<{ requeued: number }>(id, "retry");
export const testSendCampaign = (id: string) =>
  campaignAction<{ sent: boolean }>(id, "test-send");

export async function fetchCampaignPreview(
  id: string,
): Promise<{ subject: string; html: string }> {
  return apiFetch(`/api/campaigns/${id}/preview`);
}

export async function fetchCampaignTimeseries(
  id: string,
): Promise<{ data: CampaignTimeseriesPoint[] }> {
  return apiFetch(`/api/campaigns/${id}/stats/timeseries`);
}

export async function fetchCampaignLinks(
  id: string,
): Promise<{ data: CampaignLinkStat[] }> {
  return apiFetch(`/api/campaigns/${id}/links`);
}

export interface ContactExport {
  email: string;
  contact: { id: string; name: string | null; createdAt: number } | null;
  memberships: Array<ListMember & { listName: string | null }>;
  events: Array<{
    id: string;
    campaignId: string;
    eventType: "open" | "click";
    occurredAt: number;
  }>;
}

export async function exportContact(email: string): Promise<ContactExport> {
  return apiFetch(`/api/contacts/${encodeURIComponent(email)}/export`);
}

export async function eraseContact(email: string): Promise<{
  contacts: number;
  memberships: number;
  events: number;
  recipients: number;
}> {
  return apiFetch(`/api/contacts/${encodeURIComponent(email)}/erase`, {
    method: "POST",
  });
}

export interface ListMembershipSummary {
  listId: string;
  listName: string;
  status: MemberStatus;
  subscribedAt: number | null;
  unsubscribedAt: number | null;
}

export async function fetchListMemberships(
  email: string,
): Promise<{ items: ListMembershipSummary[] }> {
  return apiFetch(`/api/lists/memberships?email=${encodeURIComponent(email)}`);
}

/** A stored newsletter image, as returned by the upload endpoint. */
export interface NewsletterAsset {
  id: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  size: number;
}

/**
 * Upload an image for use in a block template.
 *
 * The body is the raw bytes, not a multipart form — the server determines the
 * format from the file header and ignores whatever the client declares, so
 * there is nothing for a form envelope to carry.
 */
export async function uploadNewsletterAsset(
  file: File,
): Promise<NewsletterAsset> {
  const res = await fetch("/api/newsletter-assets", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(
      (detail as { error?: string } | null)?.error ??
        `Upload failed (${res.status})`,
    );
  }
  return res.json();
}

/** The `.eml` download of one message, from its `kind:id` ref. */
export function messageEmlUrl(ref: string): string {
  const separator = ref.indexOf(":");
  const kind = ref.slice(0, separator);
  const id = ref.slice(separator + 1);
  return `/api/messages/${kind}/${encodeURIComponent(id)}/raw.eml`;
}

export type MailExportStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export interface MailExport {
  id: string;
  inbox: string;
  status: MailExportStatus;
  processedMessages: number;
  totalMessages: number | null;
  /** Written so far; the file's size once completed. */
  bytes: number;
  from: number | null;
  to: number | null;
  includeTrash: boolean;
  includeCampaignSends: boolean;
  requestedBy: string | null;
  createdAt: number;
  updatedAt: number;
  /** Completed exports: when the file is deleted. */
  expiresAt: number | null;
  error: string | null;
}

export async function fetchExports(): Promise<MailExport[]> {
  const body = await apiFetch<{ exports: MailExport[] }>("/api/exports");
  return body.exports;
}

export async function startExport(input: {
  inbox: string;
  from?: number | null;
  to?: number | null;
  includeTrash?: boolean;
  includeCampaignSends?: boolean;
}): Promise<MailExport> {
  return apiFetch("/api/exports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteExport(id: string): Promise<void> {
  await apiFetch(`/api/exports/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function exportDownloadUrl(id: string): string {
  return `/api/exports/${encodeURIComponent(id)}/download`;
}

export type MailImportStatus =
  | "uploading"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export interface MailImport {
  id: string;
  inbox: string;
  filename: string;
  status: MailImportStatus;
  size: number;
  bytesRead: number;
  processedMessages: number;
  importedMessages: number;
  skippedMessages: number;
  direction: "strict" | "all_received";
  createFoldersFromLabels: boolean;
  partSize: number;
  partsExpected: number;
  partsUploaded: number;
  /** Skipped messages and dropped attachments, by message number (first 50). */
  notes: { row: number; reason: string }[];
  createdAt: number;
  updatedAt: number;
}

export async function fetchImports(): Promise<MailImport[]> {
  const body = await apiFetch<{ imports: MailImport[] }>("/api/admin/imports");
  return body.imports;
}

export async function startImport(input: {
  inbox: string;
  filename: string;
  size: number;
  direction: "strict" | "all_received";
  createFoldersFromLabels: boolean;
}): Promise<MailImport> {
  return apiFetch("/api/admin/imports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function uploadImportPart(
  id: string,
  partNumber: number,
  bytes: Blob,
): Promise<void> {
  await apiFetch(
    `/api/admin/imports/${encodeURIComponent(id)}/parts/${partNumber}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    },
  );
}

export async function completeImport(id: string): Promise<MailImport> {
  return apiFetch(`/api/admin/imports/${encodeURIComponent(id)}/complete`, {
    method: "POST",
  });
}

export async function deleteImport(id: string): Promise<void> {
  await apiFetch(`/api/admin/imports/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export interface BackupRun {
  id: string;
  status: "running" | "completed" | "failed";
  startedAt: number;
  finishedAt: number | null;
  prefix: string;
  bytes: number;
  tablesDone: number;
  tablesTotal: number;
  rows: number;
  encrypted: boolean;
  error: string | null;
  manual: boolean;
  prunedAt: number | null;
}

export interface BackupSettings {
  enabled: boolean;
  hourUtc: number;
  keepDays: number;
  lastStarted: number | null;
  nextDue: number | null;
}

export interface BackupsOverview {
  settings: BackupSettings;
  /** `BACKUPS`: a dedicated bucket; `R2`: the attachments bucket, under backups/. */
  destination: "BACKUPS" | "R2";
  encryption: "configured" | "not_configured" | "invalid";
  runs: BackupRun[];
}

export interface BackupManifestTable {
  name: string;
  file: string;
  rows: number;
  bytes: number;
}

export interface BackupManifest {
  lastMigration: string | null;
  encryption: string | null;
  tables: BackupManifestTable[];
}

export async function fetchBackups(): Promise<BackupsOverview> {
  return apiFetch("/api/admin/backups");
}

export async function updateBackupSettings(
  changes: Partial<Pick<BackupSettings, "enabled" | "hourUtc" | "keepDays">>,
): Promise<BackupSettings> {
  return apiFetch("/api/admin/backups/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
}

export async function startBackupNow(): Promise<BackupRun> {
  return apiFetch("/api/admin/backups/run", { method: "POST" });
}

export async function fetchBackupManifest(id: string): Promise<BackupManifest> {
  return apiFetch(`/api/admin/backups/${encodeURIComponent(id)}/manifest`);
}

/** A mailbox provider's OAuth app settings, as the admin UI sees them. */
export interface ProviderSettings {
  provider: "google" | "microsoft";
  /** Usable now: settings present and TOKEN_ENCRYPTION_KEY set. */
  configured: boolean;
  /** "env" while Google's settings still come from wrangler vars. */
  source: "database" | "env" | null;
  clientId: string | null;
  /** The secret itself is never sent back — only whether one is stored. */
  hasClientSecret: boolean;
  /** Microsoft only; null means any work, school or personal account. */
  tenant: string | null;
  /** The exact redirect URI to register with the provider. */
  redirectUri: string;
  /** Mailboxes whose grants belong to the current OAuth app. */
  connectedMailboxes: number;
  /** Unix **seconds**. */
  updatedAt: number | null;
}

export async function fetchIntegrations(): Promise<{
  encryptionKeyConfigured: boolean;
  providers: ProviderSettings[];
}> {
  return apiFetch("/api/admin/integrations");
}

/** Omit `clientSecret` to keep the stored one. */
export async function saveIntegration(
  provider: ProviderSettings["provider"],
  body: { clientId: string; clientSecret?: string; tenant?: string | null },
): Promise<ProviderSettings> {
  return apiFetch(`/api/admin/integrations/${provider}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ── Doctor (admin): the build stamp and runtime checks, docs/doctor.md ──

export type DoctorStatus = "pass" | "warn" | "fail" | "info";

export interface DoctorCheck {
  id: string;
  group: string;
  status: DoctorStatus;
  summary: string;
  hint?: string;
}

export interface DoctorReport {
  build: {
    version: string;
    commit: string;
    commitShort: string;
    commitTime: string | null;
    dirty: boolean;
    dirtyFiles: string[];
    dirtyCount: number;
    builtAt: string;
  };
  /** Unix seconds. */
  checkedAt: number;
  checks: DoctorCheck[];
}

export async function fetchDoctorReport(): Promise<DoctorReport> {
  return apiFetch("/api/admin/doctor");
}
