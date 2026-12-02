/**
 * The server half's MOUNT (`rocketflare-plugin.json` `scaffold.mounts.server`): the one file
 * through which the plugin's engine (`../index.ts`, the `ServerPlugin`) reaches its route. The
 * route is scaffold — the example an app rewrites — so the boundary is one import wide.
 */
export { issueReportsRouter } from './router'
