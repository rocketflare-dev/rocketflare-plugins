/**
 * This plugin's OWN dashboard templates — pure data, and importable by the browser.
 *
 * The browser imports this file, never the engine's registry: that one composes in whatever every
 * installed unit contributed (D31 decision 6) on the server, and importing it drags the engine's
 * server modules — `postgres` included — into anything that imports it. The UI needs
 * a template's name, description and config and nothing else, so it imports this file.
 *
 * Layout rules: ./DASHBOARD_PATTERNS.md.
 */
import { GENERAL_TEMPLATES } from './general-templates'
import type { DashboardTemplate } from './types'

export const ANALYTICS_TEMPLATES: Record<string, DashboardTemplate> = {
  ...GENERAL_TEMPLATES,
}

/** One of this plugin's own templates, or null. The browser's lookup. */
export function getTemplate(key: string): DashboardTemplate | null {
  return ANALYTICS_TEMPLATES[key] ?? null
}

/** In nav order, filtered by the features this deployment holds (D30). */
export function sortTemplates(
  map: Record<string, DashboardTemplate>,
  features: readonly string[] = []
): DashboardTemplate[] {
  return Object.values(map)
    .filter(t => t.feature === undefined || features.includes(t.feature))
    .sort((a, b) => a.order - b.order)
}

export type { DashboardTemplate }
