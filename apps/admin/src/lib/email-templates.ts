import { publicClient, type TenantPrismaClient } from '@signflow/db';
import { buildSmtpConfig, sendEmail, type SmtpConfig } from './email';
import {
  EMAIL_EVENT_MAP,
  renderTemplate,
  type EmailEvent,
} from './email-events';

// Base URL for building dashboard/action links in emails — same env vars used
// for the invite link (apps/admin/src/server/trpc/routers/users.ts).
export function getBaseUrl(): string {
  return process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? '';
}

// Looks up an org's display name from its slug, for the {{orgName}} placeholder
// available across event emails. Falls back to the slug itself if not found,
// so a lookup miss never blanks the placeholder entirely.
export async function getOrgName(orgSlug: string): Promise<string> {
  const org = await publicClient.organization.findUnique({
    where: { slug: orgSlug },
    select: { name: true },
  });
  return org?.name ?? orgSlug;
}

// Loads SMTP config from environment variables — one hardcoded server for the
// whole deployment, no longer per-org/DB-configurable via the settings UI.
// Returns null when SMTP is not configured, so callers can no-op silently.
export function loadSmtpConfig(): SmtpConfig | null {
  return buildSmtpConfig({
    smtp_host:       process.env.SMTP_HOST ?? '',
    smtp_port:       process.env.SMTP_PORT ?? '587',
    smtp_secure:     process.env.SMTP_SECURE ?? 'false',
    smtp_user:       process.env.SMTP_USER ?? '',
    smtp_password:   process.env.SMTP_PASSWORD ?? '',
    smtp_from_email: process.env.SMTP_FROM_EMAIL ?? '',
    smtp_from_name:  process.env.SMTP_FROM_NAME ?? 'SignFlow',
  });
}

// Deduped union of every email address across the given recipient lists. Unknown
// or deleted list ids are simply skipped.
export async function resolveListEmails(
  db: TenantPrismaClient,
  listIds: string[] | null | undefined
): Promise<string[]> {
  if (!listIds || listIds.length === 0) return [];
  const lists = await db.recipientList.findMany({
    where: { id: { in: listIds } },
    select: { emails: true },
  });
  const all = lists.flatMap((l) => l.emails).map((e) => e.trim()).filter(Boolean);
  return [...new Set(all)];
}

interface TemplateContent {
  enabled: boolean;
  subject: string;
  bodyHtml: string;
}

// Returns the stored template for an event, falling back to the built-in default
// (enabled) when no row has been created yet. Does not persist — seeding happens
// on the settings screen via emailTemplates.getAll.
async function getTemplateContent(
  db: TenantPrismaClient,
  event: EmailEvent
): Promise<TemplateContent> {
  const row = await db.emailTemplate.findUnique({ where: { event } });
  if (row) return { enabled: row.enabled, subject: row.subject, bodyHtml: row.bodyHtml };
  const def = EMAIL_EVENT_MAP[event];
  return { enabled: true, subject: def.defaultSubject, bodyHtml: def.defaultBodyHtml };
}

// Renders and sends a templated event email. Best-effort: returns silently (never
// throws) when there are no recipients, the template is disabled, or SMTP is not
// configured, and logs — but does not surface — any send failure so the calling
// action (invite, alert, offline-mark) is never blocked by email. Every exit path
// (including the silent no-ops) logs a one-line reason so a "why didn't this
// email arrive" investigation doesn't have to guess between "skipped" and "sent".
export async function sendEventEmail(
  db: TenantPrismaClient,
  event: EmailEvent,
  vars: Record<string, string>,
  recipients: string[]
): Promise<void> {
  try {
    const to = [...new Set(recipients.map((r) => r.trim()).filter(Boolean))];
    if (to.length === 0) {
      console.log(`[email] ${event} skipped: no recipients (${recipients.length} passed in)`);
      return;
    }

    const tpl = await getTemplateContent(db, event);
    if (!tpl.enabled) {
      console.log(`[email] ${event} skipped: template disabled`);
      return;
    }

    const config = loadSmtpConfig();
    if (!config) {
      console.log(`[email] ${event} skipped: SMTP not configured`);
      return;
    }

    const subject = renderTemplate(tpl.subject, vars, { escape: false });
    const html = renderTemplate(tpl.bodyHtml, vars, { escape: true });
    await sendEmail(config, to, subject, html);
    console.log(`[email] ${event} sent to ${to.length} recipient(s)`);
  } catch (err) {
    console.error(`[email] ${event} send failed:`, err);
  }
}
