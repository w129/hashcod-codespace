import { sql, json, fail, mac, rate } from './core.ts';
import { files } from './files.ts';
import { sharedState } from './state.ts';
import { accessPeriod } from './period.ts';
import { tokenization } from './tokenization.ts';
import { review } from './review.ts';
import { editorIdentity } from './editor-identity.ts';
import { activePeriod } from './tokenization.ts';
import { subscription, requirePro, requireTools } from './subscription.ts';
import { policyConsent } from './consent.ts';
import { storageAdmin, storageUser } from './storage-quota.ts';
import { builder } from './builder.ts';
import { reviewPublic } from './builder-review.ts';
import { gatewayAllowed } from './gateway.ts';

// Shared file metadata is public; reads/deletions require the uploader code.
// Tokenization contacts use a separate private ledger and signed admin sessions.
Deno.serve(async (request: Request) => {
  try {
    if (!['GET', 'POST'].includes(request.method)) fail(405, 'Method not allowed.');
    const action = new URL(request.url).searchParams.get('action') || 'health';
    if (action === 'health') { await sql`select 1`; return json({ ok: true }); }
    // Only the platform's PHP may call the rest (X-Forwarded-For, the period and the trial caps are trusted from it); see gateway.ts.
    if (!gatewayAllowed(request.headers.get('x-hashcod-gateway'), (globalThis as any).Deno?.env?.get('HASHCOD_GATEWAY_SECRET'))) fail(403, 'Forbidden.');
    if (request.method === 'POST') await rate('request|' + await mac(request.headers.get('x-forwarded-for') || 'unknown'), 90);
    let body = {};
    if (request.method === 'POST') {
      if (Number(request.headers.get('content-length') || 0) > 2097152) fail(413, 'Request too large.');
      const raw = await request.text(); if (new TextEncoder().encode(raw).length > 2097152) fail(413, 'Request too large.');
      try { body = JSON.parse(raw); } catch { fail(400, 'Invalid JSON.'); }
    }
    if (['period.status', 'period.accept', 'period.free'].includes(action)) return await accessPeriod(action.slice(7), body, request);
    if (action.startsWith('subscription.')) {
      // Validate the signed identity even before first free entry.
      const status = await accessPeriod('status', body);
      const identity = await status.json();
      return await subscription(action.slice(13), identity.reference, body, request);
    }
    if (action.startsWith('tokenization.')) return await tokenization(action.slice(13), request, body);
    if (action === 'policy.consent') return await policyConsent(body);
    if (action === 'review.bridge') return await review(request, body);
    if (action === 'editor.identity') return await editorIdentity(request, body);
    if (action.startsWith('storage.')) {
      const sub = action.slice(8);
      if (sub === 'inspect' || sub === 'issue') {      // administrator (signed admin ticket): same identity check as subscription.issue
        const identity = await (await accessPeriod('status', body)).json();
        return await storageAdmin(sub, identity.reference, body);
      }
      return await storageUser(sub, await activePeriod((body as any).token), body, request);
    }
    if (action === 'review.view' || action === 'review.comment') return await reviewPublic(action, body, request);      // no account: the review link is the credential
    if (action.startsWith('builder.')) return await builder(action.slice(8), await activePeriod((body as any).token), body, request);      // open to free and Pro periods; the storage quota limits it
    let owner = '';
    if (action === 'state' || action === 'state.read' || (action.startsWith('files.') && action !== 'files.list')) { owner = await activePeriod((body as any).token); await requireTools(owner); }
    if (action === 'state' || action === 'state.read') return await sharedState(request, body, action === 'state.read');
    if (action.startsWith('files.')) return await files(action.slice(6), request, body, owner);
    fail(400, 'Unsupported action.');
  } catch (error: any) {
    return json({ ok: false, error: error.status ? error.message : 'Shared cloud is temporarily unavailable.', ...(error.code ? { code: error.code } : {}), ...(error.storage ? { storage: error.storage } : {}) }, error.status || 503);
  }
});
