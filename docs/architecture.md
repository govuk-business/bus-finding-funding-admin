# Architecture

What the Funding admin does, how it fits with the other parts of Find funding, how it reads and changes funding schemes through the funding data API, and why it is built the way it is.

The [README](../README.md) is the reference for settings, logs and deployment, and [Getting started](getting-started.md) takes a new developer from a new laptop to a first change. This document explains how the parts fit together.

## What it is for

GOV.UK Business is building Find funding, a website where a business answers a few questions and is shown the funding it could apply for: loans, grants and equity investment. The funding schemes it shows are held by the funding data API.

The Funding admin is the website where staff look after those schemes. With it, a member of staff can:

- find a scheme, and see what Find funding shows for it and where it came from
- add a scheme, change one, or close one
- see the history of a scheme: each version, when it changed, and what changed
- upload the funding workbook, see what loading it would change, and load it
- ask the funding validator to check a page about a funding scheme, review the draft it prepares, and approve it to be published or reject it, where the website has been told where the validator is
- see the changes the validator proposes to published schemes whose pages have changed, and approve, correct or reject each

Uploading the workbook is a temporary way in, while the team keeps the schemes in a spreadsheet. Later, new and changed schemes will come from the funding validator and the funding searcher, for a person to approve here. See [The workbook is a temporary way in](#the-workbook-is-a-temporary-way-in).

It holds no funding data of its own. Every scheme it shows is read from the API, and every change it makes is sent to the API. The API checks every change against its rules, and keeps the history.

It is a prototype, running on Heroku until the GOV.UK Business platform on AWS is ready. The work is in Jira epic [FF-225](https://gov-uk.atlassian.net/browse/FF-225).

## The parts

```mermaid
flowchart LR
    business([A business]) --> findFunding["Find funding<br/>public website"]
    staff([Staff]) --> admin["Funding admin<br/>staff website<br/>this repository"]
    workbook["One Platform schema workbook<br/>kept by TPX and DBT"] -. "uploaded by staff" .-> admin

    findFunding -- "reads schemes<br/>token with the read role" --> api["Funding data API<br/>Java"]
    admin -- "reads and changes schemes<br/>token with the write role" --> api
    api --> postgres[("Postgres<br/>schemes, allowed values<br/>and history")]

    findFunding --> ffRedis[("Redis<br/>visitors' answers")]
    admin --> adminRedis[("Redis<br/>staff sessions and<br/>checked workbooks")]
    admin -- "sign-in codes" --> notify["GOV.UK Notify"]
    admin -. "asks for checks, reads drafts<br/>and proposed changes,<br/>saves answers and decisions" .-> validator["Funding validator<br/>Java, with its own Postgres"]
```

| Part | What it does | Repository | On Heroku |
| ---- | ------------ | ---------- | --------- |
| Find funding | The public website. Asks a business a few questions and shows the schemes that match. Only reads schemes | [business-finding-funding](https://github.com/govuk-business/business-finding-funding) | `govuk-business-finding-funding`, with its own Redis |
| Funding data API | Holds the schemes in Postgres, checks every change against its rules, keeps the history, and publishes the schemes as JSON | [bus-finding-funding-api](https://github.com/govuk-business/bus-finding-funding-api) | `govuk-business-funding-data`, with its own Postgres |
| Funding admin | This website. Where staff read and change the schemes | This repository | `finding-funding-curation`, with its own Redis |
| Funding validator | Reads a page about a funding scheme and prepares a draft for a person to review, and proposes a change when the page of a published scheme changes. It never changes the schemes | [bus-finding-funding-validator](https://github.com/govuk-business/bus-finding-funding-validator) | `bus-find-funding-validator`, with its own Postgres. The Funding admin offers checks once it has been given the validator's address and a token |

Three things follow from this picture.

- **Only the API holds schemes.** The two websites never talk to each other, and never touch the database. A change saved through the Funding admin reaches Find funding through the API, within 5 minutes, because Find funding can keep a copy of a scheme for that long.
- **Each website has its own Redis.** Redis holds only short-lived working data: a visitor's answers in Find funding, and staff sessions and checked workbooks here. Losing it signs people out, but loses no scheme.
- **Only the Funding admin can change schemes.** Its token is the only one with the write role. Find funding's token can only read.

## What it is made of

| Part | What it is |
| ---- | ---------- |
| Language | TypeScript, on Node.js 26 |
| Framework | Express 5, the most used web framework for Node.js |
| Pages | Nunjucks templates, with GOV.UK Frontend and MoJ Frontend |
| Sessions | `express-session`, kept in Redis with `connect-redis` |
| Build | esbuild |
| Tests | Jest, with supertest to send requests to the website |
| Hosting | A container image. Heroku for the prototype, then the GOV.UK Business platform on AWS |

The structure follows the Ministry of Justice's [HMPPS TypeScript template](https://github.com/ministryofjustice/hmpps-template-typescript). The README lists where it differs, and why. [TypeScript and Node.js for Java developers](https://github.com/govuk-business/business-finding-funding/blob/main/docs/typescript-for-java-developers.md) explains what a Java developer will see in the code.

## How a request passes through

Every request goes through the same steps, in the order set in `server/app.ts`. Each step is a file in `server/middleware`, except sign-in, which has its own folder.

```mermaid
flowchart TB
    request([A request]) --> log["Request log<br/>gives it an identifier"]
    log --> security["Security headers<br/>content security policy"]
    security --> health{"/ping, /health<br/>or /info?"}
    health -- yes --> healthAnswer([Answered, no sign-in])
    health -- no --> https["Plain HTTP sent to HTTPS"]
    https --> files{"A file, such as<br/>a style sheet?"}
    files -- yes --> fileAnswer([Sent, no sign-in])
    files -- no --> parse["Form read<br/>except a file"]
    parse --> redisUp{"Redis<br/>connected?"}
    redisUp -- no --> errorPage([The error page, at once])
    redisUp -- yes --> session["Session read from Redis"]
    session --> token["Form token checked<br/>except on a form with a file"]
    token --> signedIn{"Signed in, still on<br/>the list, within 8 hours?"}
    signedIn -- "no" --> signInPage([Sent to the sign-in page])
    signedIn -- yes --> upload["A form with a file is read now,<br/>for the change level only,<br/>then its form token checked"]
    upload --> page["The page's route<br/>checks the level it needs"]
    page --> api["Calls the API through<br/>services.fundingData"]
    api --> render([The page])
```

- **The request log** gives each request an identifier, from the `X-Request-Id` header or made up. Every line logged during the request carries it, and it is sent to the API, so a request can be followed from this website's log into the API's.
- **The Redis check** shows the error page at once if Redis is not connected, rather than a sign-in form that cannot work. It is in `server/middleware/setUpStoreCheck.ts`.
- **The form token** stops another website sending a form in a person's name. Every form carries a token that only the person's session knows.
- **A form with a file** is the one exception to that order. It is read only after sign-in, and only for someone with the change level, so that nobody else can make the website hold a 10MB file in memory. Its form token is checked straight after it is read. The code is in `server/middleware/uploads.ts`.
- **Sign-in** is described below. After it, the route knows only `res.locals.user`: the person's reference and level.
- **The route** reads the request, calls the API through `services.fundingData`, and shows a page. Routes hold no rules of their own about schemes. The API holds those.

## Signing in

Staff sign in with a code sent to their work email address, as decided in [application ADR-009](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6139183105). Who can sign in, and at which level, is the `STAFF_LIST` setting.

```mermaid
sequenceDiagram
    actor P as Member of staff
    participant A as Funding admin
    participant R as Redis
    participant N as GOV.UK Notify
    P->>A: Enters their work email address
    A->>A: Checks the address is on the staff list
    A->>N: Sends a 6-digit code (only if it is on the list)
    A-->>P: The same page either way: enter the code
    N-->>P: Email with the code
    P->>A: Enters the code
    A->>A: Checks the code: once only, 10 minutes, 5 tries
    A->>R: A new session: the person's reference and a fingerprint of their address
    A-->>P: Signed in for 8 hours
```

- The page says the same thing, as quickly, whether or not the address is on the list, so it cannot be used to find out who is.
- The code works once, for 10 minutes, and only in the browser that asked for it. Only a fingerprint of it is kept.
- The session in Redis holds the person's reference from the list and a fingerprint of their address, never the address. On every page, the website looks the reference up in the list and checks the fingerprint. Taking a person off the list ends their access at once, even though their session is still in Redis.
- There are two levels. **View** can find schemes and see them, and see checks of funding pages, their drafts and proposed changes to published schemes. **Change** can also add, change and close schemes, load a workbook, see the history, ask for a page to be checked, review, approve or reject a draft or a proposed change, and delete a check or a draft. Every route says which level it needs, and a test fails if one does not.
- All of this is in `server/signIn`, so that a sign-in service can replace it on AWS without the pages changing.

## The scheme data

A scheme is one source of funding that a business could apply for, such as a loan from a regional fund or a grant for research. The API holds each scheme with its versions and its history. Its full description is the API's [OpenAPI specification](https://github.com/govuk-business/bus-finding-funding-api/blob/main/docs/architecture.md#the-specification). The types in `server/data/fundingData/apiTypes.ts` are made from it, so they cannot drift from it.

### What a scheme holds

Every scheme has:

| Data item | What it is |
| --------- | ---------- |
| `id` | A permanent identifier, such as `start_up_loans_uk`: lower case letters and numbers, joined by hyphens or underscores. It never changes |
| `type` | `loan`, `grant` or `equity`. It cannot change once the scheme is added |
| `name`, `provider`, `summary`, `url` | What the scheme is called, who runs it, what it offers in a sentence, and the provider's page about it |
| `status` | Whether it is open, paused, used up, not open yet (`pre-launch`), or closed for now or for good |
| `eligibility` | Who can apply, as short statements |
| `checkedOn` | When the details were last checked with the provider |

And may have:

| Data item | What it is |
| --------- | ---------- |
| `amount` | The least and most a business can get, in pounds |
| `areas` | Where it is available: `countries` and `regions` by name, and `localAuthorities` by code. There is no list of counties: a scheme for a county lists its districts, and `GET /v1/lists` gives the districts in each county. The same is true of a combined authority or metropolitan county, which a person can type on the form: the councils in it are sent, and the scheme does not record that they were typed as a group. Left out if it covers the whole of the UK |
| `sectors`, `purposes`, `businessStages`, `legalStructures`, `spendTypes` | Who and what it is for. Each is a list of codes. Left out if it is open to all |
| `closesOn`, `reviewBy`, `statusCheckedOn`, `nextRound`, `replacedBy` | Dates, and the scheme that replaces it when it closes |
| Details for its type | For a loan: interest rate, repayment term and fees. For a grant: how much of the cost it pays, whether it is paid in arrears, and whether subsidy control applies. For equity: the type of investment, and whether the business must give up a share |

Two data items are held but not published to Find funding: `sourceType`, how the scheme was found, and `checkedBy`, who last checked it. `checkedBy` can be a person's name, so it is only kept where the API records who made each change. On Heroku it does not.

### The allowed values

Many data items must be one of a fixed list of values: the types, statuses, sectors, purposes, areas and others. The API holds these lists and publishes them at `GET /v1/lists`. The Funding admin reads them from there every time it needs them, to build the choices on a form and to check a workbook. It keeps no copy of its own, so a new sector added to the API appears on the forms without a change here.

### Where a scheme came from

Every scheme records its origin:

| Origin | Meaning |
| ------ | ------- |
| `workbook` (`one-platform-workbook`) | Loaded from the One Platform schema workbook. The schemes copied from the old API have this origin too |
| `entered-by-hand` | Added by a member of staff through the form |
| `validator` | Read from a funding page by the funding validator, and approved here by a member of staff. Its reference is the address of the page |

The API refuses a change from one origin to a scheme that came from another. So loading the workbook can never change or close a scheme that someone added by hand. The origin is not published. `GET /v1/scheme-origins` gives it to a client with the write role.

### Versions and history

Every change gives a scheme a new version. To change a scheme, the Funding admin sends back the version it read, in the `If-Match` header. If someone has changed the scheme since, the API refuses the change, and the person is shown the latest version to make their change again. Nobody's change is lost without them being told.

The API keeps every version in the history, with when it was made, through which service and token, and, where it records them, who made it. `GET /v1/schemes/{id}/history` gives it. The Funding admin shows it only to people with the change level.

### Closing a scheme

A scheme is never deleted. Closing it sets its status to closed, for now (`closed-cyclical`, such as between funding rounds) or for good (`closed-permanent`), records the date the status was checked, and can name the scheme that replaces it. Find funding shows only schemes whose status is `open`, so it stops showing a closed one, and one that is paused, used up or not open yet. A closed scheme stays in the Funding admin's list, with its history.

## How the Funding admin changes schemes through the API

Pages reach the API only through `server/data/fundingData`, which a test checks. A page asks `services.fundingData`, which has one method for each thing the API does:

| Method | API call | Used for |
| ------ | -------- | -------- |
| `listSchemes` | `GET /v1/schemes` | Find a scheme, and checking a workbook |
| `getScheme` | `GET /v1/schemes/{id}` | A scheme's page, and the change and close forms. Gives the version |
| `getSchemeHistory` | `GET /v1/schemes/{id}/history` | A scheme's history |
| `listSchemeOrigins` | `GET /v1/scheme-origins` | Where each scheme came from |
| `getLists` | `GET /v1/lists` | The allowed values |
| `addScheme` | `POST /v1/schemes` | Add a scheme |
| `changeScheme` | `PUT /v1/schemes/{id}` with `If-Match` | Change or close a scheme |
| `sendChangeSet` | `POST /v1/scheme-changes` | Check, or save, a set of changes from a workbook |

Every call:

- sends the website's token. It has the write role, which the API only accepts from a key on its list. The token is issued by the API's **Issue a token** workflow, with a second person's approval, and is never seen by anyone
- sends the request's identifier as `X-Request-Id`
- sends the signed-in person's address as `X-Changed-By` with a change, but only when the `RECORD_WHO_MADE_CHANGES` setting is on. On Heroku it is off, because we are not approved to hold staff email addresses outside AWS
- has a time limit: 10 seconds to read, and 25 to change
- turns any failure into a `FundingDataError`, whose `kind` says what went wrong: `unavailable`, `problems`, `changed`, `exists`, `not-found`, `refused` or `unexpected`. A `problems` error lists each problem the API found, with its data item, ready to show next to the field on the page

### Changing one scheme

The same steps are used to add, change and close a scheme. Nothing is saved until the person confirms. Adding is the same except that it sends `POST /v1/schemes` with no version, and the API answers 409 if the ID is already used.

```mermaid
sequenceDiagram
    actor P as Member of staff
    participant A as Funding admin
    participant R as Redis
    participant API as Funding data API
    P->>A: Opens the change form
    A->>API: GET /v1/schemes/{id}
    API-->>A: The scheme, version 4
    A-->>P: The form, filled in
    P->>A: Sends the form
    A->>A: Checks what it must to build a scheme
    A->>R: Holds the change in the session, with version 4
    A-->>P: The check page: what will change
    P->>A: Confirms
    A->>API: PUT /v1/schemes/{id}, If-Match "4"
    alt Saved
        API-->>A: 200, the scheme as it is now
        A-->>P: The scheme's page: change saved
    else Someone else changed it first
        API-->>A: 412
        A-->>P: Told, and shown the latest version
    else The API found a problem
        API-->>A: 400, with each problem
        A-->>P: The form again, each problem next to its field
    end
```

The form checks only what it must to build a scheme: that what is needed is there, dates are real dates and amounts are whole numbers. The API checks every rule when the change is saved, so the rules are in one place. A data item that is sent back as it was keeps its value exactly as the API held it, so a change to one thing changes nothing else.

### Loading a workbook

TPX and the Department for Business and Trade keep the funding schemes in a spreadsheet, the One Platform schema workbook, with a sheet each for loans, grants and equity. Loading it is a check and then a save, both done by the API with the same rules.

```mermaid
sequenceDiagram
    actor P as Member of staff
    participant A as Funding admin
    participant R as Redis
    participant API as Funding data API
    P->>A: Uploads the workbook (.xlsx, up to 10MB)
    A->>A: Reads it in memory: only cell values, safely unzipped
    A->>API: GET /v1/lists
    A->>A: Turns each row into a scheme. A row that cannot be is set aside, with its reasons
    A->>API: POST /v1/scheme-changes, check-only
    API-->>A: For each scheme: added, changed or the same, or its problems
    A->>API: GET /v1/scheme-origins, for the workbook's schemes not in this one
    A->>API: GET /v1/schemes, only to compare a changed scheme or offer to close one
    A->>R: Holds the checked workbook for 30 minutes
    A-->>P: What would change, and the rows with a problem
    P->>A: Confirms, choosing any schemes to close
    A->>R: Marks it as being saved, in one step
    A->>API: POST /v1/scheme-changes, save, with each scheme's version
    alt Saved
        API-->>A: All saved, with the counts
        A-->>P: Changes saved. Find funding shows them within 5 minutes
    else Schemes changed since the check
        API-->>A: 412, nothing saved
        A->>API: Checks the workbook again
        A-->>P: The new answer, to confirm again
    end
```

- **Reading the file.** It is unzipped once, under a size limit, because a small file can be made to unzip to many gigabytes. Only the values in cells are read. The code is in `server/workbook`, and `mapping.ts` says how the workbook's values map to the API's lists, with the reason for each.
- **Rows with a problem** are not loaded. The page lists each with its sheet, row and reason, and the list can be downloaded to send to whoever keeps the workbook.
- **Schemes no longer in the workbook** stay as they are, unless the person chooses to close them.
- **The save is all or nothing.** The API saves the whole set or none of it, up to 1,000 schemes. If anyone changed one of the schemes after the check, nothing is saved, and the person sees the new answer.
- **A second click sends nothing.** Marking the workbook as being saved is one step in Redis, so a second click, even one that reaches another copy of the website, cannot send it again. Each save has its own token, so a save that ends late, for example after the website stopped part way, cannot undo a later one.

#### Where the uploaded file goes

The uploaded file is never written to disk: not to a temporary folder, not to the container's file system, and not anywhere else. It only exists while the upload is being handled.

1. The browser sends the file as part of the form. The copy of the website that receives it, a Heroku dyno now and a pod on Kubernetes later, holds it in memory. A file over 10MB is refused, and is not read past that point. Only signed-in staff with the change level can send one.
2. The same request unzips it, reads the cell values, and asks the API to check the result.
3. When the page has been sent, nothing refers to the file any more, and Node.js frees the memory. The file does not outlive the request, and nothing of it survives a restart.

What is kept is the result of the check, not the file: the schemes the rows were turned into, the rows with a problem and why, the file's name, and the API's answer. It is held in Redis under the person's session, for 30 minutes, and Redis deletes it then. A new upload by the same person replaces it. Once it is saved, the schemes are dropped and only the counts and the rows with a problem are kept, for another 30 minutes, so the person can still download that list. It holds no staff email address and, on Heroku, no `verified_by` name. The log records only counts, such as how many rows were read and how many schemes would be added.

So the upload data is short-lived by design. The workbook itself stays with the people who keep it. To load it again, upload it again.

## The workbook is a temporary way in

Uploading a spreadsheet is how schemes get into the service today, because that is how the team keeps them now. We do not expect it to be the main way in for long.

The [funding pipeline design](https://gov-uk.atlassian.net/wiki/spaces/GDSBU/pages/6126501906) has two more parts:

- the **funding validator** ([FF-226](https://gov-uk.atlassian.net/browse/FF-226)) fetches a funding page, picks out the values for a scheme, and prepares a draft. It has been on Heroku since 23 December 2026. Where the website has been told where it is, staff ask it for checks and review its drafts here. The answers they give, and what they decide, are kept by the validator with the draft. A draft that is approved is sent to the API. Where the validator's AI reader is switched on ([FF-228](https://gov-uk.atlassian.net/browse/FF-228)), what it suggests is shown here, tagged, beside the question it may help with. It is never filled in for the person: see "What the AI reader suggested" in the [README](../README.md#what-the-ai-reader-suggested)
- the **funding searcher** ([FF-229](https://gov-uk.atlassian.net/browse/FF-229)) reads the lists and directories we know of, and looks for schemes we have not seen. It is still to be built

Neither changes the published schemes itself. The validator keeps what it finds as drafts for review, with the evidence for each value. The Funding admin shows those drafts, a person approves or corrects each one, and the Funding admin sends what they approve to the API, in their name. What the searcher finds will go for review in the same way. So there is still one way to change the published list, and a named person approves every change.

```mermaid
flowchart LR
    pages["Funding pages,<br/>lists and directories"] --> searcher["Funding searcher<br/>(to be built)"]
    pages --> validator["Funding validator"]
    searcher --> review[("Drafts for review,<br/>kept by the validator")]
    validator --> review
    review -- "suggested schemes and changes" --> admin["Funding admin"]
    workbook["Workbook<br/>(for now)"] -. "uploaded by staff" .-> admin
    admin -- "what a person approves" --> api["Funding data API"]
```

What carries over is the part that matters: the API's rules. An approved draft is saved as one new scheme, as a person adding a scheme by hand is: `POST /v1/schemes`. A proposed change to a scheme that is already published is sent with `PUT /v1/schemes/{id}` and the scheme's version, as a change by hand is. The API checks either by the same rules as a workbook row, and refuses a change if the scheme has changed since. `POST /v1/scheme-changes`, which saves a set of schemes together, is only for a workbook. The reading of the spreadsheet and that set are the parts specific to the workbook, and they can be removed, or kept for an occasional bulk load, when the new route is working.

### Changing a published scheme when its page changes

The validator can read the pages of the published schemes again each week. When one has changed, it proposes a change, and a person decides here.

```mermaid
sequenceDiagram
    actor P as Member of staff
    participant A as Funding admin
    participant V as Funding validator
    participant API as Funding data API
    P->>A: Opens the review of a proposed change
    A->>V: GET /v1/proposed-changes/{id}
    A->>API: GET /v1/schemes/{id}
    A-->>P: The scheme as it is published, with what the page now says filled in where it is clear
    P->>A: Corrects what they need to, checks what will change, and approves
    A->>V: GET /v1/proposed-changes/{id}, to make sure it is still as it was shown
    A->>API: PUT /v1/schemes/{id}, If-Match with the version shown, checked on today
    alt Saved
        A->>V: POST /v1/proposed-changes/{id}/approve, with the person's reference
        A-->>P: The scheme's page: change saved
    else The scheme or its page has changed since
        A-->>P: The review again, up to date, with what the person changed still in it
    end
```

A draft is recorded as approved before it is published, and again afterwards, so that it cannot become two schemes. A proposed change needs only the step afterwards, because the API takes a change against each version of a scheme once. If that step fails, the change is published and the proposal stays on the list. The person is told, and has a button to record it, which does not change the scheme again. The cost is that, until they do, the validator does not hold who approved it.

## What is kept, and where

| What | Where | For how long |
| ---- | ----- | ------------ |
| Funding schemes, their versions and history | The API's Postgres database. Never in the Funding admin | For good. Staff addresses in the history are removed after two years, where they are recorded |
| Sessions: who is signed in, the form token, and a change between its check and its save or approval | Redis | 30 minutes for a visitor who has not signed in. 8 hours from signing in |
| Checked workbooks | Redis | 30 minutes from the check, and 30 minutes from the save |
| Sign-in codes and limits | The website's memory | 10 and 15 minutes |
| Which additions, changes and approvals of a proposed change are being saved, so that a second click does not send one again | The website's memory | 10 minutes |
| The uploaded file | The memory of the copy of the website that received it. Never written to disk | Only while the upload is handled, usually a few seconds |
| Who can sign in | The `STAFF_LIST` setting | Until it is changed |

Sessions and checked workbooks are in Redis so that a person stays signed in when the website restarts or is deployed, and so that several copies of the website can run together on AWS. What is in memory lasts minutes. The sign-in codes and limits go when a sign-in service replaces them on AWS. If several copies run before then, move them, and the record of changes being saved, to Redis too.

If Redis cannot be reached, every page except the health checks and files is the error page at once, and `/health` says `DOWN`. No scheme is affected, because Redis holds none.

### Personal data

- **Staff email addresses** are in the `STAFF_LIST` setting, which is a secret on Heroku. They are never in this repository, in Redis or in the logs. A session holds a fingerprint of the address instead.
- **Who made each change** is not recorded on Heroku. On AWS, the API will record each person's address in the history, and remove it after two years.
- **The staff reference**, a short code from `STAFF_LIST`, is sent to the funding validator with each check a person asks for and each draft or proposed change they approve or reject, and the validator keeps it with them. Their address is never sent. A reason for rejecting one is free text, so the page asks people not to put personal information in it.
- **`verified_by`** in the workbook is a person's name. It is only kept when the API records who made each change. On Heroku it is read and then dropped.

## How it runs

On Heroku, one copy of the website runs on the app `finding-funding-curation`, as a container image, with the Heroku Redis Mini plan. Every change merged to `main` is deployed once its checks pass, and the deploy is rolled back if the new version does not answer `/health`. The README says how.

On the GOV.UK Business platform on AWS, the same image will run on Kubernetes, with several copies, Amazon ElastiCache in place of Heroku Redis, and a sign-in service in place of the email codes. The settings are the same. The README's settings table says where each will come from there.

## Where to find things in the code

| To understand | Read |
| ------------- | ---- |
| The order of a request | `server/app.ts` |
| Every setting | `server/config.ts` |
| What the website is given to work with | `server/services/index.ts` |
| Signing in | `server/signIn/setUpSignIn.ts` |
| Calling the API | `server/data/fundingData/fundingDataApi.ts` |
| Calling the funding validator | `server/data/validator/validatorApi.ts` |
| How checks and drafts are shown | `server/checks/display.ts` |
| What a person must answer about a draft, and what is kept | `server/checks/review.ts` |
| Why a value read by AI is never filled in | `readValue` in `server/checks/review.ts` |
| Publishing an approved draft, once and only once | `server/checks/publishing.ts` |
| Which values of a proposed change are filled in, and why the others are not | `server/proposedChanges/review.ts` |
| What a person is asked when a scheme may have closed | `server/proposedChanges/closing.ts` |
| Approving a proposed change, and what happens if a step fails | `server/routes/proposedChanges.ts` |
| The questions about a scheme, on the add, change and review pages | `server/views/partials/schemeQuestions.njk` |
| The pages | `server/routes`, and `server/views/pages` |
| How a scheme is shown and edited | `server/schemes` |
| How the areas a person types are matched to the API's list | `server/schemes/areas.ts` |
| Reading and checking a workbook | `server/workbook` |
| Redis | `server/data/redisClient.ts` and `server/workbook/pendingUploads.ts` |
