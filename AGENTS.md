<!-- standards-version: 1.10.0 -->

# AGENTS.md

This file tells AI coding agents how the CFX MCP repo works and how to contribute correctly.

## Repository overview

CFX MCP is a stdio MCP server written in TypeScript (ESM, Node.js 22+). It gives agents read-only tools for FiveM/RedM development.

- **`src/server.ts`**: `createServer()` builds the `McpServer` and registers the tools
- **`src/index.ts`**: the executable entry; connects `createServer()` to the stdio transport
- **`src/tools/<tool>.ts`**: one file per tool. Each exports a `<tool>Handler` (plain async function, easy to test) and a `register(server)` function
- **`src/utils/cfx-api.ts`**: shared helpers: `fetchLimited` (deadline plus size cap for every outbound request), the native database loader and cache, `lookupNative`, `isValidHost`, `errorResponse`
- **`src/**/__tests__/`**: Vitest tests (excluded from the build)
- **`mcp-tools.json`**: machine-readable list of tools and arguments; keep it in step with the tool registrations
- **`package.json`**: npm package manifest and the version source of truth
- **`docs/`**: GitHub Pages site

## Build and test

```bash
npm ci
npm run lint    # eslint
npm run build   # tsc -> dist/
npm run smoke   # start dist/index.js over stdio and list its tools
npm run typecheck  # type-checks src and the tests
npm test        # vitest run
```

Run a single test file with `npx vitest run src/tools/__tests__/input-validation.test.ts`.

## Adding a tool

1. Add `src/tools/<name>.ts` with a Zod `inputSchema` (describe every property), a handler wrapped in `toolHandler`, and `register(server)` using `server.registerTool` with a `title` and `annotations` (`readOnlyHint`, `openWorldHint`, `idempotentHint` as appropriate). Name the tool `cfx_<camelCase>`.
2. Register it in `src/server.ts`.
3. Make outbound requests with `fetchLimited` (never bare `fetch`) and return errors with `errorResponse`.
4. Add tests in `src/tools/__tests__/`. Build fixtures from real responses of the service you call; do not invent response shapes.
5. Document it in `README.md`, `mcp-tools.json`, `docs/index.html`, and `CHANGELOG.md` (under `[Unreleased]`).

## Branching and commits

- `main` is protected: every change goes through a pull request and is squash-merged.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `refactor:`, `test:`). The PR title becomes the squash commit subject.

## CI/CD workflows

- **`ci.yml`** (PRs and pushes to main): `npm ci`, lint, build, smoke test of the built server, typecheck (tests included), and tests on Ubuntu (Node 22 and 24) and Windows (Node 24).
- **`validate.yml`** (PRs and pushes to main): checks that the required top-level files exist.
- **`drift-check.yml`**: checks the repo against the TMHSDigital ecosystem standards.
- **`release.yml`** (pushes to main): reads the version from `package.json`. If tag `v<version>` does not exist yet, it creates the tag (plus moving `v<major>` and `v<major>.<minor>` tags), creates a GitHub Release with generated notes, and then runs `publish.yml`. If the tag already exists, it does nothing.
- **`publish.yml`** (called by `release.yml`, or run by hand): builds, tests, and publishes to npm with provenance. Skips versions already on npm.
- **`pages.yml`**: deploys `docs/` to GitHub Pages when `docs/` changes.
- **`label-sync.yml`**, **`stale.yml`**: PR labels by path (skipped for fork PRs), and stale issue/PR handling.

## Releasing

Nothing bumps the version automatically. To release:

1. In a PR, set the new version in `package.json` (`npm version <x.y.z> --no-git-tag-version`, which also updates `package-lock.json`) and move the `[Unreleased]` CHANGELOG entries under the new version.
2. Merge the PR. `release.yml` tags, creates the GitHub Release, and publishes to npm.

## License

CC-BY-NC-ND-4.0. Contributions are accepted under the inbound grant in [CONTRIBUTING.md](CONTRIBUTING.md).
