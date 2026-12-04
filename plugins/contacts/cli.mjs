#!/usr/bin/env node
// @ts-check
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VALID_STATUSES,
  addContact,
  countConnections,
  draftOutreach,
  readContacts,
  removeContact,
  resolveContactsRoot,
  updateContactStatus,
} from './_store.mjs';

const USAGE = `Usage: node plugins/contacts/cli.mjs <command> [options]

Commands:
  list    [--company <name>] [--status <status>] [--json]
  add     --name <name> --company <company> [--role <role>] [--source <source>] [--linkedin <url>] [--email <email>] [--notes <notes>] [--status <status>] [--json]
  status  --id <c-N|N> --status <${VALID_STATUSES.join('|')}> [--json]
  remove  --id <c-N|N> [--json]
  draft   --id <c-N|N> [--role <role>] [--json]

Options:
  --help, -h   Show this help message`;

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--json') {
      flags.json = true;
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new Error(`Missing value for --${key}`);
        }
        flags[key] = next;
        i++;
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unrecognized flag: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { command: positional[0] || '', positional, flags };
}

function main(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  const { command, flags } = parsed;
  if (flags.help || !command) {
    console.log(USAGE);
    if (!flags.help && !command) process.exitCode = 1;
    return;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const codeRoot = path.resolve(here, '..', '..');
  const root = resolveContactsRoot(codeRoot, process.env);

  try {
    if (command === 'list') {
      let contacts = readContacts(root);
      if (flags.company) {
        const needle = String(flags.company).trim().toLowerCase();
        contacts = contacts.filter((c) => c.company.toLowerCase().includes(needle));
      }
      if (flags.status) {
        const want = String(flags.status).trim().toLowerCase();
        contacts = contacts.filter((c) => c.status.toLowerCase() === want);
      }
      const conn = countConnections(root);
      if (flags.json) {
        console.log(JSON.stringify({ contacts, ...conn }, null, 2));
      } else if (contacts.length === 0) {
        console.log('No contacts saved yet.');
      } else {
        for (const c of contacts) {
          console.log(`${c.id}  ${c.name}  [${c.company}${c.role ? ` — ${c.role}` : ''}]  (${c.status})`);
        }
      }
      return;
    }

    if (command === 'add') {
      const contact = addContact(root, {
        name: flags.name,
        company: flags.company,
        role: flags.role,
        source: flags.source,
        linkedin: flags.linkedin,
        email: flags.email,
        notes: flags.notes,
        status: flags.status,
      });
      if (flags.json) console.log(JSON.stringify({ ok: true, contact }, null, 2));
      else console.log(`Added ${contact.id}: ${contact.name} at ${contact.company} (${contact.status})`);
      return;
    }

    if (command === 'status') {
      if (!flags.id || !flags.status) {
        throw new Error('status requires --id and --status');
      }
      const contact = updateContactStatus(root, flags.id, flags.status);
      if (flags.json) console.log(JSON.stringify({ ok: true, contact }, null, 2));
      else console.log(`Updated ${contact.id}: ${contact.status}`);
      return;
    }

    if (command === 'remove') {
      if (!flags.id) throw new Error('remove requires --id');
      const removed = removeContact(root, flags.id);
      if (flags.json) console.log(JSON.stringify({ ok: true, removed }, null, 2));
      else console.log(`Removed ${removed.id}: ${removed.name}`);
      return;
    }

    if (command === 'draft') {
      if (!flags.id) throw new Error('draft requires --id');
      const contacts = readContacts(root);
      const cleanId = String(flags.id).trim();
      const target = contacts.find((c) => c.id === cleanId || c.id === `c-${cleanId}`);
      if (!target) throw new Error(`Contact not found: ${flags.id}`);
      const out = draftOutreach(target, flags.role || '');
      if (flags.json) console.log(JSON.stringify(out, null, 2));
      else console.log(out.draft);
      return;
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
