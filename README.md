# Funding admin (bus-finding-funding-admin)

The website where staff load and maintain the funding schemes that [Find funding](https://github.com/govuk-business/business-finding-funding) shows to businesses. It is owned by the GOV.UK Business team (code owners: `@govuk-business/govuk-business-finding-funding-dev`).

This is a prototype, and is being built. So far it has a start page, a password, and everything a page needs. The work is in Jira epic [FF-225](https://gov-uk.atlassian.net/browse/FF-225).

It will read and change schemes through the [funding data API](https://github.com/govuk-business/bus-finding-funding-api), and hold no data of its own.

## Documentation

- New to this repository? Start with [Getting started](docs/getting-started.md).
- Changing the code? Read the [guidelines](guidelines.md).
- This README is the reference for settings, logs and deployment.

## Based on the HMPPS TypeScript template

The structure, tools and conventions are those of the Ministry of Justice's [HMPPS TypeScript template](https://github.com/ministryofjustice/hmpps-template-typescript). [HMPPS Incident Reporting](https://github.com/ministryofjustice/hmpps-incident-reporting) is the website to look at for how a larger one is put together.

What is different, and why:

| HMPPS template | Here |
| -------------- | ---- |
| Sign-in with HMPPS Auth, with sessions, protection for forms (CSRF) and Redis | One shared password for now. Sign-in with a code sent by email comes next, with sessions and protection for forms ([FF-241](https://gov-uk.atlassian.net/browse/FF-241)) |
| Audit events and Azure Application Insights | Left out. They are HMPPS services |
| Logs as plain text, with the address and the error message | Logs as JSON, without anything a person typed. See [Logs](#logs) |
| Playwright tests in a browser | To be added with the first page that has a form |
| Commit hooks | Left out. GitHub runs the same checks, and refuses a push that contains a secret |
| Helm, for Kubernetes | To be added when the website moves to AWS. It runs on Heroku until then, from the same container image |

## Run it locally

You need Node.js 26. The version is in `.nvmrc`.

```sh
npm run setup
npm run start:dev
```

Then go to http://localhost:3000. The website restarts when you save a file. To run it beside Find funding, which uses the same port, use `PORT=3001 npm run start:dev`.

To change a setting, copy `.env.example` to `.env`.

### Run it in Docker

```sh
docker compose up --build
```

This builds and runs the same image as Heroku. The password is `local`.

## Checks

| Command | What it does |
| ------- | ------------ |
| `npm run lint` | Checks the code style. `npm run lint-fix` corrects what it can |
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the tests |
| `npm run build` | Builds the website into `dist` |

GitHub Actions runs them all on every pull request, and builds and starts the container image.

## Settings

Every setting is an environment variable, and is read in `server/config.ts`. Those marked "Yes" must be set when the website is deployed, or it does not start. On a laptop none is needed.

The last column says where each will come from on Kubernetes, so that the move from Heroku does not change the code.

| Setting | Needed | What it does | On Kubernetes |
| ------- | ------ | ------------ | ------------- |
| `SITE_PASSWORD` | Yes | The shared password, until staff can sign in. Keep it secret | Secret |
| `BUILD_NUMBER`, `GIT_REF`, `GIT_BRANCH` | Yes | What was deployed. The container image sets them when it is built | In the image |
| `NODE_ENV` | | `production` when it is deployed. The container image sets it | In the image |
| `ENVIRONMENT_NAME` | | The name shown in a tag beside the title, such as `Prototype`. Nothing is shown without it | Value for each environment |
| `HTTPS_ONLY` | | Sends plain HTTP requests to HTTPS, and sends cookies over HTTPS only. `true` when it is deployed. Only the value `false` turns it off | Value |
| `LOG_LEVEL` | | `trace`, `debug`, `info`, `warn`, `error` or `fatal`. `info` unless it is set | Value for each environment |
| `LOG_FORMAT` | | `ecs` for JSON, or `text`. `ecs` when it is deployed | Value |
| `PORT` | | The port to listen on. 3000 unless it is set. Heroku sets it | Not needed |

Use the same name for a setting as the funding data API, if it has one that means the same.

## Health

| Address | What it says |
| ------- | ------------ |
| `/ping` | The website is running. For Kubernetes to call, to decide whether to restart it or send it requests |
| `/health` | The website and the services it needs are working, and the commit that was deployed |
| `/info` | What was deployed |

None needs the password. All answer plain HTTP, which is what Kubernetes sends.

## Logs

When it is deployed, the website writes one JSON object to a line, in the [Elastic Common Schema](https://www.elastic.co/docs/reference/ecs). These are the same field names as the funding data API and Find funding, as agreed in [application ADR-007](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6119489543).

- There is one line for each request, with its identifier, method, page, status and how long it took. Files and health checks are only logged when they fail.
- The identifier comes from the `X-Request-Id` header, or is made up. It is on every line logged during the request, and is sent back in the response.
- These are never logged: the address as sent, the query string, anything a person typed or uploaded, a password, and an IP address.
- The message of an error is left out, because it can quote what a person typed. To have a message logged, throw a `LoggableError`, with a message that holds nothing a person typed.

## Deploy to Heroku

The website runs on the Heroku app `finding-funding-curation`, as a container image. The app was made for an earlier demonstration, and is reused until the website moves to AWS. Engineering Enablement can rename it to `govuk-business-funding-admin`. If they do, change `HEROKU_APP_NAME` in `.github/workflows/pipeline.yml`.

Every change merged to `main` is deployed once the `test` and `docker` checks pass. The `deploy` job in `.github/workflows/pipeline.yml` runs `scripts/deploy-heroku.sh`, which builds the image, pushes it to Heroku, releases it, and checks that it starts, stays up and answers `/health` with the commit that was deployed. If a check fails, it puts back the version that was live before.

To deploy again without a code change, run the **Test and deploy** workflow by hand on `main`.

### Setting it up

This only needs doing once, by someone with access to the Heroku app and admin access to this repository.

1. Set the app to run container images: `heroku stack:set container -a finding-funding-curation`.
2. Under **Settings > Config Vars**, set `SITE_PASSWORD` to a long random value, and `ENVIRONMENT_NAME` to `Prototype`. Remove any other settings, because a setting there replaces the one in the image. The demonstration's settings were removed when the app was reused.
3. Check that `heroku ps -a finding-funding-curation` shows one `web` process and nothing else.
4. In this repository, under **Settings > Environments > heroku**, add a Heroku API key that can deploy the app as a secret called `HEROKU_API_KEY`. The environment is limited to the `main` branch.

## Licence

[MIT](LICENCE)
