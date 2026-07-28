import { NextRequest, NextResponse } from 'next/server';
import { getTenantClient } from '@signflow/db';
import type { HeartbeatRequest } from '@signflow/types';
import { verifyAndSyncPlayerToken, isSafeOrgSlug, isSafeId } from '@/lib/player-auth';
import { resolveListEmails, sendEventEmail } from '@/lib/email-templates';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}
import { rateLimit } from '@/lib/rate-limit';

export async function POST(req: NextRequest) {
  const body: HeartbeatRequest = await req.json();
  if (!body.screenId || !body.orgSlug) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  }
  if (!isSafeOrgSlug(body.orgSlug) || !isSafeId(body.screenId)) {
    return NextResponse.json({ error: 'Invalid params' }, { status: 400 });
  }
  const db = getTenantClient(body.orgSlug);
  if (!(await verifyAndSyncPlayerToken(db, body.screenId, body.orgSlug, req.headers.get('authorization')))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Rate-limit per authenticated principal (orgSlug:screenId) — not IP, which is spoofable via XFF
  const { success } = await rateLimit(`heartbeat:${body.orgSlug}:${body.screenId}`, 4, 60);
  if (!success) return NextResponse.json({ error: 'Rate limited' }, { status: 429 });

  // Read prior state before overwriting it, so a genuine offline->online
  // transition can be distinguished from a routine already-online heartbeat.
  const prior = await db.screen.findUnique({
    where: { id: body.screenId },
    select: {
      isOnline: true,
      lastHeartbeat: true,
      name: true,
      group: { select: { name: true, location: true } },
    },
  });

  await db.screen.update({
    where: { id: body.screenId },
    data: {
      isOnline: true,
      lastHeartbeat: new Date(),
      currentPlaylistId: body.playlistId ?? undefined,
    },
  });

  await db.screenHeartbeat.create({
    data: {
      screenId: body.screenId,
      playlistId: body.playlistId,
      contentId: body.contentId,
    },
  });

  // Email the org that a previously-offline screen has come back — but not on
  // a screen's very first-ever heartbeat (isOnline defaults to false, and it
  // has no prior lastHeartbeat yet, so it was never actually "reconnected"
  // from anything; SCREEN_REGISTERED already covers first pairing).
  // Fire-and-forget: this route is latency-sensitive, must not delay the response.
  if (prior && prior.isOnline === false && prior.lastHeartbeat !== null) {
    const location = prior.group ? (prior.group.location || prior.group.name) : '—';
    void (async () => {
      const tpl = await db.emailTemplate.findUnique({
        where: { event: 'SCREEN_RECONNECTED' },
        select: { recipientListIds: true },
      });
      const recipients = await resolveListEmails(db, tpl?.recipientListIds ?? []);
      await sendEventEmail(db, 'SCREEN_RECONNECTED', {
        screenName: prior.name,
        location,
        reconnectedAt: new Date().toLocaleString('en-GB'),
      }, recipients);
    })().catch((err) => console.error('[email] SCREEN_RECONNECTED dispatch failed:', err));
  }

  return NextResponse.json({ ok: true });
}
