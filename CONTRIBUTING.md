# Contributing to CFX MCP

Thank you for your interest in contributing.

## Getting Started

1. Fork the repository
2. Create a feature branch from `main`
3. Make your changes following the conventions below
4. Submit a pull request

## Conventions

### Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` -- new feature or MCP tool
- `fix:` -- bug fix
- `docs:` -- documentation changes
- `chore:` -- maintenance, dependency updates
- `refactor:` -- code restructuring

- `test:` -- tests only
- `ci:` -- workflow changes

### Development

Requires Node.js 22 or later.

```bash
npm ci
npm run lint
npm run build
npm test
```

### Adding or changing a tool

- One file per tool in `src/tools/`, exporting a handler and a `register(server)` function
- Make outbound requests through `fetchLimited` in `src/utils/cfx-api.ts`
- Add tests in `src/tools/__tests__/`, with fixtures taken from real responses
- Update `README.md`, `mcp-tools.json`, `docs/index.html`, and `CHANGELOG.md`

See [AGENTS.md](AGENTS.md) for the layout, workflows, and release steps.

## Pull Request Process

1. Ensure CI passes (`ci.yml` lints, builds, type-checks, and tests on Node 22 and 24; `validate.yml` checks required files)
2. Update `CHANGELOG.md` if the change is user-facing
3. Use a descriptive PR title following conventional commit format

## Inbound license grant and DCO

This project's outbound license is CC-BY-NC-ND-4.0. Contributions are accepted inbound under a broader grant via the Developer Certificate of Origin (DCO). Both pieces are required because CC-BY-NC-ND-4.0 alone cannot cleanly accept third-party derivatives.

### Required grant

By submitting a contribution to this repository, you certify that you have the right to do so under the Developer Certificate of Origin (DCO) 1.1, and you grant TMHSDigital a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to use, reproduce, prepare derivative works of, publicly display, publicly perform, sublicense, and distribute your contribution under the project's current license (CC-BY-NC-ND-4.0) or any successor license chosen by the project.

### DCO sign-off

Every commit in a pull request must carry a `Signed-off-by:` trailer matching the commit author. Sign at commit time with the `-s` flag:

```bash
git commit -s -m "feat: add new tool"
```

This appends a line like `Signed-off-by: Jane Developer <jane@example.com>` to the commit message. The GitHub DCO App enforces this on every PR.

For the full inbound/outbound model and rationale, see [`standards/licensing.md`](https://github.com/TMHSDigital/Developer-Tools-Directory/blob/main/standards/licensing.md) in the Developer-Tools-Directory meta-repo.
