# Guidelines for developers

How the Funding admin is put together, and the conventions to follow when changing it. They come from the Ministry of Justice's HMPPS services, so anyone who has worked on those should feel at home.

## The stack

- **Language:** TypeScript, on Node.js 26
- **Framework:** Express 5
- **Pages:** Nunjucks, with GOV.UK Frontend and MoJ Frontend
- **Build:** esbuild
- **Tests:** Jest, with supertest
- **Code style:** ESLint and Prettier, with the HMPPS rules

## Where things go

| Folder or file | What belongs there |
| -------------- | ------------------ |
| `server.ts`, `logger.ts` | Where the website starts, and how it logs |
| `server/app.ts` | The order in which a request passes through the website |
| `server/config.ts` | Every setting. Nothing else reads an environment variable for a setting |
| `server/middleware` | One file for each thing done to every request, named `setUp...` |
| `server/routes` | The pages. Read the request, call a service, show a page. No rules |
| `server/services` | The rules |
| `server/data` | The clients for other services, such as the funding data API |
| `server/schemes` | How a scheme's values are shown to people, and the form that changes one |
| `server/workbook` | Reading the funding workbook, turning its rows into schemes, and checking what they would change |
| `server/utils` | Small functions used in more than one place |
| `server/views/pages`, `server/views/partials` | The pages, and the parts they share |
| `assets` | Styles, scripts for the browser, and images |
| `esbuild` | How the website is built |

A test sits beside the file it tests, with `.test.ts` at the end of its name.

## Adding a page

1. Add its route in `server/routes`, and its view in `server/views/pages`. Extend `partials/layout.njk`, and set `pageTitle`.
2. Use a GOV.UK Frontend component if there is one, then an MoJ Frontend one. Write your own styles last.
3. Give a route its whole address, such as `/schemes/:id/history`. The log shows only the route's own address, so a router mounted at part of an address would lose that part.
4. Start the route with `needs('view')` or `needs('change')`, to say which level it needs. A test fails if a route does not. The level is checked on the server, so hiding a link or a button is never the only check.
5. A form needs `<input type="hidden" name="_csrf" value="{{ csrfToken }}">`, or it is refused. Put it before any file field.
6. Test it through the whole website, with `signedInAs('view')` or `signedInAs('change')` from `server/routes/testutils/appSetup.ts`.

Every page needs someone signed in unless its route is set up before `setUpSignIn` in `server/app.ts`. Only health checks, files, `robots.txt` and the sign-in pages are. Keep sign-in in `server/signIn`: pages ask only `res.locals.user` who the person is, so that a sign-in service can replace it on AWS.

## Reading and changing schemes

Use `services.fundingData`, never `fetch`. A test fails if anything outside `server/data/fundingData` calls the API. Catch a `FundingDataError` where the page can do better than the error page: for example, show the `problems` against the fields of a form that was sent, so that nothing the person entered is lost. In tests, pass a `FakeFundingData` to `appWithAllRoutes` or `signedInAs`.

## Pages that take a file

A form that sends a file can only be read once the person is known, so its token is checked after sign-in. To keep that check in place for every other form, only the addresses in `UPLOAD_PATHS` in `server/middleware/uploads.ts` take a file, and only from someone with the change level. To add one, add its address there and name its file field `file`. The file is held in memory as `req.file`, and is never written to disk. If it is too large, it is not read, and `res.locals.uploadTooLarge` is set for the page to say so.

## Rules that protect people

- Never log anything a person typed or uploaded, or an email address. Log an error as `logger.error({ err }, 'What was being done')`, which leaves its message out. See "Logs" in the [README](README.md#logs).
- Never put a real email address, password, key or token in this repository. It is public. Use made-up ones in tests.
- Keep the pages working without JavaScript.
- Do not weaken the content security policy to make something work. A script in a page needs `nonce="{{ cspNonce }}"`.

## Adding a package

Think first about whether it is needed. `npm install` uses the exact version, will not use a release less than 7 days old, and refuses a package that wants to run a script when it is installed. If one does, add it to `allowScripts` in `package.json` as `false`, and check that the website still builds.

## Changing the settings

Add it to `server/config.ts`, to the table in the [README](README.md#settings) and, if it must be set when the website is deployed, to `server/config.test.ts`. Choose a default that is safe if the setting is forgotten.
