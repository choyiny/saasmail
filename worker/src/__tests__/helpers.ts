import { env, exports } from "cloudflare:workers";
import { createDb } from "../db/client";
import { users } from "../db/auth.schema";
import { sessions } from "../db/auth.schema";
import { people } from "../db/people.schema";
import { emails } from "../db/emails.schema";
import { sentEmails } from "../db/sent-emails.schema";
import { attachments } from "../db/attachments.schema";
import { emailTemplates } from "../db/email-templates.schema";
import { sequences } from "../db/sequences.schema";
import { sequenceEnrollments } from "../db/sequence-enrollments.schema";
import { sequenceEmails } from "../db/sequence-emails.schema";
import { apiKeys } from "../db/api-keys.schema";
import { invitations } from "../db/invitations.schema";
import {
  passkeys,
  oauthClients,
  oauthConsents,
  oauthAccessTokens,
  oauthRefreshTokens,
} from "../db/auth.schema";
import { hashKey } from "../lib/crypto";

export function getDb() {
  return createDb(env);
}

/**
 * Apply all migration SQL files to set up the D1 schema.
 * We execute raw SQL to create tables since the test D1 starts empty.
 */
export async function applyMigrations() {
  const db = env.DB;

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, email_verified INTEGER NOT NULL DEFAULT 0, image TEXT, created_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), role TEXT, banned INTEGER DEFAULT 0, ban_reason TEXT, ban_expires INTEGER)`,
    `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), ip_address TEXT, user_agent TEXT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, impersonated_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS sessions_userId_idx ON sessions(user_id)`,
    `CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, provider_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, access_token TEXT, refresh_token TEXT, id_token TEXT, access_token_expires_at INTEGER, refresh_token_expires_at INTEGER, scope TEXT, password TEXT, created_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)))`,
    `CREATE INDEX IF NOT EXISTS accounts_userId_idx ON accounts(user_id)`,
    `CREATE TABLE IF NOT EXISTS verifications (id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)), updated_at INTEGER NOT NULL DEFAULT (cast(unixepoch() * 1000 as integer)))`,
    `CREATE INDEX IF NOT EXISTS verifications_identifier_idx ON verifications(identifier)`,
    `CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, name TEXT, public_key TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, credential_id TEXT NOT NULL, counter INTEGER NOT NULL, device_type TEXT NOT NULL, backed_up INTEGER NOT NULL, transports TEXT, created_at INTEGER, aaguid TEXT)`,
    `CREATE INDEX IF NOT EXISTS passkeys_userId_idx ON passkeys(user_id)`,
    `CREATE INDEX IF NOT EXISTS passkeys_credentialID_idx ON passkeys(credential_id)`,
    // Not cleared between tests: the MCP verifier caches the JWKS per isolate,
    // and better-auth refetches it for an unknown key at most every 30s, so a
    // fresh signing key per test would fail verification.
    `CREATE TABLE IF NOT EXISTS jwkss (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, private_key TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER, alg TEXT, crv TEXT)`,
    `CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, client_id TEXT NOT NULL UNIQUE, client_secret TEXT, disabled INTEGER DEFAULT 0, skip_consent INTEGER, enable_end_session INTEGER, subject_type TEXT, scopes TEXT, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER, updated_at INTEGER, name TEXT, uri TEXT, icon TEXT, contacts TEXT, tos TEXT, policy TEXT, software_id TEXT, software_version TEXT, software_statement TEXT, redirect_uris TEXT NOT NULL, post_logout_redirect_uris TEXT, token_endpoint_auth_method TEXT, grant_types TEXT, response_types TEXT, public INTEGER, type TEXT, require_pkce INTEGER, reference_id TEXT, metadata TEXT, client_discovery_id TEXT, client_credentials_scopes TEXT DEFAULT '[]', backchannel_logout_uri TEXT, backchannel_logout_session_required INTEGER, application_type TEXT, jwks TEXT, jwks_uri TEXT, dpop_bound_access_tokens INTEGER DEFAULT false)`,
    `CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (id TEXT PRIMARY KEY, token TEXT NOT NULL, client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, reference_id TEXT, expires_at INTEGER, created_at INTEGER, revoked INTEGER, auth_time INTEGER, scopes TEXT NOT NULL, authorization_code_id TEXT, resources TEXT, requested_user_info_claims TEXT, rotated_at INTEGER, rotation_replay_response TEXT, rotation_replay_expires_at INTEGER, confirmation TEXT)`,
    `CREATE TABLE IF NOT EXISTS oauth_access_tokens (id TEXT PRIMARY KEY, token TEXT UNIQUE, client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, reference_id TEXT, refresh_id TEXT REFERENCES oauth_refresh_tokens(id) ON DELETE CASCADE, expires_at INTEGER, created_at INTEGER, scopes TEXT NOT NULL, authorization_code_id TEXT, resources TEXT, requested_user_info_claims TEXT, revoked INTEGER, confirmation TEXT)`,
    `CREATE TABLE IF NOT EXISTS oauth_consents (id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, reference_id TEXT, scopes TEXT NOT NULL, created_at INTEGER, updated_at INTEGER, resources TEXT, requested_user_info_claims TEXT)`,
    // Not cleared between tests either: the auth instance is cached per
    // isolate and seeds these rows once, as it does in production.
    `CREATE TABLE IF NOT EXISTS oauth_resources (id TEXT PRIMARY KEY, identifier TEXT NOT NULL UNIQUE, name TEXT NOT NULL, access_token_ttl INTEGER, refresh_token_ttl INTEGER, signing_algorithm TEXT, signing_key_id TEXT, allowed_scopes TEXT, custom_claims TEXT, dpop_bound_access_tokens_required INTEGER DEFAULT false, disabled INTEGER DEFAULT false, created_at INTEGER, updated_at INTEGER, policy_version INTEGER DEFAULT 1, metadata TEXT)`,
    `CREATE TABLE IF NOT EXISTS oauth_client_resources (id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE, resource_id TEXT NOT NULL REFERENCES oauth_resources(identifier) ON DELETE CASCADE, metadata TEXT, created_at INTEGER)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS oauthClientResources_clientId_resourceId_uidx ON oauth_client_resources(client_id, resource_id)`,
    `CREATE TABLE IF NOT EXISTS oauth_client_assertions (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, last_email_at INTEGER NOT NULL, unread_count INTEGER NOT NULL DEFAULT 0, total_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS people_last_email_at_idx ON people(last_email_at)`,
    `CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, display_name TEXT, created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS customer_people (customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE, person_id TEXT NOT NULL UNIQUE REFERENCES people(id) ON DELETE CASCADE, linked_by TEXT REFERENCES users(id) ON DELETE SET NULL, linked_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS customer_people_customer_idx ON customer_people(customer_id)`,
    `CREATE TABLE IF NOT EXISTS emails (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT, body_html TEXT, body_text TEXT, raw_headers TEXT, message_id TEXT, in_reply_to TEXT, references_header TEXT, raw_r2_key TEXT, raw_size INTEGER, spf TEXT, dkim TEXT, dmarc TEXT, spam_score REAL, spam_probability REAL, is_read INTEGER NOT NULL DEFAULT 0, cc TEXT, reply_to TEXT, conversation_id TEXT, injection_verdict TEXT, injection_checked_at INTEGER, import_job_id TEXT, thread_key TEXT, gmail_message_id TEXT, gmail_thread_id TEXT, outlook_message_id TEXT, recipient_detail TEXT, received_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS emails_message_id_recipient_unique ON emails(message_id, recipient)`,
    `CREATE INDEX IF NOT EXISTS emails_person_received_idx ON emails(person_id, received_at)`,
    `CREATE INDEX IF NOT EXISTS emails_recipient_received_idx ON emails(recipient, received_at)`,
    `CREATE TABLE IF NOT EXISTS sent_emails (id TEXT PRIMARY KEY, person_id TEXT, from_address TEXT NOT NULL, to_address TEXT NOT NULL, subject TEXT NOT NULL, body_html TEXT, body_text TEXT, in_reply_to TEXT, message_id TEXT, resend_id TEXT, status TEXT NOT NULL DEFAULT 'sent', cc TEXT, additional_to TEXT, bcc TEXT, conversation_id TEXT, campaign_id TEXT, sequence_id TEXT, sequence_enrollment_id TEXT, jmap_content_id TEXT, jmap_email_id TEXT, jmap_received_at INTEGER, alias_restore INTEGER NOT NULL DEFAULT 0, import_job_id TEXT, thread_key TEXT, gmail_message_id TEXT, gmail_thread_id TEXT, outlook_message_id TEXT, sent_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_person_sent_idx ON sent_emails(person_id, sent_at)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_from_sent_idx ON sent_emails(from_address, sent_at)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_sequence_sent_idx ON sent_emails(sequence_id, sent_at)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_jmap_content_idx ON sent_emails(jmap_content_id)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_message_id_idx ON sent_emails(message_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS sent_emails_jmap_email_id_unique ON sent_emails(jmap_email_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS sent_emails_gmail_message_from_unique ON sent_emails(gmail_message_id, from_address)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS sent_emails_outlook_message_from_unique ON sent_emails(outlook_message_id, from_address)`,
    `CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, email_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'inbound', filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, r2_key TEXT NOT NULL, content_id TEXT, created_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS email_templates (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body_html TEXT NOT NULL, format TEXT NOT NULL DEFAULT 'html', body_json TEXT, from_address TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS newsletter_assets (id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, sha256 TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS newsletter_assets_sha256_idx ON newsletter_assets(sha256)`,
    `CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, key_hash TEXT NOT NULL, key_prefix TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS invitations (id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'member', email TEXT, expires_at INTEGER NOT NULL, used_by TEXT REFERENCES users(id) ON DELETE SET NULL, used_at INTEGER, created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS sequences (id TEXT PRIMARY KEY, name TEXT NOT NULL, steps TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS sequence_enrollments (id TEXT PRIMARY KEY, sequence_id TEXT NOT NULL, person_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', variables TEXT NOT NULL DEFAULT '{}', from_address TEXT NOT NULL DEFAULT '', enrolled_at INTEGER NOT NULL, cancelled_at INTEGER)`,
    `CREATE INDEX IF NOT EXISTS enrollments_person_status_idx ON sequence_enrollments(person_id, status)`,
    `CREATE TABLE IF NOT EXISTS sequence_emails (id TEXT PRIMARY KEY, enrollment_id TEXT NOT NULL, step_order INTEGER NOT NULL, template_slug TEXT NOT NULL, scheduled_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', sent_at INTEGER, sent_email_id TEXT)`,
    `CREATE INDEX IF NOT EXISTS seq_emails_status_scheduled_idx ON sequence_emails(status, scheduled_at)`,
    `CREATE TABLE IF NOT EXISTS sender_identities (email TEXT PRIMARY KEY NOT NULL, display_name TEXT, display_mode TEXT NOT NULL DEFAULT 'thread', signature_html TEXT, forward_to TEXT, spam_threshold REAL, agent_instructions TEXT, agent_autodraft INTEGER NOT NULL DEFAULT 0, threading_mode TEXT NOT NULL DEFAULT 'relationship', source TEXT NOT NULL DEFAULT 'cloudflare', gmail_account_id TEXT, gmail_group_address TEXT, outlook_account_id TEXT, purpose TEXT NOT NULL DEFAULT 'mail', test_retention_days INTEGER, plus_addresses INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS inbox_permissions (user_id TEXT NOT NULL, email TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT, PRIMARY KEY(user_id, email), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE, FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE SET NULL)`,
    `CREATE INDEX IF NOT EXISTS inbox_permissions_email_idx ON inbox_permissions(email)`,
    `CREATE TABLE IF NOT EXISTS message_user_state (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, message_kind TEXT NOT NULL, message_id TEXT NOT NULL, seen_at INTEGER, starred_at INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, message_kind, message_id))`,
    `CREATE INDEX IF NOT EXISTS message_user_state_user_starred_idx ON message_user_state(user_id, starred_at)`,
    `CREATE TABLE IF NOT EXISTS mailbox_message_state (inbox TEXT NOT NULL, message_kind TEXT NOT NULL, message_id TEXT NOT NULL, archived_at INTEGER, spam_at INTEGER, trashed_at INTEGER, updated_by TEXT REFERENCES users(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(message_kind, message_id))`,
    `CREATE INDEX IF NOT EXISTS mailbox_message_state_inbox_trashed_idx ON mailbox_message_state(inbox, trashed_at)`,
    `CREATE INDEX IF NOT EXISTS mailbox_message_state_inbox_spam_idx ON mailbox_message_state(inbox, spam_at)`,
    `CREATE INDEX IF NOT EXISTS mailbox_message_state_inbox_archived_idx ON mailbox_message_state(inbox, archived_at)`,
    `CREATE TABLE IF NOT EXISTS mailboxes (id TEXT PRIMARY KEY NOT NULL, inbox TEXT NOT NULL, name TEXT NOT NULL, role TEXT, parent_id TEXT REFERENCES mailboxes(id) ON DELETE CASCADE, sort_order INTEGER NOT NULL DEFAULT 0, color TEXT, ai_description TEXT, created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS mailboxes_inbox_parent_name_unique ON mailboxes(inbox, parent_id, name)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS mailboxes_root_name_unique ON mailboxes(inbox, name) WHERE parent_id IS NULL`,
    `CREATE TABLE IF NOT EXISTS message_mailboxes (message_kind TEXT NOT NULL, message_id TEXT NOT NULL, mailbox_id TEXT NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE, added_by TEXT, added_at INTEGER NOT NULL, PRIMARY KEY(message_kind, message_id, mailbox_id))`,
    `CREATE INDEX IF NOT EXISTS message_mailboxes_mailbox_added_idx ON message_mailboxes(mailbox_id, added_at)`,
    `CREATE TABLE IF NOT EXISTS inbox_conversation_state (inbox TEXT NOT NULL, conversation_key TEXT NOT NULL, snoozed_until INTEGER, snoozed_by TEXT REFERENCES users(id) ON DELETE SET NULL, assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL, assigned_at INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(inbox, conversation_key))`,
    `CREATE INDEX IF NOT EXISTS inbox_conversation_state_inbox_snoozed_idx ON inbox_conversation_state(inbox, snoozed_until)`,
    `CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, inbox TEXT, trigger TEXT NOT NULL DEFAULT 'message.received', conditions TEXT NOT NULL, actions TEXT NOT NULL, position INTEGER NOT NULL, stop_processing INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, match_count INTEGER NOT NULL DEFAULT 0, last_matched_at INTEGER, created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS rules_enabled_position_idx ON rules(enabled, position)`,
    `CREATE TABLE IF NOT EXISTS auto_reply_log (rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE, sender TEXT NOT NULL, sent_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS auto_reply_log_rule_sender_unique ON auto_reply_log(rule_id, sender)`,
    `CREATE TRIGGER IF NOT EXISTS message_user_state_kind_insert BEFORE INSERT ON message_user_state WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TRIGGER IF NOT EXISTS message_user_state_kind_update BEFORE UPDATE OF message_kind ON message_user_state WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TRIGGER IF NOT EXISTS mailbox_message_state_kind_insert BEFORE INSERT ON mailbox_message_state WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TRIGGER IF NOT EXISTS mailbox_message_state_kind_update BEFORE UPDATE OF message_kind ON mailbox_message_state WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TRIGGER IF NOT EXISTS message_mailboxes_kind_insert BEFORE INSERT ON message_mailboxes WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TRIGGER IF NOT EXISTS message_mailboxes_kind_update BEFORE UPDATE OF message_kind ON message_mailboxes WHEN NEW.message_kind NOT IN ('received', 'sent') BEGIN SELECT RAISE(ABORT, 'invalid message_kind'); END`,
    `CREATE TABLE IF NOT EXISTS jmap_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, object_type TEXT NOT NULL, object_id TEXT NOT NULL, inbox TEXT, user_id TEXT, exclude_user_id TEXT, op TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS jmap_changes_inbox_user_seq_idx ON jmap_changes(inbox, user_id, seq)`,
    `CREATE INDEX IF NOT EXISTS jmap_changes_user_seq_idx ON jmap_changes(user_id, seq)`,
    `CREATE INDEX IF NOT EXISTS jmap_changes_created_at_idx ON jmap_changes(created_at)`,
    `CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL, actor_type TEXT NOT NULL, actor_user_id TEXT, actor_label TEXT NOT NULL, channel TEXT NOT NULL, action TEXT NOT NULL, target_type TEXT, target_id TEXT, inbox TEXT, summary TEXT NOT NULL, details TEXT, ip TEXT, user_agent TEXT)`,
    `CREATE INDEX IF NOT EXISTS audit_events_at_idx ON audit_events(at)`,
    `CREATE INDEX IF NOT EXISTS audit_events_actor_at_idx ON audit_events(actor_user_id, at)`,
    `CREATE INDEX IF NOT EXISTS audit_events_inbox_at_idx ON audit_events(inbox, at)`,
    `CREATE INDEX IF NOT EXISTS audit_events_action_at_idx ON audit_events(action, at)`,
    `CREATE TABLE IF NOT EXISTS send_idempotency (user_id TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL, response_status INTEGER, response_body TEXT, sent_email_id TEXT, created_at INTEGER NOT NULL, completed_at INTEGER, PRIMARY KEY(user_id, key))`,
    `CREATE INDEX IF NOT EXISTS send_idempotency_created_at_idx ON send_idempotency(created_at)`,
    `CREATE TABLE IF NOT EXISTS send_counters (user_id TEXT NOT NULL, channel TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, channel, day))`,
    `CREATE TABLE IF NOT EXISTS auth_rate_limits (key TEXT PRIMARY KEY NOT NULL, count INTEGER NOT NULL, window_start INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS auth_rate_limits_expires_at_idx ON auth_rate_limits (expires_at)`,
    `CREATE TABLE IF NOT EXISTS spam_models (inbox TEXT PRIMARY KEY NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, spam_messages INTEGER NOT NULL DEFAULT 0, ham_messages INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS spam_tokens (inbox TEXT NOT NULL, token TEXT NOT NULL, spam_count INTEGER NOT NULL DEFAULT 0, ham_count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(inbox, token))`,
    `CREATE TABLE IF NOT EXISTS spam_training (inbox TEXT NOT NULL, email_id TEXT NOT NULL, label TEXT NOT NULL, trained_by TEXT, trained_at INTEGER NOT NULL, PRIMARY KEY(inbox, email_id))`,
    `CREATE TABLE IF NOT EXISTS backup_runs (id TEXT PRIMARY KEY NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL, prefix TEXT NOT NULL, progress TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, error TEXT, requested_by TEXT, pruned_at INTEGER, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS backup_runs_started_idx ON backup_runs(started_at)`,
    `CREATE INDEX IF NOT EXISTS emails_thread_key_idx ON emails(thread_key)`,
    `CREATE INDEX IF NOT EXISTS sent_emails_thread_key_idx ON sent_emails(thread_key)`,
    `CREATE INDEX IF NOT EXISTS spam_training_email_idx ON spam_training (email_id)`,
    `CREATE TABLE IF NOT EXISTS jmap_blobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, r2_key TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS jmap_blobs_user_idx ON jmap_blobs(user_id)`,
    `CREATE INDEX IF NOT EXISTS jmap_blobs_created_at_idx ON jmap_blobs(created_at)`,
    `CREATE TRIGGER IF NOT EXISTS jmap_emails_insert AFTER INSERT ON emails BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'received:' || NEW.id, NEW.recipient, NULL, 'c', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_emails_update AFTER UPDATE ON emails BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'received:' || NEW.id, NEW.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_emails_delete AFTER DELETE ON emails BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'received:' || OLD.id, OLD.recipient, NULL, 'd', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailboxes_insert AFTER INSERT ON mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('mailbox', 'mbx:' || NEW.id, NEW.inbox, NULL, 'c', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailboxes_update AFTER UPDATE ON mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('mailbox', 'mbx:' || NEW.id, NEW.inbox, NULL, 'u', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailboxes_delete AFTER DELETE ON mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('mailbox', 'mbx:' || OLD.id, OLD.inbox, NULL, 'd', CAST(strftime('%s','now') AS INTEGER)); END`,
    // JMAP drafts and their immutable content (migrations 0055, 0056).
    `CREATE TABLE IF NOT EXISTS jmap_message_content (id TEXT PRIMARY KEY, created_by TEXT REFERENCES users(id) ON DELETE SET NULL, inbox TEXT NOT NULL, from_json TEXT NOT NULL, to_json TEXT NOT NULL, cc_json TEXT NOT NULL, bcc_json TEXT NOT NULL, reply_to_json TEXT, subject TEXT NOT NULL, message_id TEXT NOT NULL, in_reply_to_json TEXT, references_json TEXT, sent_at TEXT NOT NULL, parts_json TEXT NOT NULL, text_body_json TEXT NOT NULL, html_body_json TEXT NOT NULL, attachments_json TEXT NOT NULL, body_values_json TEXT NOT NULL, preview TEXT NOT NULL, thread_key TEXT NOT NULL, raw_r2_key TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS jmap_message_content_thread_key_idx ON jmap_message_content(thread_key)`,
    `CREATE INDEX IF NOT EXISTS jmap_message_content_created_at_idx ON jmap_message_content(created_at)`,
    `CREATE INDEX IF NOT EXISTS jmap_message_content_message_id_idx ON jmap_message_content(message_id)`,
    `CREATE TABLE IF NOT EXISTS jmap_drafts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, content_id TEXT NOT NULL REFERENCES jmap_message_content(id), inbox TEXT NOT NULL, received_at INTEGER NOT NULL, mailbox_role TEXT NOT NULL DEFAULT 'drafts', seen INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0, folder_ids TEXT NOT NULL DEFAULT '[]', submit_state TEXT, submit_attempt_id TEXT, alias_delete INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS jmap_drafts_user_received_idx ON jmap_drafts(user_id, received_at)`,
    `CREATE INDEX IF NOT EXISTS jmap_drafts_content_idx ON jmap_drafts(content_id)`,
    `CREATE TRIGGER IF NOT EXISTS jmap_drafts_insert AFTER INSERT ON jmap_drafts WHEN NEW.alias_delete = 0 BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'draft:' || NEW.id, NEW.inbox, NEW.user_id, 'c', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_drafts_update AFTER UPDATE OF mailbox_role, seen, flagged, folder_ids ON jmap_drafts WHEN OLD.mailbox_role IS NOT NEW.mailbox_role OR OLD.seen IS NOT NEW.seen OR OLD.flagged IS NOT NEW.flagged OR OLD.folder_ids IS NOT NEW.folder_ids BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'draft:' || NEW.id, NEW.inbox, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_drafts_folder_deleted AFTER DELETE ON mailboxes BEGIN UPDATE jmap_drafts SET folder_ids = (SELECT COALESCE(json_group_array(j.value), '[]') FROM json_each(jmap_drafts.folder_ids) j WHERE j.value <> OLD.id) WHERE inbox = OLD.inbox AND EXISTS (SELECT 1 FROM json_each(jmap_drafts.folder_ids) j WHERE j.value = OLD.id); END`,
    `CREATE TABLE IF NOT EXISTS jmap_submissions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, attempt_state TEXT NOT NULL, on_success_state TEXT NOT NULL, draft_id TEXT NOT NULL, content_id TEXT NOT NULL, identity_id TEXT NOT NULL, identity_email TEXT NOT NULL, email_id TEXT NOT NULL, thread_id TEXT NOT NULL, sent_email_id TEXT NOT NULL UNIQUE, envelope_json TEXT NOT NULL, on_success_mode TEXT NOT NULL, on_success_patch_json TEXT, from_header TEXT, send_at INTEGER NOT NULL, undo_status TEXT NOT NULL DEFAULT 'final', released_at INTEGER, restore_to_drafts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS jmap_submissions_user_send_idx ON jmap_submissions(user_id, send_at)`,
    `CREATE INDEX IF NOT EXISTS jmap_submissions_attempt_idx ON jmap_submissions(attempt_state, created_at)`,
    `CREATE INDEX IF NOT EXISTS jmap_submissions_on_success_idx ON jmap_submissions(on_success_state)`,
    `CREATE TRIGGER IF NOT EXISTS jmap_submissions_insert AFTER INSERT ON jmap_submissions WHEN NEW.attempt_state <> 'claimed' BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('submission', 'submission:' || NEW.id, NEW.identity_email, NEW.user_id, 'c', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_submissions_accept AFTER UPDATE OF attempt_state ON jmap_submissions WHEN OLD.attempt_state = 'claimed' AND NEW.attempt_state <> 'claimed' BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('submission', 'submission:' || NEW.id, NEW.identity_email, NEW.user_id, 'c', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_submissions_undo_status AFTER UPDATE OF undo_status ON jmap_submissions WHEN OLD.attempt_state <> 'claimed' AND OLD.undo_status IS NOT NEW.undo_status BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('submission', 'submission:' || NEW.id, NEW.identity_email, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER)); END`,
    `CREATE TRIGGER IF NOT EXISTS jmap_submissions_delete AFTER DELETE ON jmap_submissions WHEN OLD.attempt_state <> 'claimed' BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('submission', 'submission:' || OLD.id, OLD.identity_email, OLD.user_id, 'd', CAST(strftime('%s','now') AS INTEGER)); END`,
    // Hidden-aware and alias-aware change triggers (migration 0060). They read
    // jmap_drafts and jmap_submissions, so they must follow both tables.
    `CREATE TRIGGER IF NOT EXISTS jmap_sent_emails_insert AFTER INSERT ON sent_emails WHEN NOT EXISTS ( SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = NEW.id AND js.on_success_state = 'pending' ) BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', COALESCE('draft:' || NEW.jmap_email_id, 'sent:' || NEW.id), NEW.from_address, NULL, 'c', CAST(strftime('%s','now') AS INTEGER)); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_sent_emails_update AFTER UPDATE ON sent_emails WHEN NEW.alias_restore = 0 AND NOT EXISTS ( SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = NEW.id AND js.on_success_state = 'pending' ) BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', COALESCE('draft:' || NEW.jmap_email_id, 'sent:' || NEW.id), NEW.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER)); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_sent_emails_delete AFTER DELETE ON sent_emails WHEN OLD.alias_restore = 0 AND NOT EXISTS ( SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = OLD.id AND js.on_success_state = 'pending' ) BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', COALESCE('draft:' || OLD.jmap_email_id, 'sent:' || OLD.id), OLD.from_address, NULL, 'd', CAST(strftime('%s','now') AS INTEGER)); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_user_state_insert AFTER INSERT ON message_user_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_user_state_update AFTER UPDATE ON message_user_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NEW.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_user_state_delete AFTER DELETE ON message_user_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || OLD.message_id, e.recipient, OLD.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE OLD.message_kind = 'received' AND e.id = OLD.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, OLD.user_id, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE OLD.message_kind = 'sent' AND se.id = OLD.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailbox_message_state_insert AFTER INSERT ON mailbox_message_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailbox_message_state_update AFTER UPDATE ON mailbox_message_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_mailbox_message_state_delete AFTER DELETE ON mailbox_message_state BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || OLD.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE OLD.message_kind = 'received' AND e.id = OLD.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE OLD.message_kind = 'sent' AND se.id = OLD.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_mailboxes_insert AFTER INSERT ON message_mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_mailboxes_update AFTER UPDATE ON message_mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || NEW.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE NEW.message_kind = 'received' AND e.id = NEW.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE NEW.message_kind = 'sent' AND se.id = NEW.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_message_mailboxes_delete AFTER DELETE ON message_mailboxes BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) SELECT 'email', 'received:' || OLD.message_id, e.recipient, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM emails e WHERE OLD.message_kind = 'received' AND e.id = OLD.message_id UNION ALL SELECT 'email', COALESCE('draft:' || se.jmap_email_id, 'sent:' || se.id), se.from_address, NULL, 'u', CAST(strftime('%s','now') AS INTEGER) FROM sent_emails se WHERE OLD.message_kind = 'sent' AND se.id = OLD.message_id AND NOT EXISTS (SELECT 1 FROM jmap_submissions js WHERE js.sent_email_id = se.id AND js.on_success_state = 'pending'); END;`,
    `CREATE TRIGGER IF NOT EXISTS jmap_drafts_delete AFTER DELETE ON jmap_drafts WHEN OLD.alias_delete = 0 BEGIN INSERT INTO jmap_changes (object_type, object_id, inbox, user_id, op, created_at) VALUES ('email', 'draft:' || OLD.id, OLD.inbox, OLD.user_id, 'd', CAST(strftime('%s','now') AS INTEGER)); END;`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT, created_at INTEGER NOT NULL, last_used_at INTEGER)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_idx ON push_subscriptions(endpoint)`,
    `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER NOT NULL, updated_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id)`,
    `CREATE TABLE IF NOT EXISTS suppressions (id TEXT PRIMARY KEY, email TEXT NOT NULL, reason TEXT NOT NULL, source TEXT, note TEXT, created_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS suppressions_email_unique ON suppressions(email)`,
    `CREATE TABLE IF NOT EXISTS delivery_events (id TEXT PRIMARY KEY NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL, bounce_type TEXT, sent_email_id TEXT, campaign_id TEXT, message_id TEXT, recipient TEXT NOT NULL, sender TEXT, smtp_status TEXT, detail TEXT, occurred_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS delivery_events_recipient_idx ON delivery_events(recipient, occurred_at)`,
    `CREATE INDEX IF NOT EXISTS delivery_events_sent_email_idx ON delivery_events(sent_email_id)`,
    `CREATE INDEX IF NOT EXISTS delivery_events_campaign_kind_idx ON delivery_events(campaign_id, kind)`,
    `CREATE TABLE IF NOT EXISTS delivery_message_ids (message_id TEXT PRIMARY KEY NOT NULL, sent_email_id TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS delivery_message_ids_sent_email_idx ON delivery_message_ids(sent_email_id)`,
    `CREATE TABLE IF NOT EXISTS webhook_deliveries (id TEXT PRIMARY KEY NOT NULL, source_key TEXT NOT NULL, event TEXT NOT NULL, message_id TEXT NOT NULL, generation INTEGER NOT NULL, payload TEXT, frozen INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, claimed_until INTEGER, last_status INTEGER, last_error TEXT, next_attempt_at INTEGER NOT NULL, created_at INTEGER NOT NULL, finished_at INTEGER)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS webhook_deliveries_source_key_unique ON webhook_deliveries(source_key)`,
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_created_idx ON webhook_deliveries(created_at)`,
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_generation_status_finished_idx ON webhook_deliveries(generation, status, finished_at)`,
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_status_next_idx ON webhook_deliveries(status, next_attempt_at)`,
    `CREATE TABLE IF NOT EXISTS blocklist (id TEXT PRIMARY KEY, type TEXT NOT NULL, value TEXT NOT NULL, note TEXT, created_by TEXT, created_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS blocklist_type_value_unique ON blocklist(type, value)`,
    `CREATE TABLE IF NOT EXISTS outbox_emails (id TEXT PRIMARY KEY, sent_email_id TEXT NOT NULL, sequence_email_id TEXT, campaign_recipient_id TEXT, bookkeeping_owner TEXT, from_address TEXT NOT NULL, to_address TEXT NOT NULL, cc TEXT, additional_to TEXT, bcc TEXT, subject TEXT NOT NULL, body_html TEXT, body_text TEXT, headers TEXT, transactional INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, delivered_message_id TEXT, next_retry_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS outbox_status_retry_idx ON outbox_emails(status, next_retry_at)`,
    `CREATE INDEX IF NOT EXISTS outbox_from_idx ON outbox_emails(from_address)`,
    `CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, context_key TEXT NOT NULL, from_address TEXT, to_address TEXT, cc TEXT, subject TEXT, body_html TEXT, body_text TEXT, reply_to_email_id TEXT, jmap_draft_id TEXT, dirty INTEGER NOT NULL DEFAULT 1, jmap_state TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS agent_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER)`,
    `CREATE INDEX IF NOT EXISTS agent_sessions_user_updated_idx ON agent_sessions(user_id, updated_at)`,
    `CREATE TABLE IF NOT EXISTS suggested_replies (id TEXT PRIMARY KEY, email_id TEXT NOT NULL UNIQUE REFERENCES emails(id) ON DELETE CASCADE, inbox TEXT NOT NULL, body_text TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS suggested_replies_inbox_status_idx ON suggested_replies(inbox, status)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS drafts_user_context_idx ON drafts(user_id, context_key)`,
    // Newsletter module (migration 0035).
    `CREATE TABLE IF NOT EXISTS async_jobs (id TEXT PRIMARY KEY, job_type TEXT NOT NULL, ref_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', cursor TEXT, storage_key TEXT, total_rows INTEGER, processed_rows INTEGER NOT NULL DEFAULT 0, imported_count INTEGER NOT NULL DEFAULT 0, skipped_count INTEGER NOT NULL DEFAULT 0, error_summary TEXT, params TEXT, requested_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS async_jobs_ref_idx ON async_jobs(job_type, ref_id)`,
    `CREATE INDEX IF NOT EXISTS async_jobs_status_idx ON async_jobs(status)`,
    `CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, person_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS contacts_email_unique ON contacts(email)`,
    `CREATE INDEX IF NOT EXISTS contacts_person_id_idx ON contacts(person_id)`,
    `CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, from_address TEXT NOT NULL, archived_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS lists_from_address_idx ON lists(from_address)`,
    `CREATE INDEX IF NOT EXISTS lists_archived_at_idx ON lists(archived_at)`,
    `CREATE TABLE IF NOT EXISTS list_members (id TEXT PRIMARY KEY, list_id TEXT NOT NULL, contact_id TEXT NOT NULL, email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'subscribed', source TEXT NOT NULL, consent_source TEXT NOT NULL, consent_at INTEGER, import_job_id TEXT, subscribed_at INTEGER, unsubscribed_at INTEGER, unsubscribe_reason TEXT, created_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS list_members_list_contact_unique ON list_members(list_id, contact_id)`,
    `CREATE INDEX IF NOT EXISTS list_members_list_status_id_idx ON list_members(list_id, status, id)`,
    `CREATE INDEX IF NOT EXISTS list_members_email_idx ON list_members(email)`,
    `CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL, template_slug TEXT, format TEXT NOT NULL DEFAULT 'html', body_json TEXT, body_html TEXT NOT NULL DEFAULT '', from_address TEXT NOT NULL, list_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', scheduled_at INTEGER, content_snapshot_at INTEGER, subject_snapshot TEXT, html_snapshot TEXT, text_body_override TEXT, text_snapshot TEXT, from_address_snapshot TEXT, template_revision TEXT, unsubscribe_domain_key_version INTEGER NOT NULL DEFAULT 1, fan_out_cursor TEXT, fan_out_job_id TEXT, sent_at INTEGER, stats_targeted INTEGER NOT NULL DEFAULT 0, stats_delivered INTEGER NOT NULL DEFAULT 0, stats_suppressed INTEGER NOT NULL DEFAULT 0, stats_retryable_failed INTEGER NOT NULL DEFAULT 0, stats_permanent_failed INTEGER NOT NULL DEFAULT 0, stats_unique_openers INTEGER NOT NULL DEFAULT 0, stats_unique_clicks INTEGER NOT NULL DEFAULT 0, stats_unsubscribes INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS campaigns_list_idx ON campaigns(list_id)`,
    `CREATE INDEX IF NOT EXISTS campaigns_from_address_idx ON campaigns(from_address)`,
    `CREATE INDEX IF NOT EXISTS campaigns_status_scheduled_idx ON campaigns(status, scheduled_at)`,
    `CREATE TABLE IF NOT EXISTS campaign_recipients (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, contact_id TEXT NOT NULL, email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', idempotency_key TEXT NOT NULL, outbox_id TEXT, sent_email_id TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, queued_at INTEGER NOT NULL, processed_at INTEGER)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS campaign_recipients_campaign_contact_unique ON campaign_recipients(campaign_id, contact_id)`,
    `CREATE INDEX IF NOT EXISTS campaign_recipients_campaign_status_idx ON campaign_recipients(campaign_id, status)`,
    `CREATE TABLE IF NOT EXISTS campaign_links (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, url TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS campaign_links_campaign_url_unique ON campaign_links(campaign_id, url)`,
    `CREATE TABLE IF NOT EXISTS campaign_events (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, contact_id TEXT NOT NULL, email TEXT NOT NULL, event_type TEXT NOT NULL, campaign_link_id TEXT, occurred_at INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS campaign_events_campaign_type_idx ON campaign_events(campaign_id, event_type)`,
    `CREATE INDEX IF NOT EXISTS campaign_events_campaign_occurred_idx ON campaign_events(campaign_id, occurred_at)`,
    // The partial unique indexes are the actual dedup mechanism (migration
    // 0038); a plain composite index would not enforce it, so the test schema
    // must carry them or dedup tests would pass against a weaker table.
    `CREATE UNIQUE INDEX IF NOT EXISTS campaign_events_open_unique ON campaign_events(campaign_id, contact_id) WHERE event_type = 'open'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS campaign_events_click_unique ON campaign_events(campaign_id, contact_id, campaign_link_id) WHERE event_type = 'click'`,
    `CREATE TABLE IF NOT EXISTS campaign_unsubscribe_attributions (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, list_member_id TEXT NOT NULL, occurred_at INTEGER NOT NULL)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS campaign_unsub_attr_campaign_member_unique ON campaign_unsubscribe_attributions(campaign_id, list_member_id)`,
    `CREATE TABLE IF NOT EXISTS gmail_accounts (id TEXT PRIMARY KEY, email_address TEXT NOT NULL UNIQUE, refresh_token_encrypted TEXT NOT NULL, access_token TEXT, expires_at INTEGER, history_id TEXT, last_synced_at INTEGER, last_error TEXT, last_gap_at INTEGER, backfill_until INTEGER, backfill_since INTEGER, backfill_page_token TEXT, backfill_offset INTEGER NOT NULL DEFAULT 0, backfill_count INTEGER NOT NULL DEFAULT 0, backfill_completed_at INTEGER, backfill_reached INTEGER, backfill_job_id TEXT, connected_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS user_preferences (user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE, ui_theme TEXT, color_mode TEXT, density TEXT, palette TEXT, layout_settings TEXT, tab_seen TEXT, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS category_overrides (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_email TEXT NOT NULL, category TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, sender_email))`,
    `CREATE TABLE IF NOT EXISTS user_row_pins (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_type TEXT NOT NULL, item_id TEXT NOT NULL, pinned_at INTEGER NOT NULL, PRIMARY KEY(user_id, item_type, item_id))`,
    `CREATE TABLE IF NOT EXISTS outlook_accounts (id TEXT PRIMARY KEY, email_address TEXT NOT NULL UNIQUE, refresh_token_encrypted TEXT NOT NULL, access_token TEXT, expires_at INTEGER, inbox_cursor TEXT, inbox_cursor_offset INTEGER NOT NULL DEFAULT 0, sent_cursor TEXT, sent_cursor_offset INTEGER NOT NULL DEFAULT 0, sync_from INTEGER NOT NULL, last_synced_at INTEGER, last_error TEXT, last_gap_at INTEGER, backfill_until INTEGER, backfill_since INTEGER, backfill_link TEXT, backfill_offset INTEGER NOT NULL DEFAULT 0, backfill_count INTEGER NOT NULL DEFAULT 0, backfill_completed_at INTEGER, backfill_reached INTEGER, backfill_job_id TEXT, connected_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS install_state (installation_id TEXT PRIMARY KEY, ownership_nonce TEXT NOT NULL, version TEXT, manifest_json TEXT, updated_at INTEGER NOT NULL)`,
  ];

  for (const sql of statements) {
    await db.exec(sql);
  }

  // FTS5 virtual table + triggers (custom migration, not in schema statements above)
  await db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS emails_fts USING fts5(subject, body_text, content='emails', content_rowid='rowid')`,
  );
  await db.exec(
    `CREATE TRIGGER IF NOT EXISTS emails_fts_ai AFTER INSERT ON emails BEGIN INSERT INTO emails_fts(rowid, subject, body_text) VALUES (new.rowid, new.subject, new.body_text); END`,
  );
  await db.exec(
    `CREATE TRIGGER IF NOT EXISTS emails_fts_ad AFTER DELETE ON emails BEGIN INSERT INTO emails_fts(emails_fts, rowid, subject, body_text) VALUES ('delete', old.rowid, old.subject, old.body_text); END`,
  );
  await db.exec(
    `CREATE TRIGGER IF NOT EXISTS emails_fts_au AFTER UPDATE ON emails BEGIN INSERT INTO emails_fts(emails_fts, rowid, subject, body_text) VALUES ('delete', old.rowid, old.subject, old.body_text); INSERT INTO emails_fts(rowid, subject, body_text) VALUES (new.rowid, new.subject, new.body_text); END`,
  );
}

/** Insert a test user with an API key for auth. Returns userId and apiKey. */
export async function createTestUser(
  opts: { id?: string; role?: string; name?: string; email?: string } = {},
) {
  const db = getDb();
  const userId = opts.id ?? "test-user-1";
  const now = Date.now();

  await db.insert(users).values({
    id: userId,
    name: opts.name ?? "Test User",
    email: opts.email ?? "test@example.com",
    emailVerified: false,
    createdAt: new Date(now),
    updatedAt: new Date(now),
    role: opts.role ?? "admin",
  });

  // Create API key for auth in tests (BetterAuth sessions require token hashing we can't easily replicate)
  const rawKey = `sk_${userId
    .replace(/[^a-f0-9]/g, "0")
    .padEnd(32, "0")
    .slice(0, 32)}`;
  const keyHash = await hashKey(rawKey);

  await db.insert(apiKeys).values({
    id: `api-key-${userId}`,
    userId,
    keyHash,
    keyPrefix: rawKey.slice(0, 8) + "...",
    createdAt: Math.floor(now / 1000),
  });

  return { userId, apiKey: rawKey };
}

/** Create a test person. */
export async function createTestPerson(
  opts: {
    id?: string;
    email?: string;
    name?: string;
    unreadCount?: number;
    totalCount?: number;
  } = {},
) {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const person = {
    id: opts.id ?? "sender-1",
    email: opts.email ?? "alice@example.com",
    name: opts.name ?? "Alice",
    lastEmailAt: now,
    unreadCount: opts.unreadCount ?? 1,
    totalCount: opts.totalCount ?? 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(people).values(person);
  return person;
}

/** Create a test received email. */
export async function createTestEmail(
  opts: {
    id?: string;
    personId?: string;
    recipient?: string;
    subject?: string;
    bodyText?: string;
    messageId?: string;
    isRead?: number;
    rawHeaders?: string;
    inReplyTo?: string | null;
    referencesHeader?: string | null;
    conversationId?: string | null;
    cc?: string | null;
    replyTo?: string | null;
    injectionVerdict?: "safe" | "flagged" | null;
  } = {},
) {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const email = {
    id: opts.id ?? "email-1",
    personId: opts.personId ?? "sender-1",
    recipient: opts.recipient ?? "inbox@postyard.test",
    subject: opts.subject ?? "Test Subject",
    bodyHtml: "<p>Hello</p>",
    bodyText: opts.bodyText ?? "Hello",
    rawHeaders: opts.rawHeaders ?? "{}",
    messageId: opts.messageId ?? "msg-1@example.com",
    inReplyTo: opts.inReplyTo ?? null,
    referencesHeader: opts.referencesHeader ?? null,
    isRead: opts.isRead ?? 0,
    conversationId: opts.conversationId ?? null,
    cc: opts.cc ?? null,
    replyTo: opts.replyTo ?? null,
    injectionVerdict: opts.injectionVerdict ?? null,
    receivedAt: now,
    createdAt: now,
  };
  await db.insert(emails).values(email);
  return email;
}

/** Create a test sent email. */
export async function createTestSentEmail(
  opts: {
    id?: string;
    personId?: string | null;
    fromAddress?: string;
    toAddress?: string;
    subject?: string;
    bodyHtml?: string | null;
    bodyText?: string | null;
    inReplyTo?: string | null;
    messageId?: string | null;
    status?: string;
    cc?: string | null;
    conversationId?: string | null;
    campaignId?: string | null;
    sentAt?: number;
  } = {},
) {
  const db = getDb();
  const now = opts.sentAt ?? Math.floor(Date.now() / 1000);
  const email = {
    id: opts.id ?? "sent-email-1",
    personId: opts.personId ?? null,
    fromAddress: opts.fromAddress ?? "inbox@postyard.test",
    toAddress: opts.toAddress ?? "alice@example.com",
    subject: opts.subject ?? "Test Subject",
    bodyHtml: opts.bodyHtml ?? "<p>Hello</p>",
    bodyText: opts.bodyText ?? "Hello",
    inReplyTo: opts.inReplyTo ?? null,
    messageId: opts.messageId ?? null,
    status: opts.status ?? "sent",
    cc: opts.cc ?? null,
    conversationId: opts.conversationId ?? null,
    campaignId: opts.campaignId ?? null,
    sentAt: now,
    createdAt: now,
  };
  await db.insert(sentEmails).values(email);
  return email;
}

/** Create a test attachment for an inbound or sent message. */
export async function createTestAttachment(
  opts: {
    id?: string;
    emailId?: string;
    kind?: "inbound" | "sent";
    filename?: string;
    contentType?: string;
    size?: number;
    r2Key?: string;
    contentId?: string | null;
    createdAt?: number;
  } = {},
) {
  const db = getDb();
  const createdAt = opts.createdAt ?? Math.floor(Date.now() / 1000);
  const attachment = {
    id: opts.id ?? "attachment-1",
    emailId: opts.emailId ?? "email-1",
    kind: opts.kind ?? "inbound",
    filename: opts.filename ?? "file.txt",
    contentType: opts.contentType ?? "text/plain",
    size: opts.size ?? 1,
    r2Key: opts.r2Key ?? "attachments/file.txt",
    contentId: opts.contentId ?? null,
    createdAt,
  };
  await db.insert(attachments).values(attachment);
  return attachment;
}

/** Create a test email template. */
export async function createTestTemplate(
  opts: {
    slug?: string;
    name?: string;
    subject?: string;
    bodyHtml?: string;
  } = {},
) {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const template = {
    id: `tmpl-${opts.slug ?? "welcome"}`,
    slug: opts.slug ?? "welcome",
    name: opts.name ?? "Welcome",
    subject: opts.subject ?? "Hello {{name}}",
    bodyHtml: opts.bodyHtml ?? "<p>Hi {{name}}, welcome!</p>",
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(emailTemplates).values(template);
  return template;
}

/** Make an authenticated API request. */
export async function authFetch(
  path: string,
  opts: RequestInit & { apiKey?: string } = {},
) {
  const { apiKey, ...init } = opts;

  const headers = new Headers(init.headers);

  if (apiKey) {
    headers.set("Authorization", `Bearer ${apiKey}`);
  }

  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return exports.default.fetch(`http://localhost${path}`, {
    ...init,
    headers,
  });
}

/**
 * Build a multipart/form-data body for POST /api/send.
 * The JSON payload goes in the `payload` field; files go in `files` fields.
 */
export function buildSendForm(
  payload: Record<string, unknown>,
  files: Array<{ name: string; type?: string; bytes: Uint8Array }> = [],
): FormData {
  const fd = new FormData();
  fd.append("payload", JSON.stringify(payload));
  for (const f of files) {
    fd.append(
      "files",
      new File([f.bytes], f.name, {
        type: f.type ?? "application/octet-stream",
      }),
    );
  }
  return fd;
}

/** Clean all tables between tests. */
export async function cleanDb() {
  const db = env.DB;
  await db.exec(`
    DELETE FROM send_counters;
    DELETE FROM auth_rate_limits;
    DELETE FROM backup_runs;
    DELETE FROM spam_training;
    DELETE FROM spam_tokens;
    DELETE FROM spam_models;
    DELETE FROM send_idempotency;
    DELETE FROM audit_events;
    DELETE FROM jmap_submissions;
    DELETE FROM jmap_drafts;
    DELETE FROM jmap_message_content;
    DELETE FROM auto_reply_log;
    DELETE FROM rules;
    DELETE FROM customer_people;
    DELETE FROM customers;
    DELETE FROM inbox_conversation_state;
    DELETE FROM message_mailboxes;
    DELETE FROM mailboxes;
    DELETE FROM mailbox_message_state;
    DELETE FROM message_user_state;
    DELETE FROM campaign_unsubscribe_attributions;
    DELETE FROM campaign_events;
    DELETE FROM campaign_links;
    DELETE FROM campaign_recipients;
    DELETE FROM campaigns;
    DELETE FROM list_members;
    DELETE FROM lists;
    DELETE FROM contacts;
    DELETE FROM async_jobs;
    DELETE FROM agent_sessions;
    DELETE FROM suggested_replies;
    DELETE FROM gmail_accounts;
    DELETE FROM outlook_accounts;
    DELETE FROM drafts;
    DELETE FROM user_preferences;
    DELETE FROM category_overrides;
    DELETE FROM user_row_pins;
    DELETE FROM outbox_emails;
    DELETE FROM blocklist;
    DELETE FROM suppressions;
    DELETE FROM delivery_events;
    DELETE FROM delivery_message_ids;
    DELETE FROM webhook_deliveries;
    DELETE FROM push_subscriptions;
    DELETE FROM inbox_permissions;
    DELETE FROM sender_identities;
    DELETE FROM sequence_emails;
    DELETE FROM sequence_enrollments;
    DELETE FROM sequences;
    DELETE FROM attachments;
    DELETE FROM sent_emails;
    DELETE FROM emails;
    DELETE FROM people;
    DELETE FROM newsletter_assets;
    DELETE FROM email_templates;
    DELETE FROM api_keys;
    DELETE FROM invitations;
    DELETE FROM app_settings;
    DELETE FROM oauth_consents;
    DELETE FROM oauth_access_tokens;
    DELETE FROM oauth_refresh_tokens;
    DELETE FROM oauth_client_resources;
    DELETE FROM oauth_client_assertions;
    DELETE FROM oauth_clients;
    DELETE FROM passkeys;
    DELETE FROM sessions;
    DELETE FROM accounts;
    DELETE FROM verifications;
    DELETE FROM jmap_blobs;
    DELETE FROM users;
    DELETE FROM jmap_changes;
  `);
}
