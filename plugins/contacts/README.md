# contacts (`career-ops` bundled plugin)

Local-first contact, recruiter, and referral CRM for [career-ops](https://github.com/career-ops-hq/career-ops), kept out of the core web app per `CONTRIBUTING.md` ("What belongs in core") and `docs/PLUGINS.md`.

## What it does

- Stores recruiter, hiring-manager, and referral contacts in `{DATA_ROOT}/data/contacts.tsv` via atomic TSV writes.
- Reports counts from a user-exported `{DATA_ROOT}/data/Connections.csv` if present (never scrapes or logs into LinkedIn).
- Matches saved contacts against your tracker applications via `node plugins.mjs run contacts export`.
- Prints editable outreach drafts (`humanInTheLoop: true`) without ever sending emails or messages automatically.

## Usage

```bash
# CLI
node plugins/contacts/cli.mjs --help
node plugins/contacts/cli.mjs add --name "Alex Example" --company "Acme" --role "Engineering Manager"
node plugins/contacts/cli.mjs list --json
node plugins/contacts/cli.mjs status --id c-1 --status contacted
node plugins/contacts/cli.mjs draft --id c-1 --role "Staff Engineer"

# Plugin hooks
node plugins.mjs enable contacts --confirm
node plugins.mjs run contacts
node plugins.mjs run contacts export --dry-run
```

## License

MIT
