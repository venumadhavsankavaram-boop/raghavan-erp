// Certificate requests: a parent asks the school for a certificate for their own child; the office issues it the usual way
// (Students > More actions > Certificates) and then marks the request Ready. The parent collects it from the office.
// Pure rules, no database, so they can be tested on their own. Nothing here issues a certificate or touches fees.

export const CERT_TYPES = ['Study', 'Transfer', 'Character', 'Migration'];
export const TYPE_LABEL = { Study: 'Study / Bonafide Certificate', Transfer: 'Transfer Certificate (TC)', Character: 'Character Certificate', Migration: 'Migration Certificate' };
export const MAX_PURPOSE = 300;
export const MAX_PENDING = 5;   // requests waiting at once per child, so the office list cannot be flooded

export function settingsFrom(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const types = Array.isArray(s.types) ? CERT_TYPES.filter(t => s.types.includes(t)) : CERT_TYPES.slice();
  return { enabled: s.enabled === true, types };   // OFF until the Admin switches it on
}

// existing = this child's requests [{type, status}]. Returns { error, status } or { request }.
export function checkNewRequest(body, settings, existing) {
  const set = settingsFrom(settings);
  if (!set.enabled) return { status: 403, error: 'Certificate requests are switched off by the school. Please contact the school office.' };
  const b = body || {};
  const type = String(b.type || '').trim();
  if (!CERT_TYPES.includes(type)) return { status: 400, error: 'Please choose which certificate you need.' };
  if (!set.types.includes(type)) return { status: 403, error: TYPE_LABEL[type] + ' cannot be requested here. Please contact the school office.' };
  const purpose = String(b.purpose || '').trim();
  if (purpose.length < 3) return { status: 400, error: 'Please write what the certificate is needed for.' };
  if (purpose.length > MAX_PURPOSE) return { status: 400, error: 'Please keep it under ' + MAX_PURPOSE + ' letters.' };
  const live = (existing || []).filter(r => r && (r.status === 'Pending' || r.status === 'Ready'));
  if (live.some(r => r.type === type)) return { status: 409, error: 'You already have a ' + TYPE_LABEL[type] + ' request open. Please wait for the school to reply or collect it.' };
  if (live.filter(r => r.status === 'Pending').length >= MAX_PENDING) return { status: 429, error: 'Too many requests are waiting for an answer. Please wait for the school to reply.' };
  return { request: { type, purpose } };
}

// override = the role's Roles & Permissions ticks for 'inbox_certificates' (undefined = never customised).
// Admin and Principal handle requests by default; any other staff role only if the Admin ticks it.
export function certAccess({ role, override }) {
  if (role === 'Admin') return { scope: 'all', canProcess: true };
  if (role === 'Student' || role === 'Parent') return { scope: 'none', canProcess: false };
  const hasOv = override && typeof override === 'object';
  const view = hasOv ? !!override.view : role === 'Principal';
  const proc = hasOv ? !!override.approve : role === 'Principal';
  return view ? { scope: 'all', canProcess: proc } : { scope: 'none', canProcess: false };
}

// decision: 'Ready' | 'Decline' | 'Collected'. issued = does an issued certificate of this type exist for this child dated after the request?
// Returns { error, status } or { status: 'Ready' | 'Declined' | 'Collected' }.
export function checkDecision(access, req, decision, text, issued) {
  if (!access.canProcess) return { status: 403, error: 'Your login is not allowed to handle certificate requests. The Admin can allow it in Roles & Permissions.' };
  if (access.scope !== 'all') return { status: 403, error: 'Not available for your login.' };
  if (decision === 'Collected') {
    if (req.status !== 'Ready') return { status: 409, error: 'Only a request that is Ready can be marked collected.' };
    return { status: 'Collected' };
  }
  if (decision !== 'Ready' && decision !== 'Decline') return { status: 400, error: 'Choose Ready or Decline.' };
  if (req.status !== 'Pending') return { status: 409, error: 'This request was already ' + String(req.status).toLowerCase() + '.' };
  if (decision === 'Decline') {
    if (String(text || '').trim().length < 3) return { status: 400, error: 'Please write a short reason, so the parent knows why.' };
    return { status: 'Declined' };
  }
  // A request is only "Ready" once the certificate really exists in the school's issued-certificates register,
  // so the parent is never told "collect it" for a certificate nobody issued.
  if (!issued) return { status: 409, error: 'Please issue this certificate first (Students > More actions > Certificates), then mark the request Ready.' };
  return { status: 'Ready' };
}

export function checkCancel(req, userId) {
  if (!req || req.requestedBy !== userId) return { status: 403, error: 'You can only withdraw your own requests.' };
  if (req.status !== 'Pending') return { status: 409, error: 'This request was already ' + String(req.status).toLowerCase() + ', so it cannot be withdrawn.' };
  return { ok: true };
}
