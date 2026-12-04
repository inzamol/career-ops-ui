// @ts-check
// Contacts & Network plugin entrypoint.
// Local-first CRM and outreach helper backed by {dataRoot}/data/contacts.tsv.
// Does not source external job postings or send messages automatically.
import { countConnections, readContacts } from './_store.mjs';

export default {
  async ingest(ctx) {
    const contacts = readContacts(ctx.dataRoot);
    const { hasConnectionsFile, connectionsCount } = countConnections(ctx.dataRoot);
    ctx.log(
      `contacts: ${contacts.length} saved contact(s) in data/contacts.tsv` +
        (hasConnectionsFile ? `; ${connectionsCount} LinkedIn Connections.csv row(s) detected` : '') +
        '. Manage via: node plugins/contacts/cli.mjs --help',
    );
    return [];
  },

  async export(snapshot, ctx) {
    const contacts = readContacts(ctx.dataRoot);
    const byCompany = new Map();
    for (const c of contacts) {
      const key = c.company.toLowerCase();
      if (!byCompany.has(key)) byCompany.set(key, []);
      byCompany.get(key).push(c);
    }

    const apps = Array.isArray(snapshot?.applications) ? snapshot.applications : [];
    const matches = [];
    for (const app of apps) {
      const key = String(app?.company ?? '').trim().toLowerCase();
      if (!key) continue;
      const teamContacts = byCompany.get(key);
      if (teamContacts && teamContacts.length > 0) {
        matches.push({
          num: app.num,
          company: app.company,
          role: app.role,
          status: app.status,
          contacts: teamContacts.map((c) => ({ id: c.id, name: c.name, role: c.role, status: c.status })),
        });
      }
    }

    ctx.log(
      `contacts export${ctx.dryRun ? ' (dry-run)' : ''}: ${matches.length} tracker application(s) match saved contacts in data/contacts.tsv.`,
    );
    return { pushed: matches.length, matches };
  },
};
