# Echo

Post messages and cards from your app into **Echo**, the team chat: when something happens in your app, from your own
code, or by an agent that asks first.

An organisation connects its own Echo. What is posted shows there as the app they made in Echo, with its name and picture.
Nothing can be read from Echo.

## Install

```bash
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@echo-v0.1.0 --subdir plugins/echo
pnpm plugin add https://github.com/rocketflare-dev/rocketflare-plugins.git@echo-v0.1.0 --subdir plugins/echo --apply
```

Needs kit 1.20 and the `integrations` feature. It has no table, so there is no migration. Before kit 1.24 the connection is
called only “Echo”; from 1.24 it is named by its workspace and channel.

## Connect it

1. In Echo: **Settings → Apps → Add app**. Name it, choose its channels, copy the key (it is shown once).
2. In your app: **Settings → Integrations → Echo**. Turn it on and give Echo's address.
3. Connect with the key and the name of a channel. The kit checks all three.
4. Turn on each message you want. All are off until you do. The same page has the log, and Replay for one that failed.

## Messages on events

`apps/web/src/plugins/echo/app/messages.ts` is your app's own list:

```ts
import { card, type EchoMessages, message } from '@rocketflare/plugin-echo/server'

export const messages = {
  deal_won: message('deals.won', 'When a deal is won', deal => ({
    card: card(deal.name).link(deal.url).status('Won', 'good').field('Value', deal.value),
  })),
} satisfies EchoMessages
```

- **The event must carry every word shown**, its https link too. A message is given the event and nothing else. Where your
  event holds only ids, listen to it in your domain, read the rows there, and emit a second event that says it all.
- Each event posts once, however often it is retried. Give a `key` of your own (`deal-42`) to have later events change
  the message already there. A change is quiet: nobody is notified.
- `urgent: true` counts as a mention of everyone, if the app in Echo is allowed to.
- Never rename a message's key: the admin's switch is stored under it.
- **Everyone in the channel reads it**, whatever they may open in your app.

## From your code

```ts
import { card, echoFor } from '@rocketflare/plugin-echo/server'

const echo = await echoFor(ctx) // an event's, a cron task's or a tool's context; from a job: { ...ctx, tenantId }
await echo.post({ key: `run-${run.id}`, card: card('Discovery run finished').status('5 new', 'info') })
```

It throws `NotConnectedError` where the organisation has not connected Echo. In `text`, put anybody else's words through
`escape()`: titles, fields and labels read no marks and need nothing.

## The agents' tool

`echo_post` posts a card to the usual channel, or to another the app may use. It needs approval by default. Its words are
only words: no hidden links, and nobody mentioned.

## Known gaps

- One channel for the messages on events, unless a message names another the app may post to.
- It always posts as the app, never as a person.
- Echo's address must be public and https, so it cannot reach an Echo on your own machine.
