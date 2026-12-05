/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`./public`).
 *
 * The route (`api/router.ts`), the two pages (`ui/pages/**`), the assembly files (`server.ts`,
 * `ui.ts`) and the tests that drive them are SCAFFOLD, the example an app is handed to rewrite.
 * Everything here (the agent, its prompt, the GitHub service) is ENGINE. A scaffold file imports
 * the engine only from here, `./ui/public` or `./contracts`, and the engine never imports the
 * scaffold.
 */
export { getIssueReportsStatusAs } from './services/status'
