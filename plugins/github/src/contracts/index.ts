/**
 * `github`, shared half: the plugin's id and the two secrets of the deployment's GitHub App.
 *
 * Both are optional: without them a person or an admin can still connect with a fine-grained token,
 * and an organisation may bring its own GitHub App.
 */
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import { z } from 'zod'

export const GITHUB_ID = 'github'

export const githubShared = {
  id: GITHUB_ID,
  label: 'GitHub',
  version: '0.1.0',
  config: {
    GITHUB_CLIENT_ID: z.string().trim().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().trim().min(1).optional(),
  },
} as const satisfies SharedPlugin
