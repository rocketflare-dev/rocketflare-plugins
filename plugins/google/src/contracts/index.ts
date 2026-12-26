/**
 * `google`, shared half: the plugin's id and the two secrets of the deployment's Google client.
 *
 * Both are optional: without them the card says the app is not set up, and an organisation may
 * still bring its own Google client. They are not `GOOGLE_CLIENT_ID` and its secret, which are the
 * kit's sign-in with Google: that client asks for a name and an address, this one for people's
 * calendars and files, and Google reviews the two differently.
 */
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const GOOGLE_ID = 'google'

export const googleShared = {
  id: GOOGLE_ID,
  label: 'Google',
  version: '0.1.0',
  config: {
    GOOGLE_APPS_CLIENT_ID: z.string().trim().min(1).optional(),
    GOOGLE_APPS_CLIENT_SECRET: z.string().trim().min(1).optional(),
  },
} as const satisfies SharedPlugin
