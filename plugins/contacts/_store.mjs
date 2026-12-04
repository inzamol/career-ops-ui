// @ts-check
// Local-first contact & referral CRM helpers backed by data/contacts.tsv.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const HEADER = 'Name\tCompany\tRole\tSource\tLinkedIn\tEmail\tNotes\tStatus';
export const VALID_STATUSES = ['identified', 'contacted', 'replied', 'referral'];
const VALID_STATUS_SET = new Set(VALID_STATUSES);

/** Strip tabs and newlines so TSV cells cannot inject columns or rows. */
export function sanitizeCell(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\t\r\n]+/g, ' ').trim();
  return cleaned || fallback;
}

/** Resolve the user data root honoring CAREER_OPS_ROOT, CAREER_OPS_DATA_DIR, or .career-ops-data. */
export function resolveContactsRoot(codeRoot, env = process.env) {
  const fromEnv = env.CAREER_OPS_ROOT || env.CAREER_OPS_DATA_DIR;
  if (fromEnv && String(fromEnv).trim()) {
    return path.resolve(codeRoot, String(fromEnv).trim());
  }
  try {
    const marker = fs.readFileSync(path.join(codeRoot, '.career-ops-data'), 'utf8').trim();
    if (marker) return path.resolve(codeRoot, marker);
  } catch {
    // no marker
  }
  return codeRoot;
}

function realDir(directory) {
  try {
    return fs.realpathSync.native(directory);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      const parent = path.dirname(directory);
      const name = path.basename(directory);
      if (parent === directory || name === '..') throw err;
      return path.join(realDir(parent), name);
    }
    throw err;
  }
}

export function resolveWriteTarget(file) {
  let target = file;
  for (let hops = 0; hops < 40; hops++) {
    const parent = realDir(path.dirname(target));
    target = path.join(parent, path.basename(target));
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') return target;
      throw err;
    }
    if (!stat.isSymbolicLink()) return target;
    const link = fs.readlinkSync(target);
    target = path.isAbsolute(link) ? link : `${parent}${path.sep}${link}`;
  }
  throw new Error(`${file}: too many levels of symbolic links`);
}

export function atomicWrite(file, content) {
  const target = resolveWriteTarget(file);
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // keep original error
    }
    throw err;
  }
}

export function contactsFilePath(root) {
  return path.join(root, 'data', 'contacts.tsv');
}

export function readContacts(root) {
  const file = contactsFilePath(root);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') return [];
    throw err;
  }

  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const contacts = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split('\t');
    if (parts.length < 2) continue;
    const rawStatus = (parts[7] ?? '').trim();
    contacts.push({
      id: `c-${i}`,
      name: (parts[0] ?? '').trim(),
      company: (parts[1] ?? '').trim(),
      role: (parts[2] ?? '').trim(),
      source: (parts[3] ?? '').trim() || 'direct',
      linkedin: (parts[4] ?? '').trim(),
      email: (parts[5] ?? '').trim(),
      notes: (parts[6] ?? '').trim(),
      status: VALID_STATUS_SET.has(rawStatus) ? rawStatus : 'identified',
    });
  }
  return contacts;
}

export function countConnections(root) {
  const csv = path.join(root, 'data', 'Connections.csv');
  try {
    const lines = fs.readFileSync(csv, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
    return { hasConnectionsFile: true, connectionsCount: Math.max(0, lines.length - 1) };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return { hasConnectionsFile: false, connectionsCount: 0 };
    }
    throw err;
  }
}

function serializeContacts(contacts) {
  const rows = [
    HEADER,
    ...contacts.map((c) =>
      [
        sanitizeCell(c.name),
        sanitizeCell(c.company),
        sanitizeCell(c.role),
        sanitizeCell(c.source, 'direct'),
        sanitizeCell(c.linkedin),
        sanitizeCell(c.email),
        sanitizeCell(c.notes),
        VALID_STATUS_SET.has(c.status) ? c.status : 'identified',
      ].join('\t'),
    ),
  ];
  return rows.join('\n') + '\n';
}

export function addContact(root, input) {
  const name = sanitizeCell(input?.name);
  const company = sanitizeCell(input?.company);
  if (!name || !company) {
    throw new Error('Name and company are required');
  }

  let status = 'identified';
  if (input?.status !== undefined && input?.status !== null && String(input.status).trim() !== '') {
    const candidate = sanitizeCell(String(input.status));
    if (!VALID_STATUS_SET.has(candidate)) {
      throw new Error(`Invalid status "${candidate}". Must be one of: ${VALID_STATUSES.join(', ')}`);
    }
    status = candidate;
  }

  const existing = readContacts(root);
  const contact = {
    id: `c-${existing.length + 1}`,
    name,
    company,
    role: sanitizeCell(input?.role),
    source: sanitizeCell(input?.source, 'direct'),
    linkedin: sanitizeCell(input?.linkedin),
    email: sanitizeCell(input?.email),
    notes: sanitizeCell(input?.notes),
    status,
  };

  atomicWrite(contactsFilePath(root), serializeContacts([...existing, contact]));
  return contact;
}

function findContactIndex(contacts, id) {
  const clean = String(id ?? '').trim();
  const match = clean.match(/^c-(\d+)$/i) || clean.match(/^(\d+)$/);
  if (!match) return -1;
  const idx = Number(match[1]) - 1;
  return Number.isInteger(idx) && idx >= 0 && idx < contacts.length ? idx : -1;
}

export function updateContactStatus(root, id, nextStatus) {
  const cleanStatus = sanitizeCell(nextStatus);
  if (!VALID_STATUS_SET.has(cleanStatus)) {
    throw new Error(`Invalid status "${cleanStatus}". Must be one of: ${VALID_STATUSES.join(', ')}`);
  }
  const contacts = readContacts(root);
  const idx = findContactIndex(contacts, id);
  if (idx < 0) {
    throw new Error(`Contact not found: ${id}`);
  }
  contacts[idx] = { ...contacts[idx], status: cleanStatus };
  atomicWrite(contactsFilePath(root), serializeContacts(contacts));
  return contacts[idx];
}

export function removeContact(root, id) {
  const contacts = readContacts(root);
  const idx = findContactIndex(contacts, id);
  if (idx < 0) {
    throw new Error(`Contact not found: ${id}`);
  }
  const [removed] = contacts.splice(idx, 1);
  atomicWrite(contactsFilePath(root), serializeContacts(contacts));
  return removed;
}

/** Draft an outreach template for human review and manual sending. Never fabricates claims. */
export function draftOutreach(contact, targetRole = '') {
  const firstName = sanitizeCell(contact?.name).split(/\s+/)[0] || 'there';
  const company = sanitizeCell(contact?.company) || 'your team';
  const roleLine = sanitizeCell(targetRole)
    ? `regarding the ${sanitizeCell(targetRole)} role`
    : 'to connect';

  const message =
    `Hi ${firstName},\n\n` +
    `I noticed your work at ${company}` +
    (sanitizeCell(contact?.role) ? ` (${sanitizeCell(contact.role)})` : '') +
    ` and wanted to reach out ${roleLine}.\n\n` +
    `[Add one grounded detail from your cv.md that relates directly to ${company}'s stack or domain.]\n\n` +
    `If you have a moment for a quick question about the team's priorities, I'd really appreciate it.\n`;

  return {
    contactId: contact?.id ?? '',
    to: contact?.name ?? '',
    company,
    humanReviewRequired: true,
    draft: message,
  };
}
