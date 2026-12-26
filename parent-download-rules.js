// Parent downloads (receipt copy / marks-card copy) - pure rules, no database.
// A parent login may only ever download its OWN child's papers, only while the Admin switch is ON, only for real
// records (a receipt with at least one live line, an exam that has marks for the child), and every copy carries a
// code the office can look up later: the code names the kind, the record and the child, so a doctored copy shows up.

export const KINDS = ['receipt', 'marks'];
export const DAILY_LIMIT = 40;          // copies per login per day - far above real use, stops scripts
export const REF_MAX = 120;

export function settingsFrom(v) {
  const o = (v && typeof v === 'object') ? v : {};
  return { receipt: o.receipt !== false, marks: o.marks !== false };   // both ON until the Admin switches one off
}

// rows: payment rows of the receipt number {student_id, voided}; examRows: result rows {student_id} for that exam
export function checkIssue({ role, kind, ref, linkedStudentId, settings, receiptRows, examHasResultsForStudent, issuedToday }) {
  if (role !== 'Parent' && role !== 'Student') return { status: 403, error: 'Only a Student/Parent login can download its own copy.' };
  if (!KINDS.includes(kind)) return { status: 400, error: 'Unknown kind of download.' };
  const r = typeof ref === 'string' ? ref.trim() : '';
  if (!r || r.length > REF_MAX) return { status: 400, error: 'Missing or invalid reference.' };
  if (!linkedStudentId) return { status: 400, error: 'This login is not linked to a student record yet - ask your Admin.' };
  const st = settingsFrom(settings);
  if (!st[kind]) return { status: 403, error: kind === 'receipt' ? 'Downloading receipts is switched off by the school.' : 'Downloading marks cards is switched off by the school.' };
  if ((Number(issuedToday) || 0) >= DAILY_LIMIT) return { status: 429, error: 'Too many downloads today. Please try again tomorrow.' };
  if (kind === 'receipt') {
    const rows = Array.isArray(receiptRows) ? receiptRows : [];
    if (!rows.length || rows.some(x => String(x.student_id) !== String(linkedStudentId))) return { status: 404, error: 'Receipt not found for this student.' };
    if (!rows.some(x => !x.voided)) return { status: 409, error: 'This receipt was cancelled by the school, so it cannot be downloaded.' };
  } else if (!examHasResultsForStudent) {
    return { status: 404, error: 'No marks are published for this exam yet.' };
  }
  return { ok: true, kind, ref: r };
}

export function codeText(id, check) {
  return 'DL-' + String(id).toUpperCase() + '-' + String(check).toUpperCase();
}
export function parseCode(text) {
  const m = /^DL-([0-9A-F]{8})-([0-9A-F]{6})$/i.exec(String(text || '').trim());
  return m ? { id: m[1].toUpperCase(), check: m[2].toUpperCase() } : null;
}
