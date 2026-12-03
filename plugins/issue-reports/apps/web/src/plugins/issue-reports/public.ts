/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`rocketflare-plugin.json`
 * `entries.server`).
 *
 * The manifest sorts every file: the route (`api/**`), the two pages (`ui/pages/**`), the UI mount
 * (`ui/routes.ts`) and the tests that drive them are SCAFFOLD — the example an app is handed to
 * rewrite when plugins move into packages. Everything else (the agent, its prompt, the GitHub
 * service) is ENGINE. A scaffold file imports the engine only from here (or `ui/public.ts`, or the
 * shared contracts), and the engine imports the scaffold only through the two mounts
 * (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check` warns on any other edge.
 */
export { getIssueReportsStatusAs } from './services/status'
