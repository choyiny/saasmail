# postyard

The installer for [Postyard](https://github.com/mrkpatchaa/postyard), the centralized inbox for SaaS teams, on
Cloudflare Workers. This package carries a built Postyard release (worker, web app and database migrations) and
deploys it to your Cloudflare account with its own pinned wrangler. You do not need a clone of the repository.

Requires Node.js 22 or later.

## Install

```bash
npx postyard install
```

It asks for what it needs, shows the plan, and applies it when you confirm. Sign in first with
`npx wrangler login`, or set `CLOUDFLARE_API_TOKEN`. To review the plan without changing anything:

```bash
npx postyard install --plan
```

## Upgrade

```bash
npx postyard@latest upgrade
```

Moves an installation to the package's version: applies new migrations, adds new resources and secrets, and
deploys. It never downgrades.

## Status

```bash
npx postyard status
```

State lives in `~/.postyard` (override with `POSTYARD_HOME`). Run `npx postyard --help` for every option.

Docs: [setup](https://github.com/mrkpatchaa/postyard/blob/main/docs/setup.md) ·
[updating](https://github.com/mrkpatchaa/postyard/blob/main/docs/updating.md). Licensed under Apache-2.0.

Postyard started as a fork of [saasmail](https://github.com/choyiny/saasmail). Installs made by this
project's installer before the rename keep working: see
[Renamed from saasmail](https://github.com/mrkpatchaa/postyard/blob/main/docs/updating.md#renamed-from-saasmail).
