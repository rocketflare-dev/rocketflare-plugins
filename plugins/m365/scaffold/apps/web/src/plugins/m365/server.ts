/**
 * `m365`, the SERVER ASSEMBLY: the engine (the package's `./server`) with this app's routes attached.
 * Scaffold: change what it attaches here.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { requireFeature } from '@rocketflare/kit-sdk/auth'
import { M365_FLAG } from '@rocketflare/plugin-m365/contracts'
import { m365Engine } from '@rocketflare/plugin-m365/server'
import { m365Router } from './api/routes'

export const m365Server = withRoutes(m365Engine, {
  mounts: [['/api/m365', m365Router, requireFeature(M365_FLAG)]],
})
