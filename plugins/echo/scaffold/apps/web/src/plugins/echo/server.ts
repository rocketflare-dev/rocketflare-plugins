/**
 * `echo`: the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`), the engine over this
 * app's messages. The server barrel imports this file.
 */
import { echoEngine } from '@rocketflare/plugin-echo/server'
import { messages } from './app/messages'

export const echoServer = echoEngine(messages)
