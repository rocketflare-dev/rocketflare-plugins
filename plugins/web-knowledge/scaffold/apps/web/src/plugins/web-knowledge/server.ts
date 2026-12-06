/**
 * `web-knowledge` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`).
 *
 * The one file that imports both halves: the engine's unit (the package's `./server`, which names
 * no route) and the scaffold's settings router (`./api/routes.ts`). `withRoutes` attaches the
 * router to the engine and hands back the `ServerPlugin` the server barrel lists. This file is
 * scaffold: an app may move the prefix or gate it differently here, and an upgrade of the engine
 * never touches it. The engine never imports it back.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { webKnowledgeEngine } from '@rocketflare/plugin-web-knowledge/server'
import { webKnowledgeRouter } from './api/routes'

export const webKnowledgeServer = withRoutes(webKnowledgeEngine, {
  mounts: [['/api/web-knowledge', webKnowledgeRouter]],
})
