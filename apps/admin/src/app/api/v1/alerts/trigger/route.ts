import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getTenantClient } from '@signflow/db';
import type { EmergencyAlertConfig } from '@signflow/types';
import { isSafeOrgSlug, isSafeId } from '@/lib/player-auth';
import { rateLimit } from '@/lib/rate-limit';
import { emitToOrg, emitToScreen } from '@/server/socket';
import { pushAlertAudio, stopAlertAudio } from '@/lib/audio-bridge';
import { resolveListEmails, sendEventEmail, getBaseUrl, getOrgName } from '@/lib/email-templates';
import { sendPushToOrg } from '@/lib/webpush';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  // Prevent the ?apiKey= query param from leaking via Referer on any redirects
  'Referrer-Policy': 'no-referrer',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

async function handleTrigger(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);

  // Parse body for POST (Axis units may send empty body; GET has no body)
  let body: {
    orgSlug?: string; templateId?: string;
    siteId?: string; screenIds?: string; recipientListIds?: string;
  } = {};
  if (req.method === 'POST') {
    try {
      const text = await req.text();
      if (text.trim()) {
        body = JSON.parse(text) as typeof body;
      }
    } catch {
      // ignore parse errors — treat as empty body
    }
  }

  // Query params take precedence over body
  const orgSlug = searchParams.get('orgSlug') ?? body.orgSlug ?? '';
  const templateId = searchParams.get('templateId') ?? body.templateId ?? '';

  if (!orgSlug || !templateId) {
    return NextResponse.json({ error: 'Missing orgSlug or templateId' }, { status: 400, headers: CORS });
  }

  if (!isSafeOrgSlug(orgSlug)) {
    return NextResponse.json({ error: 'Invalid orgSlug' }, { status: 400, headers: CORS });
  }

  if (!isSafeId(templateId)) {
    return NextResponse.json({ error: 'Invalid templateId' }, { status: 400, headers: CORS });
  }

  // Optional per-request targeting/recipient overrides — comma-separated ids.
  // All optional; when absent, behavior is identical to before this feature
  // existed (template's own targeting/recipients), so existing Axis device
  // configs keep working unchanged.
  const siteIdParam = searchParams.get('siteId') ?? body.siteId ?? '';
  const screenIdsParam = (searchParams.get('screenIds') ?? body.screenIds ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  const recipientListIdsParam = (searchParams.get('recipientListIds') ?? body.recipientListIds ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);

  if (siteIdParam && !isSafeId(siteIdParam)) {
    return NextResponse.json({ error: 'Invalid siteId' }, { status: 400, headers: CORS });
  }
  if (screenIdsParam.some((id) => !isSafeId(id))) {
    return NextResponse.json({ error: 'Invalid screenIds' }, { status: 400, headers: CORS });
  }
  if (recipientListIdsParam.some((id) => !isSafeId(id))) {
    return NextResponse.json({ error: 'Invalid recipientListIds' }, { status: 400, headers: CORS });
  }

  // Extract API key: Authorization header first, then query param
  const authHeader = req.headers.get('authorization');
  let rawKey: string | null = null;
  if (authHeader?.startsWith('Bearer ')) {
    rawKey = authHeader.slice(7).trim();
  }
  if (!rawKey) {
    rawKey = searchParams.get('apiKey');
  }
  if (!rawKey) {
    return NextResponse.json({ error: 'Missing API key' }, { status: 401, headers: CORS });
  }

  const db = getTenantClient(orgSlug);

  // Authenticate first — rate limit is keyed on the verified key id, not orgSlug,
  // so unauthenticated requests cannot exhaust a legitimate caller's quota.
  const keyHash = createHash('sha256').update(rawKey).digest('hex');
  const apiKey = await db.apiKey.findFirst({
    where: {
      keyHash,
      revokedAt: null,
      AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
    },
  });
  if (!apiKey) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS });
  }

  // A site-locked key must always specify siteId, and it must be in the
  // allowed list — otherwise the lock would be trivially bypassed by simply
  // omitting the param and falling back to the template's own (org-wide)
  // targeting. Unrestricted keys (allowedSiteIds empty) don't require this.
  if (apiKey.allowedSiteIds.length > 0) {
    if (!siteIdParam || !apiKey.allowedSiteIds.includes(siteIdParam)) {
      return NextResponse.json({ error: 'This API key is restricted to specific sites' }, { status: 403, headers: CORS });
    }
  }

  // Rate limit per verified key (not per org) to prevent key holders from starving each other
  const { success } = await rateLimit(`v1:alerts:trigger:${apiKey.id}`, 10, 60);
  if (!success) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: CORS });
  }

  // Fetch template
  const template = await db.alertTemplate.findUnique({ where: { id: templateId } });
  if (!template) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404, headers: CORS });
  }

  // Resolve target screen IDs — an explicit screenIds/siteId param overrides the
  // template's own targeting for this call; absent both, behavior is unchanged.
  let screenIds: string[] = [];
  if (screenIdsParam.length > 0) {
    if (siteIdParam) {
      // Defense in depth: even with a valid siteId, only accept screens that
      // actually belong to that site, so a caller can't smuggle in ids from
      // elsewhere in the org via screenIds alone.
      const screens = await db.screen.findMany({
        where: { id: { in: screenIdsParam }, groupId: siteIdParam },
        select: { id: true },
      });
      screenIds = screens.map((s) => s.id);
    } else {
      screenIds = screenIdsParam;
    }
  } else if (siteIdParam) {
    const screens = await db.screen.findMany({
      where: { groupId: siteIdParam },
      select: { id: true },
    });
    screenIds = screens.map((s) => s.id);
  } else if (template.targetType === 'ALL') {
    screenIds = [];
  } else if (template.targetType === 'GROUPS') {
    const screens = await db.screen.findMany({
      where: { groupId: { in: template.targetGroupIds } },
      select: { id: true },
    });
    screenIds = screens.map((s) => s.id);
  } else if (template.targetType === 'SCREENS') {
    screenIds = template.targetScreenIds;
  }

  // An empty screenIds array means "broadcast to every screen org-wide" everywhere
  // else in this codebase (template.targetType === 'ALL'). That's fine when it's
  // the template's own deliberate choice, but if the caller explicitly asked to
  // target a site/screen set and it resolved to nothing (mismatched ids, empty
  // site), silently reinterpreting that as "everyone" would defeat the entire
  // point of a site-locked key — fail loudly instead.
  if ((siteIdParam || screenIdsParam.length > 0) && screenIds.length === 0) {
    return NextResponse.json({ error: 'No matching screens for the given siteId/screenIds' }, { status: 400, headers: CORS });
  }

  const recipientListIds = recipientListIdsParam.length > 0 ? recipientListIdsParam : template.recipientListIds;

  // Fetch existing active alerts before the transaction so we know which screens to clear
  const existingActive = await db.emergencyAlert.findMany({ where: { isActive: true } });

  // Deactivate existing alerts and create the new one atomically
  const alert = await db.$transaction(async (tx) => {
    await tx.emergencyAlert.updateMany({ where: { isActive: true }, data: { isActive: false } });
    return tx.emergencyAlert.create({
      data: {
        title: template.title,
        message: template.message,
        backgroundColor: template.backgroundColor,
        textColor: template.textColor,
        severity: template.severity,
        soundUrl: template.soundUrl,
        soundRepeat: template.soundRepeat,
        templateId: template.id,
        screenIds,
        recipientListIds,
        isActive: true,
        expiresAt: template.autoExpireMinutes
          ? new Date(Date.now() + template.autoExpireMinutes * 60_000)
          : undefined,
        createdBy: apiKey.id,
      },
    });
  });

  // Transaction succeeded — emit alert:clear to screens that had an active alert
  for (const existing of existingActive) {
    if (existing.screenIds.length === 0) {
      emitToOrg(orgSlug, 'alert:clear');
    } else {
      existing.screenIds.forEach((id) => emitToScreen(orgSlug, id, 'alert:clear'));
    }
    stopAlertAudio(existing.id);
  }

  // Emit socket event for the new alert
  const payload: EmergencyAlertConfig = {
    id: alert.id,
    title: alert.title,
    message: alert.message,
    backgroundColor: alert.backgroundColor,
    textColor: alert.textColor,
    screenIds: alert.screenIds,
    isActive: true,
    severity: alert.severity as EmergencyAlertConfig['severity'],
    expiresAt: alert.expiresAt?.toISOString(),
    soundUrl: alert.soundUrl ?? undefined,
    soundRepeat: alert.soundRepeat,
  };

  if (screenIds.length === 0) {
    emitToOrg(orgSlug, 'alert:emergency', payload);
  } else {
    alert.screenIds.forEach((id) => emitToScreen(orgSlug, id, 'alert:emergency', payload));
  }
  void pushAlertAudio(db, alert.id, alert.screenIds, alert.soundUrl, alert.soundRepeat);

  // Email the alert to the template's recipient lists (fire-and-forget).
  void (async () => {
    const [recipients, orgName] = await Promise.all([
      resolveListEmails(db, alert.recipientListIds),
      getOrgName(orgSlug),
    ]);
    await sendEventEmail(db, 'ALERT_TRIGGERED', {
      alertTitle: alert.title,
      alertMessage: alert.message,
      severity: alert.severity,
      triggeredAt: alert.createdAt.toLocaleString('en-GB'),
      screens: alert.screenIds.length === 0 ? 'All screens' : `${alert.screenIds.length} screen(s)`,
      orgName,
      alertLink: `${getBaseUrl()}/alerts`,
    }, recipients);
  })().catch((err) => console.error('[email] ALERT_TRIGGERED dispatch failed:', err));

  void sendPushToOrg(orgSlug, 'ALERT_TRIGGERED', {
    title: `[${alert.severity}] ${alert.title}`,
    body: alert.message,
    url: `${getBaseUrl()}/alerts`,
  });

  // Update lastUsedAt
  await db.apiKey.update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } });

  return NextResponse.json({ ok: true, alertId: alert.id }, { headers: CORS });
}

// Both GET and POST are supported: GET for browser testing and Axis IO units
// configured with GET; POST for standard API clients and Axis units using POST.
export const GET = handleTrigger;
export const POST = handleTrigger;
