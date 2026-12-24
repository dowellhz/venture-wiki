# <img src="assets/site-icon.png" width="36" height="36" alt="" align="absmiddle"> VentureWiki

[简体中文](README.md) · **English** · [Quick start](#quick-start) · [Screenshots](#screenshots) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)

VentureWiki is a local-first AI research wiki for investors. Start with a document, a news article or a company name. Build company profiles and industry reports, track funding rounds across Chinese and English sources, and trace each finding back to its evidence.

For example, when a funding announcement appears, you can check which company raised the round, open the cited article and compare the latest profile with an earlier version. If the evidence conflicts, the draft and its review history remain available for follow-up.

The application interface and most technical guides are in Chinese. This guide covers local installation, research services, development and testing in English.

## What you can do

| Task | How VentureWiki helps |
| --- | --- |
| Research a company | Connect founders, products, financing history, risks and sources in a versioned profile. |
| Monitor funding | Follow separate Chinese and overseas feeds, inspect candidates and compile weekly summaries. |
| Review an industry | Organize research reports, academic papers and prospectuses alongside related companies. |
| Ask a question | Search entries and source passages with PostgreSQL and pgvector, or connect Feishu for team Q&A. |
| Check a claim | Inspect citations, quality checks, warnings and previous versions before correcting an entry. |

## Quick start

Use Docker with Compose v2. If you already have the source, start in the project root and skip the first two commands.

```sh
git clone https://github.com/dowellhz/venture-wiki.git
cd venture-wiki
docker compose up -d --build --wait
docker compose exec wiki cat /var/lib/wiki/initial-admin-password
```

Open <http://127.0.0.1:1234> and sign in as `admin`. The last command prints a randomly generated password. Run it in a private terminal and change the password after signing in. The file retains the initial password only. Restarting the application preserves your account.

Compose starts the web application and PostgreSQL 16 with pgvector, applies migrations and checks the schema. You can sign in and browse the empty directories without model credentials. To check the running instance, visit [the health endpoint](http://127.0.0.1:1234/api/health).

- If port 1234 is busy, run `WIKI_LOCAL_PORT=8123 docker compose up -d --build --wait` and open <http://127.0.0.1:8123>.
- Run `docker compose down` to stop the stack and keep the data. Adding `-v` removes the data and credential volumes.
- The database stays on the Compose network. The local stack uses its own settings and volumes. Configure models, search, connectors and workers separately.

## Screenshots

These screenshots show an earlier version with its original branding. A fresh installation starts without the data shown here.

### Chinese company directory

![Filter companies by funding stage and investment sector](docs/images/company-directory.png)

### Overseas company directory

![Browse overseas companies, funding stages and profiles](docs/images/overseas-directory.png)

### Industry research

![Browse research reports, papers and prospectus analyses](docs/images/industry-directory.png)

## How research becomes an entry

1. Ingest a document, URL or research request. The system records source references and extracts relevant material.
2. Research services collect supporting evidence and generate a structured draft. Search snippets serve as leads. Check the underlying sources for publishable claims.
3. Quality checks and fact audits flag issues. Targeted repairs reuse the existing draft and evidence. Entries that pass the publication checks can publish automatically with non-blocking warnings attached.
4. Unresolved high-risk conflicts, ambiguous identities or an unavailable audit service can require human review. Inspect the saved draft, sources and failure reason before retrying.
5. Published entries retain versions and citations. Search and Q&A can retrieve the underlying source passages.

## Develop from source

Use Node.js 24, npm and PostgreSQL 16 or 17. Install [pgvector](https://github.com/pgvector/pgvector#installation) for the matching PostgreSQL version. The migration account needs permission to enable the extension, or a database administrator can enable it in advance.

### Prepare a local database

From the project root, install dependencies and create a dedicated database. Skip `createdb` if you already have an empty database for this project.

```sh
npm ci
cp -n .env.example .env
createdb enterprise_wiki
psql -d enterprise_wiki -c "SELECT name, default_version FROM pg_available_extensions WHERE name = 'vector';"
```

The query should return one row. Set `DATABASE_URL` in your private `.env` file to point to that database. The [environment template](.env.example) uses the local database name `enterprise_wiki`. Set `WIKI_ENV_FILE` to load a different file. Exported variables take precedence.

### Apply migrations and create an administrator

```sh
npm run postgres:migrate
npm run postgres:migrate:apply
npm run postgres:migrate:verify
```

These commands preview the plan, apply the migrations and verify the schema. On a new database, initialize the administrator once. The Bash prompt hides the password and sends it over standard input.

```sh
bash -c 'read -rs -p "Admin password: " pw && echo && printf "%s\n" "$pw" | npm run admin:init'
npm start
```

Sign in as `admin` at <http://127.0.0.1:1234>. Initialization refuses a database that already has users or sessions. On subsequent runs, use `npm start`.

## Configure research and funding feeds

Choose a model in your local settings or environment. The [configuration layer](shared/runtime-config.js) supports hosted providers and local OpenAI-compatible services. A remote model or search provider receives the inputs sent to it. Review those settings before processing confidential documents.

Chinese company research uses a dedicated Chromium Search service. Overseas discovery queries English Bing directly with `ensearch=1`. The overseas feed covers companies beyond the United States. When reliable evidence identifies a Chinese company, the overseas workflow archives the candidate without creating a duplicate Chinese entry.

Start only the services you need. Each long-running command needs its own terminal or service manager.

| Command | Purpose |
| --- | --- |
| `npm run chromium-search:start` | Start the search service for Chinese company research. |
| `npm run open-deep-research:start` | Start the research service for reports and papers. |
| `npm run financing-radar:worker` | Process Chinese funding candidates. |
| `npm run us-company-radar:worker` | Process overseas funding candidates. |
| `npm run wiki-lint:worker` | Check entries for quality issues. |
| `npm run weekly-financing:digest` | Generate a weekly funding summary. |

## Architecture

[server.mjs](server.mjs) connects the HTTP server, configuration, storage and workers. The browser uses a framework-free MVVM interface. PostgreSQL stores entries, drafts, sources, jobs, audit records and versions. pgvector supports semantic retrieval.

| Area | Starting points |
| --- | --- |
| Browser and HTTP API | [frontend](frontend/), [API router](routes/api-router.js) |
| Ingestion, editing and publication | [ingestion](ingest/), [entry workflow](entry/), [AI services](ai/) |
| Research and monitoring | [companies](company/), [people](person/), [Chinese radar](radar-company/), [overseas research](us-company/) |
| Search and reporting | [crawler](crawler/), [Q&A](qa/), [weekly reports](weekly-financing/) |
| Persistence | [PostgreSQL repositories](storage/postgres/), [schema](sql/) |

See the [architecture overview](ARCHITECTURE.md), [operational flows](docs/wiki-operational-flows.md) and [documentation index](docs/README.md) for details.

## Testing and contributions

| Command | Scope |
| --- | --- |
| `npm run check:local` | Syntax, lint, types, fast tests and architecture checks |
| `npm test` | Full local test suite |
| `npm run check:ci` | Pre-push checks, including data consistency tests |
| `npm run check:public` | Source export checks and third-party notices |

Use a dedicated test database for [PostgreSQL integration tests](.github/workflows/postgres-migrations.yml). The [isolated browser workflow](.github/workflows/isolated-smoke.yml) creates a disposable administrator and a fictional funding candidate in a migrated database whose name ends in `_smoke`. It uses a model stub and temporary credentials. Keep credentials, production data and local environment files out of Git.

Read the [contribution guide](CONTRIBUTING.md) and [project conventions](AGENTS.md) before submitting changes. Report vulnerabilities privately using the [security policy](SECURITY.md).

## Deployment and license

The Compose setup above is for local use. For managed deployments, the project uses a clean checkout of `origin/main`, a release check, a backup when required and post-deployment verification. See the [deployment and rollback instructions in Chinese](README.md#部署与回退) and [release history](CHANGELOG.md).

VentureWiki's original code is available under the [MIT license](LICENSE). Keep the [third-party notices](THIRD_PARTY.md) with distributions. Imported documents, trademarks and external services remain subject to their own terms.
