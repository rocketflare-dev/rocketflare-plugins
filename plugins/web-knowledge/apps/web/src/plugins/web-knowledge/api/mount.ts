/**
 * The server half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.server`): the one file
 * through which the plugin's engine (`../index.ts`, the `ServerPlugin`) reaches its routes. The
 * routes are scaffold — the example an app rewrites — so the boundary is one import wide.
 */
export { webKnowledgeRouter } from './routes'
