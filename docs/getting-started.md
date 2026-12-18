# Getting started

This takes you from a new laptop to the website running locally, its tests passing, and a first change made. Allow about 15 minutes.

It is written for a developer who knows Java and has not used TypeScript or Node.js. [TypeScript and Node.js for Java developers](https://github.com/govuk-business/business-finding-funding/blob/main/docs/typescript-for-java-developers.md), in the Find funding repository, explains what you will see in the code.

## 1. What you need

| You need | Why | How to check |
| -------- | --- | ------------ |
| Node.js 26 | It runs the code, as the JVM runs Java | `node -v` shows `v26` |
| npm 11.21 or later | It fetches the libraries, as Gradle does. It comes with Node.js | `npm -v` |
| Git, and access to the `govuk-business` organisation on GitHub | To get the code and open pull requests | You can open this repository |

The version of Node.js is in the file `.nvmrc`, which a version manager reads. In this folder, `nvm install` or `fnm install` installs the right one. If `npm -v` shows an older version than 11.21, run `nvm install --latest-npm`.

Find funding uses Node.js 24, so a version manager saves you switching by hand.

You do not need Docker, a database or any keys.

## 2. Get the code and run it

```sh
git clone git@github.com:govuk-business/bus-finding-funding-admin.git
cd bus-finding-funding-admin
npm run setup
npm run start:dev
```

- `npm run setup` downloads the libraries into a folder called `node_modules`. Run it again whenever `package-lock.json` changes.
- `npm run start:dev` builds the website, starts it, and does both again each time you save a file.

It is ready when it prints `Server listening on port 3000`. Open http://localhost:3000.

Another line is expected: `.env not found` means you have not changed any settings.

To sign in, enter `change@example.com` or `view@example.com`. These made-up people are on the list when no list is set. No email is sent from a laptop: the 6-digit code is written in the terminal, in a line that starts `NOTIFY_API_KEY is not set`.

## 3. Run the checks

```sh
npm run lint
npm run typecheck
npm test
```

| Command | What it does | In Java terms |
| ------- | ------------ | ------------- |
| `npm run lint` | Checks the code style. `npm run lint-fix` corrects most of it | `./gradlew spotlessCheck` |
| `npm run typecheck` | Checks the types, and reports nothing if all is well | Compiling, without keeping the result |
| `npm test` | Runs the tests, in a few seconds | `./gradlew test` |

Run all three before you push. GitHub Actions does, and a pull request cannot be merged until they pass.

## 4. Find your way around

Read these, in this order.

| File | What to notice |
| ---- | -------------- |
| `package.json` | The commands under `scripts` |
| `server/config.ts` | Every setting, read in one place |
| `server/app.ts` | The order in which a request passes through the website |
| `server/routes/index.ts` | The route for the start page |
| `server/views/pages/index.njk` | The page it shows |
| `server/routes/index.test.ts` | How a test starts the website and asks it for a page |

The [guidelines](../guidelines.md) say where everything else goes.

## 5. Make a change

A good first change is one you can see. Try this, and then throw it away:

1. With `npm run start:dev` running, open `server/views/pages/index.njk`.
2. Change "This website is being built." and save. Reload the page to see your wording.
3. Run `npm test`. One test fails, because it checks that wording.
4. Put the wording back.

For a real change:

1. Start from an up to date `main`, and make a branch whose name starts with the Jira ticket, such as `FF-243-upload-a-workbook`.
2. Start each commit message and the title of the pull request with the ticket as well.
3. Sign your commits. GitHub does not accept unsigned ones.
4. Open a pull request. Once it is merged, it is deployed to Heroku.
