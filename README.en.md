# Enterprise Wiki

[中文文档](README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT License](LICENSE)

Enterprise Wiki is a local-first research workspace for companies, people, industries and financing events. It connects source documents, structured research, fact checks, versioned entries and search. The interface and most development guides are in Chinese.

## Screenshots

These screenshots show an earlier version with its original branding. A fresh installation starts without the data shown here.

### Chinese company directory

![Filter companies by funding stage and investment sector](docs/images/company-directory.png)

### Overseas company directory

![Browse overseas companies, funding stages and profiles](docs/images/overseas-directory.png)

### Industry research

![Browse research reports, papers and prospectus analyses](docs/images/industry-directory.png)

## Try it locally

From the extracted source directory, run Docker with Compose v2 or newer.

```sh
docker compose up -d --build --wait
docker compose exec wiki cat /var/lib/wiki/initial-admin-password
```

Open <http://127.0.0.1:1234> and sign in as `admin`. The second command displays a private, randomly generated initial password. Change it after login. The file only contains the original password. Restarting the service preserves your account.

The database stays on the Compose network. To use another local port, prefix the first command with `WIKI_LOCAL_PORT=8123`. Use `docker compose down` to stop the stack and keep its volumes. Removing volumes deletes application data and credentials.

The local stack includes the web application and PostgreSQL with pgvector. It runs migrations automatically. Sign-in and navigation work without external credentials. Model-backed research, external search, connectors and dedicated workers need additional setup. The stack does not import your local application secrets.

## Develop from source

Use Node.js 24, npm and PostgreSQL 16 or 17 with pgvector available. Use a new local database. Configure `DATABASE_URL` in a private copy of [the environment template](.env.example).

```sh
npm ci
cp -n .env.example .env
createdb enterprise_wiki
npm run postgres:migrate
npm run postgres:migrate:apply
npm run postgres:migrate:verify
bash -c 'read -rs -p "Admin password: " pw && echo && printf "%s\n" "$pw" | npm run admin:init'
npm start
```

Run `npm test` for local tests. See the [database workflow](.github/workflows/postgres-migrations.yml) for the isolated integration suite. Report security issues privately using [SECURITY.md](SECURITY.md). Keep [third-party notices](THIRD_PARTY.md) with distributions.
