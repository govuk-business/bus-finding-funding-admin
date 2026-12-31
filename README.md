# Funding admin (bus-finding-funding-admin)

The website where staff load and maintain the funding schemes that [Find funding](https://github.com/govuk-business/business-finding-funding) shows to businesses. It is owned by the GOV.UK Business team (code owners: `@govuk-business/govuk-business-finding-funding-dev`).

This is a prototype, and is being built. So far it has a start page, sign-in, pages to check a funding workbook and load it, pages to find a scheme and see its history, and pages to add, change or close one. Where it has been told where the [funding validator](https://github.com/govuk-business/bus-finding-funding-validator) is, it also has pages to ask for a funding page to be checked, to review the draft the validator prepares, and to approve or reject it, and to do the same for the [changes it proposes to published schemes](#changes-to-published-schemes). See [Checks of funding pages](#checks-of-funding-pages). The work is in Jira epic [FF-225](https://gov-uk.atlassian.net/browse/FF-225).

It reads and changes schemes through the [funding data API](https://github.com/govuk-business/bus-finding-funding-api), and holds no data of its own. See [The funding data API](#the-funding-data-api).

## Documentation

- New to this repository? Start with [Getting started](docs/getting-started.md).
- How the Funding admin works, how it fits with Find funding and the funding data API, and how it changes schemes: [Architecture](docs/architecture.md).
- Changing the code? Read the [guidelines](guidelines.md).
- This README is the reference for settings, logs and deployment.

## Based on the HMPPS TypeScript template

The structure, tools and conventions are those of the Ministry of Justice's [HMPPS TypeScript template](https://github.com/ministryofjustice/hmpps-template-typescript). [HMPPS Incident Reporting](https://github.com/ministryofjustice/hmpps-incident-reporting) is the website to look at for how a larger one is put together.

What is different, and why:

| HMPPS template | Here |
| -------------- | ---- |
| Sign-in with HMPPS Auth, with sessions, protection for forms (CSRF) and Redis | Sign-in with a code sent by email, as decided in [application ADR-009](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6139183105). Sessions are kept in Redis with `connect-redis`, as in the template, and so are checked workbooks. Forms are protected in the same way as the template. See [Signing in](#signing-in) and [Where things are kept](#where-things-are-kept) |
| Redis settings `REDIS_ENABLED`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_AUTH_TOKEN` and `REDIS_TLS_ENABLED` | One setting, `REDIS_URL`, which Heroku sets, as Find funding has. On Kubernetes it is made from the ElastiCache secret |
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

To sign in, use `change@example.com` or `view@example.com`. No email is sent from a laptop: the code is written in the website's log instead.

To change a setting, copy `.env.example` to `.env`.

Sessions and checked workbooks are kept in memory on a laptop, so you sign in again each time the website restarts. To keep them in Redis, as on Heroku, start it with Docker and set `REDIS_URL`:

```sh
docker compose up --detach --wait redis
REDIS_URL=redis://localhost:6379 npm run start:dev
```

### Run it in Docker

```sh
docker compose up --build
```

This builds and runs the same image as Heroku, with Redis and made-up settings. It cannot send a sign-in code unless you set `NOTIFY_API_KEY` and `NOTIFY_SIGN_IN_TEMPLATE_ID` in `.env`, so use `npm run start:dev` to try the pages.

## Checks

These are the checks of the code. For the pages about checks of funding pages, see [Checks of funding pages](#checks-of-funding-pages).

| Command | What it does |
| ------- | ------------ |
| `npm run lint` | Checks the code style. `npm run lint-fix` corrects what it can |
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the tests |
| `npm run build` | Builds the website into `dist` |

The tests that use Redis are skipped unless `TEST_REDIS_URL` is set. Without it, the same tests run with two copies of the website sharing memory. To run them all:

```sh
docker compose up --detach --wait redis
TEST_REDIS_URL=redis://localhost:6379 npm test
```

GitHub Actions runs them all on every pull request, with its own Redis, and builds and starts the container image with Redis.

## Settings

Every setting is an environment variable, and is read in `server/config.ts`. Those marked "Yes" must be set when the website is deployed, or it does not start. On a laptop none is needed.

The last column says where each will come from on Kubernetes, so that the move from Heroku does not change the code.

| Setting | Needed | What it does | On Kubernetes |
| ------- | ------ | ------------ | ------------- |
| `SESSION_SECRET` | Yes | Signs the session cookie, and makes the fingerprint of each sign-in code. A long random value. Changing it signs everyone out | Secret |
| `STAFF_LIST` | Yes | Who can sign in, and at which level. See [Who can sign in](#who-can-sign-in). It holds email addresses, so it is personal data | Secret |
| `NOTIFY_API_KEY` | Yes | A GOV.UK Notify API key, to send sign-in codes. On a laptop without one, the code is written in the log | Secret |
| `REDIS_URL` | Yes | Where sessions and checked workbooks are kept. Set by the Heroku Redis add-on, which changes it during maintenance, so never copy it. On a laptop without it, they are kept in memory. See [Where things are kept](#where-things-are-kept) | Secret, made from the ElastiCache secret's address and token, as `rediss://:token@address:6379` |
| `FUNDING_API_URL` | | The address of the funding data API. On a laptop without it, made-up schemes are used. When deployed without it, the website starts, but pages that need the API say to try again later. Set by the API's **Issue a token** workflow | Value for each environment |
| `FUNDING_API_TOKEN` | | The website's token, with the write role. Needed when `FUNDING_API_URL` is set. Set by the API's **Issue a token** workflow, and never seen by anyone | Secret |
| `FUNDING_VALIDATOR_URL` | | The address of the funding validator. Without it, the website offers no checks of funding pages: they are not linked, and their addresses give "Page not found". On Heroku it is set by the validator's **Issue the Funding admin's token** workflow, with the token | Value for each environment |
| `FUNDING_VALIDATOR_TOKEN` | | The website's token for the validator, with its write role. Needed when `FUNDING_VALIDATOR_URL` is set. On Heroku it is set by the same workflow, with a second person's approval, and never seen by anyone. See [Issue the Funding admin's token on Heroku](https://github.com/govuk-business/bus-finding-funding-validator#issue-the-funding-admins-token-on-heroku) | Secret |
| `RECORD_WHO_MADE_CHANGES` | | `true` to send the signed-in person's address with each change. The same setting as the API's, and set the same way: off on Heroku, where the API does not record it | Value for each environment |
| `NOTIFY_SIGN_IN_TEMPLATE_ID` | Yes | The ID of the Notify template for the sign-in email. See [The sign-in email](#the-sign-in-email) | Value |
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
| `/health` | The website and the services it needs are working, and the commit that was deployed. It checks Redis, and says `DOWN` if Redis does not answer within 2 seconds |
| `/info` | What was deployed |

None needs anyone to sign in. All answer plain HTTP, which is what Kubernetes sends.

## Logs

When it is deployed, the website writes one JSON object to a line, in the [Elastic Common Schema](https://www.elastic.co/docs/reference/ecs). These are the same field names as the funding data API and Find funding, as agreed in [application ADR-007](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6119489543).

- There is one line for each request, with its identifier, method, page, status and how long it took. Files and health checks are only logged when they fail.
- The identifier comes from the `X-Request-Id` header, or is made up. It is on every line logged during the request, and is sent back in the response.
- These are never logged: the address as sent, the query string, anything a person typed or uploaded, an email address, a sign-in code, and an IP address. The one exception is a laptop with no Notify key, where the code is written in the log so that you can sign in.
- Signing in, a wrong code and signing out are logged with the person's reference from `STAFF_LIST`, as `user.id`.
- The message of an error is left out, because it can quote what a person typed. To have a message logged, throw a `LoggableError`, with a message that holds nothing a person typed.

## Signing in

Staff sign in with a code sent to their work email address, as decided in [application ADR-009](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6139183105). All of it is in `server/signIn`. Pages only ask `res.locals.user` for the person's reference and level, so that a sign-in service can replace this folder on AWS.

- A person enters their address. If it is on the list, a 6-digit code is sent by GOV.UK Notify. The page says the same thing, as quickly, whether or not it is.
- The code works once, for 10 minutes, and only in the browser that asked for it. After five wrong tries, a new code is needed. An address can be sent 3 codes in 15 minutes, and one visitor can ask for 10.
- Only a fingerprint of the code is kept. Sessions are kept in Redis, so a person stays signed in when the website restarts or is deployed, on any copy of it. A session holds the person's reference from the list and a fingerprint of their address, never the address. A visitor only gets a session when they are shown the sign-in form.
- Codes and limits are kept in memory, each holding at most 10,000 entries, forgetting the oldest first, so that visitors who never sign in cannot fill the memory. A restart means asking for a new code. If more than one copy of the website runs before a sign-in service replaces this, they need to move to Redis too, or a code asked for on one copy will not work on another.
- The page to go back to after signing in is carried in the address, and must be a page on this website.
- A sign-in lasts 8 hours, however busy the person is. **Sign out** is a button in the header of every page. It is a form, so that another website cannot sign a person out.
- Every page except the health checks, files and the sign-in pages needs someone signed in. Every route also says which level it needs, with `needs('view')` or `needs('change')`, and a test fails if one does not.
- Every form carries a token that only the person's session knows, so that another website cannot send it in their name.

### Who can sign in

There are two levels:

- **view**: see the schemes as they are published, and see checks of funding pages, their drafts and the proposed changes to published schemes.
- **change**: the same, and upload a workbook, add, change or close a scheme, save changes, see the history of a scheme, ask for a page to be checked, and review, approve or reject a draft or a proposed change.

The list is the `STAFF_LIST` setting. It is JSON, with an entry for each person: a short reference that is logged instead of the address, the address, and the level. For example, with made-up people:

```json
[
  { "ref": "lta", "email": "first.person@example.gov.uk", "level": "change" },
  { "ref": "team-1", "email": "second.person@example.gov.uk", "level": "view" }
]
```

A reference is up to 30 lower-case letters, numbers and hyphens. The website does not start if the list is missing or cannot be read. The log says which entry is wrong, or the line and column where the JSON goes wrong, without quoting the list. A missing comma between two entries, or curly quotes typed in place of straight ones, are the usual causes.

The addresses are personal data. Never put the list in this repository, a pull request, a ticket, a chat or a log. The Lead Technical Architect looks after it until the owner of the funding data is agreed.

To add someone, change their level or take them off:

1. In the Heroku dashboard, open the app `finding-funding-curation`, then **Settings > Config Vars**, and edit `STAFF_LIST`. Keep each person's reference the same when changing their level.
2. While the Notify service is in trial mode, it only sends to its team and its guest list. Add a new person's address to the guest list under **Settings > Guest list** in Notify, and take it off when they leave the list here.

The list is read on every page, so a change applies at once: a person taken off it cannot use the website, even with a session in Redis. Saving a setting restarts the website, but people stay signed in.

### The sign-in email

The Notify template needs one placeholder, `((code))`. The text is:

> Subject: Your sign-in code for the Funding admin
>
> Your code is ((code))
>
> It works for 10 minutes, in the browser where you asked for it.
>
> If you did not ask for a code, you do not need to do anything.

Put the template's ID in `NOTIFY_SIGN_IN_TEMPLATE_ID`.

## The funding data API

Pages reach the API only through `server/data/fundingData`, which a test checks. Ask `services.fundingData` for what you need. It is a `FundingData`, with one method for each thing the API does: list, read and change schemes, read a scheme's history, see where schemes came from, read the allowed values, and check or save a set of changes from a workbook.

- It sends the website's token, and the request's identifier as `X-Request-Id`, so that a request can be followed from the website's log to the API's.
- When `RECORD_WHO_MADE_CHANGES` is on, it sends the signed-in person's address with each change. Sign-in hands it the address, so pages never see it.
- Reading a scheme gives its version. Send the version back to change it. If someone has changed the scheme since, the change is refused.
- Each call has a time limit: 10 seconds to read, and 25 to change, because a set of changes can hold 1,000 schemes.
- When something goes wrong, it throws a `FundingDataError`. Its `kind` says what: `unavailable` (try again later), `problems` (the API found problems with what was sent: `problems` lists each, with the scheme, its place in a set and the field, ready to show on the page), `changed`, `exists`, `not-found`, `refused` (the token is wrong) or `unexpected`. Its message holds nothing that was sent, so it can be logged. A page that cannot handle an error leaves it to the error page, which asks the person to try again later.
- On a laptop without `FUNDING_API_URL`, and in the tests, `FakeFundingData` stands in for the API, with three made-up schemes. It behaves like the API in the ways pages rely on, but does not check what a scheme holds. To test how a page shows a failure, call `failNextWith`.

The types, such as `Scheme`, come from the API's own description, so they cannot drift from it. When the API changes, make them again from the API's `/openapi.json`:

```sh
curl --silent https://govuk-business-funding-data-7afd870ca62a.herokuapp.com/openapi.json > server/data/fundingData/openapi.json
npx openapi-typescript@7.13.0 server/data/fundingData/openapi.json --output server/data/fundingData/apiTypes.ts
npm run lint-fix
```

`openapi-typescript` is not one of this website's packages, because it does not yet work with TypeScript 6. It is only needed for this.

The website's token is issued by the API's **Issue a token** workflow, for the client `funding-admin`, with a second person's approval. See [Issue a token for a client on Heroku](https://github.com/govuk-business/bus-finding-funding-api#issue-a-token-for-a-client-on-heroku) in the API's README. The workflow sets `FUNDING_API_URL` and `FUNDING_API_TOKEN` on the Heroku app.

## Finding a scheme

At `/schemes`, anyone signed in can find a scheme by part of its name, its provider or its ID. Every scheme is listed by name, open and closed, 25 to a page, with its provider, its type, its status and where it came from. The search and the page of the list are in the address (`q` and `page`), as they are for the [checks of funding pages](#checks-of-funding-pages). The API gives every scheme at once, so the website does the searching.

A scheme's page, `/schemes/:id`, shows what Find funding shows for it, where it came from, how it was found and its version. The labels and the way each value is written out are in `server/schemes/display.ts`, which the workbook check uses too.

Its history, `/schemes/:id/history`, needs the change level, because it can hold the work email address of each person who made a change. It shows each version, newest first: when the change was made, through which service, by whom, and what changed. What the scheme said after each change can be opened under each version. The API on Heroku does not record who made each change, so the history says "Not recorded".

## Changing or closing a scheme

Someone with the change level can change a scheme at `/schemes/:id/change`, or close it at `/schemes/:id/close`. Both go to a check page that shows what will change, and nothing is saved until they confirm.

- The form is one page, in sections. A scheme's type cannot change, so the form has only the details for its own type.
- The form checks only what it must to build a scheme: that what is needed is there, that dates are real dates and that amounts are whole numbers. The API checks every rule when the change is saved. Each problem it finds is shown next to its field, with what the person entered.
- A property whose fields are sent back as they were keeps its value exactly as the API held it. So a change to one thing changes nothing else, and a scheme held for a whole county stays held that way. The code is in `server/schemes/form.ts`.
- Areas can be typed by name or code, one to a line or with commas between them. A county stands for all of its districts. The names people use for councils are recognised, such as "Sheffield City Council", and so are the older codes for Sheffield and Barnsley. A region or country typed there counts as ticked. A name that is not found is shown with the closest ones. The code is in `server/schemes/areas.ts`.
- Closing a scheme sets its status, records the status as checked today, and names the scheme that replaces it, if there is one. A closed scheme stays in the list.
- The change is saved with the version the person started from. If someone else has changed the scheme since, nothing is saved: the person is told, and shown the latest version to make their change again.
- Between the check and the save, the change is held in the person's session. A second press of the save button does not save it twice.

## Adding a scheme

Someone with the change level can add a scheme at `/schemes/new`, from a link on Find a scheme. It uses the same form as changing a scheme, with the scheme's ID and type at the top. The sections for each type's details are all shown, so the page works without JavaScript, and only those for the type chosen are kept.

- The ID is lower case letters and numbers joined by hyphens or underscores, as the API requires, and it never changes. An ID that is already used, or was used by a scheme that is no longer held, is refused. `new` is refused too, because it is the address of this page.
- Every field is checked, not only those that were changed, and the check page shows the whole scheme before it is added.
- A scheme added here has the origin `entered-by-hand`. A workbook upload cannot change it, because the API refuses a change from another source.

## Checks of funding pages

The [funding validator](https://github.com/govuk-business/bus-finding-funding-validator) reads a page about a funding scheme and prepares a draft of the scheme, with each value beside the text it came from. These pages let staff use it. They are offered only where `FUNDING_VALIDATOR_URL` is set: otherwise the start page has no link to them, and their addresses give "Page not found". There is no separate switch.

| Page | Level | What it does |
| ---- | ----- | ------------ |
| `/checks` | View | One row for each draft, and one for each page that has no draft yet, 25 to a page. The one that last had a page added is first. A draft's row has the name of its scheme, which links to the draft, the pages it was read from, its state, and when a page was last added and by whom. A page added to it that is still to be read, or could not be, says so beside its address. The validator groups them, so a draft is never split between two pages of the list. A person can search by part of any of the addresses or of the name. The search and the page of the list are in the address (`q` and `page`) |
| `/checks/:id/delete`, `/drafts/:id/delete` | Change | Asks before [deleting](#deleting-a-check-or-a-draft) a check or a draft. The list links to it |
| `/checks/new` | Change | Asks for a page to be checked. The address must start with `https://`. The validator is sent the person's staff reference, never their address |
| `/checks/:id` | View | One check: its state, why it could not be checked if it could not, and a link to its draft once the page has been read. For a page asked for as an addition to a draft, it links to that draft from the start |
| `/drafts/:id` | View | The draft, with any answers a person has given so far, and the pages it was read from. While it is waiting for review, someone with the change level can review it, add another page to it (up to 10) or reject it from here. First, schemes that may be the same: on the published list and among the other drafts not published yet, with why, as the validator finds them. Then each data item with its values and the text each came from, grouped as unclear, for a person to decide, not given by the pages, and clear. Then the parts of the pages to read, and what is still needed before it could be published. Where the validator's AI reader was asked to read the pages, it also says [how the pages were read](#what-the-ai-reader-suggested) |
| `/drafts/:id/review` | Change | [Reviews a draft](#reviewing-a-draft) that is waiting for review: each question about the scheme, with what the validator found beside it |
| `/drafts/:id/review/check` | Change | The scheme as it stands, and what is still to be answered. Once nothing is, a button to [approve and publish it](#approving-or-rejecting-a-draft) |
| `/drafts/:id/reject` | Change | Rejects a draft, with a reason |
| `/drafts/:id/pages/new` | Change | Asks for another page about the same scheme to be added to the draft. If the validator will not add it, the page says why |

- The pages do not update by themselves. A check usually takes a minute or two: refresh the page to see how it is getting on.
- Text from an outside page is shown as plain text, never as part of the page. A link is made only to a secure web address.
- The validator limits how many checks one person can ask for in an hour. The page says how long to wait.
- If the validator cannot be reached, these pages say to try again later. Nothing else is affected.

Pages reach the validator only through `server/data/validator`. Ask `services.validator`, which is a `Validator`, or is not there when the website has not been told where the validator is. It sends the website's token, the request's identifier as `X-Request-Id`, and, when a check is asked for or a draft or proposed change is approved or rejected, the person's staff reference as `X-Requested-By`. When something goes wrong it throws a `ValidatorError`, whose `kind` says what: `unavailable` (try again later), `not-allowed` (the validator would not take what was sent: `detail` says why), `changed` (the draft or proposed change has changed or been decided, so nothing was saved), `not-found` (there is no such check, draft or proposed change), `too-many`, `refused` (the token is wrong) or `unexpected`. In the tests, `FakeValidator` stands in for it.

### Reviewing a draft

- The review page has the same questions as the page that adds a scheme, with what the validator found beside each. The questions are in `server/views/partials/schemeQuestions.njk`, so a new question is on all three pages at once. The rules are in `server/checks/review.ts`.
- A value that was read clearly is filled in. It stays as it was read, and follows the pages if they are read again, unless the person changes it. The same goes for the suggested ID, and for today as the date the details were checked. Anything unclear is not filled in.
- In a published scheme, some blanks say something: no closing date is no deadline, and no sectors is open to every sector. They are never assumed. For the sectors, purposes, business stages, types of organisation, areas, closing date and each end of the amount, the person gives a value or ticks what the blank means. They do the same for anything unclear. Any other blank is taken as not known.
- "Save for later" and "Save and continue" both keep the answers with the draft, in the validator. The check page then lists what is still to be answered, and shows the scheme as it stands.
- If the draft has changed since the page was opened, nothing is saved. The page says so and keeps the questions the person changed. The others are shown as the draft has them now, so a new page or someone else's answers are not undone. It lists any saved answer that differs from the person's own.
- The validator reads the pages again when one is added, and keeps the answers. Save before adding a page, because what is only on the form is lost.

### What the AI reader suggested

The validator has an [AI reader](https://github.com/govuk-business/bus-finding-funding-validator#the-ai-reader): a second reader, beside its code, that suggests an amount, areas and sectors from a page for a person to check. It is switched off unless the validator's `AI_READER` setting says otherwise. While it is off the validator sends nothing about it, and these pages are exactly as they were. The Funding admin has no setting of its own for this.

When the validator sends what its AI reader found (`aiReadings` in a draft):

- **On the draft's page**, "How the pages were read" says that an AI model read the pages as well as the validator's code, and for each page when it was read and what kind of page it was taken to be. If the reading of a page did not happen, it says so, and why. The words for each reason are in `WHY_NOT_READ` in `server/checks/display.ts`, and the reasons are listed in the validator's README. For a reason it does not know, it says only that the reading did not happen.
- **Each value it suggested is tagged "Read by AI"**, on the draft's page and beside its question on the review page. It is shown as any other value is: in our own words, such as the sector's name, with the sentence it came from.
- **Nothing it suggested is filled in or ticked.** The validator never marks a suggestion as clear. The review does not rely on that: `readValue` in `server/checks/review.ts` leaves out a value read only by AI, whatever its mark. So the person gives a value or ticks what the blank means for each of those questions, and the draft cannot be approved until they have.
- **Where a page says there is no limit**, such as open to all sectors, the page says so with the sentence. That is not an answer either. The person still ticks the box if it is right.
- **Where a page lists several schemes**, a warning at the top of the draft and of its review says to check each scheme's own page instead.
- The review page has a line above the questions that says to check each suggestion against the page's own words.

The validator's made-up reader calls no AI model: it is for tests, and for trying these pages. The pages are then worded as they are for an AI model, so that the wording can be tried. A warning at the top of the draft and of its review says that no AI model read the pages, and each suggestion is tagged "Read by AI (made up)".

The words on these pages are a first version, for the team to try and change. They are in `server/views/pages/checks/draft.njk`, `server/views/pages/checks/review.njk` and `server/views/partials/aiWarnings.njk`, and in `server/checks/display.ts`.

### Approving or rejecting a draft

A person approves a draft on its check page, once every question that needs an answer has one. The website then:

1. tells the validator who approved it and the scheme's ID. Nothing about the draft can change after that
2. sends the scheme to the funding data API, with the validator as its origin and the address of the draft's first page as the reference
3. tells the validator what came of it.

| What came of it | What the person sees |
| --------------- | -------------------- |
| The API has the scheme | The scheme's page, which says that it is added. Find funding shows it within 5 minutes |
| The API refused it | The review page, with each problem beside its question. The draft is open again |
| It is not known, for example because the API did not answer | The draft's page, which says that it is not yet known to be published, with a button to finish. Anyone with the change level can press it |

One draft never makes two schemes. Finishing sends the scheme again with the same ID, which the API takes only once. Whenever the API refuses it, the website first looks at whether the API has a scheme with that ID, and where it came from. If it is this draft's, from an earlier try, it is published already. The steps are in `server/checks/publishing.ts`.

Rejecting a draft needs a reason, and is final. The reason is shown with any later draft from the same page, with who gave it and when, so it should not have personal information in it.

### Deleting a check or a draft

Someone with the change level can delete what is no longer wanted in the list, after a page that asks them to confirm. The validator keeps nothing of it, and it cannot be undone. The website's log says who deleted it, by their staff reference.

- A check can be deleted once it has ended because its page could not be read.
- A draft can be deleted while it is waiting for review or after it was rejected. Its checks and pages go with it, including any page that could not be added.
- An approved draft has no link to delete it, because it is the record of who approved the scheme. If a page is still being checked for a draft, the validator refuses, and the page says why.

### Changes to published schemes

The validator can read the page of each published scheme again from time to time. When a page has changed or gone, or a scheme's closing date has passed, it [proposes a change](https://github.com/govuk-business/bus-finding-funding-validator#proposed-changes) for a person to decide about. The start page links to the list where the checks are offered.

| Address | Level | What it does |
| ------- | ----- | ------------ |
| `/proposed-changes` | View | The changes waiting for review, the one found first at the top, with the scheme, its page and why it is there, such as which details differ. It says if the scheme has been changed since |
| `/proposed-changes/:id` | View | One change: what is published beside what the page now says, with the words it came from, and the lines that are new on the page or gone from it. If the scheme may have closed, why, and what its page said when it was last read. Once it is decided, who decided and when |
| `/proposed-changes/:id/close` | Change | Whether the scheme has closed: until the next round, for good, or still open. Only if its page has gone or its closing date has passed |
| `/proposed-changes/:id/review` | Change | The questions of the page that changes a scheme, with what the page now says beside those it is about |
| `/proposed-changes/:id/check` | Change | What would change, with a button to approve and publish it |
| `/proposed-changes/:id/reject` | Change | Rejects it, with a reason. The published scheme stays as it is |

- **Only a clear value is filled in**, and the review lists which were. Anything unclear, or that the page no longer gives, is listed too, and stays as it is published until the person changes it. That includes an end of the amount: a page that gives only a largest amount does not take away the smallest. The rules are in `server/proposedChanges/review.ts`.
- **The person can correct anything on the form first.** If only other words of the page have changed, nothing is filled in. The person reads those words, changes the scheme if it needs it, and approves.
- **No scheme is closed without a person.** Nothing is chosen for them on the page that asks. "Still open" asks for a new closing date if the old one has passed, and for the new page if the old one has gone. Whichever they choose, the status is recorded as checked that day, and they see what would change before they approve it. If words on the page have changed as well, they are shown the review with their decision in it first. The rules are in `server/proposedChanges/closing.ts`.
- **Approving sets "Checked on" to that day**, even if nothing else changes, because a person has just checked the scheme against its page. So the review does not ask for it. If the page gives a new status, the date the status was checked is filled in as that day too. If "Check again by" has passed, the review says so and asks for a later date or none, because the API refuses a scheme that was checked after that date.
- **The scheme is changed first, then the approval is recorded.** The change is sent to the funding data API with the version of the scheme the person was shown, and then the validator is told who approved it, by staff reference. The API takes a version only once, so a change cannot be made twice.

| What happened | What the person sees |
| ------------- | -------------------- |
| It was published | The scheme's page, which says that the change is saved |
| The scheme, or its page, has changed since the review was opened | The review again, and nothing is published. What the person changed is still in the form, and everything else is up to date. It lists what was changed in the published scheme meanwhile, where the form has something else |
| The API found a problem | The review, with each problem beside its question |
| It was published, but the validator could not record the approval | The change's page, which says so and has a button to record it. The change stays on the list until then. If the page has changed again meanwhile, they are asked to review it again |

Between the check and the approval, the change is held in the person's session. The steps are in `server/routes/proposedChanges.ts`.

### Run these pages on a laptop

To see these pages on a laptop, run the funding validator too, as its [Getting started](https://github.com/govuk-business/bus-finding-funding-validator/blob/main/docs/getting-started.md) shows, and start the website with its address and a token from its own script, run in the validator's folder:

```sh
FUNDING_VALIDATOR_URL=http://localhost:8081 \
FUNDING_VALIDATOR_TOKEN="$(cd ../bus-finding-funding-validator && scripts/local-token.sh --write)" \
npm run start:dev
```

The token lasts a day. For the validator to fetch pages and build drafts, it needs its own settings too: see "Run it locally" in its README.

## Loading a workbook

At `/workbook`, someone with the change level uploads TPX's One Platform schema workbook. They see what loading it would change in the published schemes, and which rows cannot be loaded, with the reason for each. Nothing is saved until they confirm.

### Reading the file

- The file must be an `.xlsx` of up to 10MB, with sheets called Loans, Grants and Equities. It is read in memory and not kept.
- It is unzipped once, under a limit of 50MB, and the workbook reader is given a clean copy of what was unzipped. A small file can be made to unzip to many gigabytes, or to look different to two different unzippers. A sheet with a value far from the rest, such as in cell XFD10000, is refused too, because it would be read as a table that size.
- Only the values in cells are read: a formula gives the value the spreadsheet last worked out for it. A formula that went wrong, such as `#REF!`, is listed as a problem, not read as empty. Comments, who wrote them, and the document's properties are not unzipped. `verified_by` is read, to send with a scheme, but is never shown or put in the list of problems.
- The code is in `server/workbook`, moved from the old TypeScript funding data API. `mapping.ts` holds how the workbook's values map to the API's lists, with the reason for each decision. Change it there when the workbook uses a new value.
- The allowed values come from the API (`GET /v1/lists`), and the checks match the API's own, so a row that can be loaded here is not refused by the API for the same reason.

### Checking the changes

The rows that can be loaded are sent to the API to check, without saving (`POST /v1/scheme-changes` with `check-only`). The page then shows:

- the schemes to add
- the schemes to change, with each changed property as it is now and as it would be
- the rows with a problem, which are not loaded. The list can be downloaded as a text file, to send to whoever keeps the workbook. A very long list is cut short
- the schemes that stay the same
- the published schemes that came from the workbook before but are no longer in it. Each stays as it is unless the person chooses to close it, until the next round or for good
- the published schemes from the workbook whose rows now have a problem. They stay as they are

Every scheme loaded from the workbook has the origin `workbook`, `one-platform-workbook`, as do the schemes copied from the old API. That is how the API knows which schemes came from it, and it refuses a change to a scheme that came from anywhere else.

If the API refuses a row that passed the checks here, the row is moved to the rows with a problem, with the API's reason, and the rest are checked again.

Nothing can be saved when no row can be loaded, because the workbook is probably broken. Up to 1,000 schemes can be loaded at once.

### Saving

When the person confirms, the rows and the schemes they chose to close are sent as one set. The API saves all of it or none of it. Find funding shows the changes within 5 minutes, because it can keep a copy of a scheme for that long.

- Each scheme is sent with the version it was checked against. If anyone has changed one since, nothing is saved: the workbook is checked again, and the person sees the new answer.
- A second click on the button, or sending the page again, does not send the changes twice. The button also ignores a quick second click.
- If the API refuses the set, the page lists its reasons. Nothing is saved.

### Where a checked workbook is held

What was read from the workbook is held in Redis between the check and the save, one for each session. The code is in `server/workbook/pendingUploads.ts` and the files beside it.

- It is kept for 30 minutes after the check. After that, the person uploads the workbook again. A restart of the website does not lose it.
- Once it is saved, only the counts and the list of problems are kept, for another 30 minutes, so that the person sees the result.
- Starting a save is one step in Redis, so a second click, even one sent to another copy of the website, sends nothing. If a save has not ended after 5 minutes, because the website stopped during it, the person can save again. Each save has its own token, so one that ends late cannot undo a later one, and the API refuses a change to a version that has changed since, so a scheme cannot be changed twice even then.
- `verified_by` is a person's name. It is only held while `RECORD_WHO_MADE_CHANGES` is on. On Heroku it is off, so it is read and then dropped, as the API would drop it.
- On a laptop without `REDIS_URL`, it is held in memory, at most 20 at once.

## Where things are kept

The website holds no funding data: the schemes are in the funding data API. It keeps these, and nothing on disk:

| What | Where | For how long |
| ---- | ----- | ------------ |
| Sessions: who is signed in, the form token, and a change to one scheme between its check and its save | Redis, under `funding-admin:session:` | 30 minutes for a visitor who has not signed in. 8 hours from signing in |
| Checked workbooks | Redis, under `funding-admin:workbook:` | 30 minutes from the check, and 30 minutes from the save |
| Sign-in codes and limits | Memory | 10 and 15 minutes |
| Which changes to one scheme are being saved, so that a second click does not send one again | Memory | 10 minutes |

No email address is held in Redis. Redis on Heroku is the Heroku Redis Mini plan on the app `finding-funding-curation`, which holds 25MB. A session takes less than 1KB, and a checked workbook about 1.5KB for each row, so up to 3MB for the largest that can be loaded. It does not keep its data if Redis itself restarts, for example during Heroku's maintenance: people then sign in again, and check their workbook again. A restart or deploy of the website does not touch it.

What is in memory is only for this copy of the website. If more than one copy runs before a sign-in service replaces the codes, move the codes, limits and changes being saved to Redis too. Until then, a second click that reaches another copy can be told that someone else changed the scheme. Nothing is saved twice, because the API refuses a change to a version that has changed since.

If Redis cannot be reached, every page except the health checks and files is the error page at once, the log says Redis could not be reached, and `/health` says `DOWN`, so a deploy is rolled back. The website connects again by itself, trying again every 30 seconds at most.

Heroku Redis needs an encrypted connection, but its certificates cannot be checked against a certificate authority, so, as Heroku's instructions say, the website does not check them on Heroku. It does everywhere else.

## Deploy to Heroku

The website runs on the Heroku app `finding-funding-curation`, as a container image. The app was made for an earlier demonstration, and is reused until the website moves to AWS. Engineering Enablement can rename it to `govuk-business-funding-admin`. If they do, change `HEROKU_APP_NAME` in `.github/workflows/pipeline.yml`.

Every change merged to `main` is deployed once the `test` and `docker` checks pass. The `deploy` job in `.github/workflows/pipeline.yml` runs `scripts/deploy-heroku.sh`, which builds the image, pushes it to Heroku, releases it, and checks that it starts, stays up and answers `/health` with the commit that was deployed. If a check fails, it puts back the version that was live before.

To deploy again without a code change, run the **Test and deploy** workflow by hand on `main`.

### Setting it up

This only needs doing once, by someone with access to the Heroku app and admin access to this repository.

1. Set the app to run container images: `heroku stack:set container -a finding-funding-curation`.
2. Add Redis: `heroku addons:create heroku-redis:mini -a finding-funding-curation`. It sets `REDIS_URL`. This was done on 19 December 2026.
3. Under **Settings > Config Vars**, set `SESSION_SECRET` to a long random value, `STAFF_LIST`, `NOTIFY_API_KEY` and `NOTIFY_SIGN_IN_TEMPLATE_ID` as described in [Signing in](#signing-in), and `ENVIRONMENT_NAME` to `Prototype`. Remove any other settings, except `REDIS_URL`, because a setting there replaces the one in the image. The demonstration's settings were removed when the app was reused.
4. Check that `heroku ps -a finding-funding-curation` shows one `web` process and nothing else.
5. In this repository, under **Settings > Environments > heroku**, add a Heroku API key that can deploy the app as a secret called `HEROKU_API_KEY`. The environment is limited to the `main` branch.

## Licence

[MIT](LICENCE)
