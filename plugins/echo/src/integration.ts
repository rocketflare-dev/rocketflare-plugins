/**
 * Echo as an integration of the kit: an admin gives Echo's address, the key of an app they made
 * there and a channel. The card, the sealed key, the switch for each message, the delivery log, its
 * retries and Replay are the kit's.
 */
import { apiKeyAuth, defineIntegration } from '@rocketflare/kit-sdk/integrations'
import { ECHO_ID } from './contracts/index'
import { ECHO_ICON } from './icon'
import type { EchoMessages } from './messages'
import { checkEcho, echoOver } from './post'
import { echoPostTool } from './tool'

export const echoIntegration = (messages: EchoMessages) =>
  defineIntegration({
    id: ECHO_ID,
    title: 'Echo',
    description: 'Posts messages from this app into a channel of Echo, your team chat.',
    icon: ECHO_ICON,
    permissions: [
      'Can post messages, and change or remove its own, in the channels you gave the app in Echo',
      'Cannot read any conversation in Echo',
    ],
    hosts: [],
    baseUrl: {
      by: 'admin',
      label: 'Echo’s address',
      help: 'The address you open Echo at, such as https://echo.example.com, with nothing after it.',
    },
    auth: [
      apiKeyAuth({
        fields: [
          {
            name: 'apiKey',
            label: 'App key',
            secret: true,
            help: 'In Echo: Settings, Apps, Add app. The key is shown once.',
          },
          {
            name: 'channel',
            label: 'Channel',
            secret: false,
            help: 'The name of a channel the app may post to. Everyone in it reads what this app posts.',
          },
        ],
        place: 'bearer',
        keyField: 'apiKey',
      }),
    ],
    ownership: 'org',
    identify: async client => {
      const echo = await echoOver(client)
      const { workspace, app } = await echo.me()
      return { label: `${workspace.name}, #${echo.channel}`, externalAccountId: app.id }
    },
    health: checkEcho,
    ...(Object.keys(messages).length > 0 && { outbound: messages }),
    tools: (_ctx, client) => [echoPostTool(client)],
  })
