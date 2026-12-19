# Contributing to Harbor

Harbor has no runtime dependencies and no build step. You need Node 26 or
newer. All code is plain ESM `.mjs` on the server and plain JavaScript in
`public/`.

## Set up

```sh
git clone https://github.com/prsevend/harbor.git
cd harbor
npm test
npm start
```

Open <http://127.0.0.1:5573/setup> on the first run to create a PIN.

## Tests and checks

- Run `npm test` before you send a change. The tests use Node's built-in test
  runner and local fake HTTP servers. They do not need API keys or network
  access.
- The tests start with a temporary `HARBOR_DATA_DIR`, so they do not touch
  your real `data/` folder.
- On Windows, some collectors read local app data. The test suite does not
  require those apps to be installed.
- If you change `public/sw.js`, bump the `harbor-shell-vNN` cache name so
  browsers load the new files.

CI runs `npm test` on Ubuntu and Windows with Node 26. See
`.github/workflows/ci.yml`.

## What to keep in mind

- Harbor must start on a fresh clone without local apps installed. The repo
  bundles the Harbor skill in `skills/harbor/`. DeepAI Code and Freebuff are
  coding dependencies that the installer can add when they are missing. Helper
  paths use `HARBOR_DEEPAI_HELPER`, `HARBOR_FREEBUFF_CONTACT`, or the default
  `~/.agents/skills/harbor/` paths. Missing helpers must give a clear error,
  not a stack trace.
- Windows-only features such as process scanning, system media controls,
  audio capture, PowerShell restart scripts, and sign-in startup must stay
  optional. Other systems should still start the server and use the rest of
  the dashboard.
- Do not commit anything under `data/`, real API keys, `auth.json`,
  `connections.json`, `custom-chats.json`, user logs, `.state` files, or
  downloaded binaries. `skills/harbor/` is tracked source; its `.state/` folder
  is not.
- Keep the server dependency-free unless a dependency is discussed in an
  issue first.
- Write small, focused functions. Add or update a test when you change server
  behavior, paths, provider calls, or chat storage.
- Match the existing style: two spaces, semicolons, double quotes in the
  browser code, single quotes in the server code.

## Pull requests

Describe what changed, which operating system you tested on, and the output of
`npm test`. Add a screenshot only when a visual change is hard to explain in
words. Keep unrelated changes out of the same pull request.

## Security

Do not open a public issue with a real API key, PIN, cookie, or private path
that contains a secret. Report security problems through GitHub's private
vulnerability reporting on the repository Security tab.
