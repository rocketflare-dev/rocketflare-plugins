/**
 * Clock times in a person's time zone, and back. Graph is asked for UTC and told UTC, so a zone's
 * name never has to be one Microsoft knows; the zone is only for what a person or the model reads.
 */
import { z } from 'zod'

const DAY = 86_400_000

function isZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const zoneSchema = z
  .string()
  .refine(isZone, 'An IANA time zone such as Europe/London')
  .optional()
  .describe(
    "The person's time zone (IANA, such as Europe/London), as the conversation gives it. Every time you pass and every time you are given back is in it. Left out, it is the organisation's."
  )

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** The clock reading `local` as if it were UTC, or null when no such date exists. */
function asUtc(local: string): number | null {
  const at = LOCAL.test(local) ? Date.parse(`${local}:00Z`) : Number.NaN
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 16) !== local ? null : at
}

export const localTimeSchema = z
  .string()
  .refine(v => asUtc(v) !== null, 'A date and time such as 2027-01-05T14:30, with no offset')
export const dateSchema = z
  .string()
  .refine(v => asUtc(`${v}T00:00`) !== null, 'A date such as 2027-01-05')

/** What a clock in `zone` reads at `at`: `2027-01-05T14:30`. */
export function localTime(at: Date, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map(p => [p.type, p.value])
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/**
 * The moment a clock in `zone` reads `local`; null when the clocks skip it (going forward). A time the
 * clocks show twice is the earlier one.
 */
export function instant(local: string, zone: string): Date | null {
  const wanted = asUtc(local)
  if (wanted === null) return null
  const offsets = [-DAY, DAY].map(by => {
    const near = new Date(wanted + by)
    return (asUtc(localTime(near, zone)) as number) - near.getTime()
  })
  const moments = offsets
    .map(offset => new Date(wanted - offset))
    .filter(at => localTime(at, zone) === local)
    .sort((a, b) => a.getTime() - b.getTime())
  return moments[0] ?? null
}

/** The day after `date` (`2027-01-05`), or `by` days after. */
export function addDays(date: string, by = 1): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10)
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS =
  'January February March April May June July August September October November December'.split(' ')

export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

function sayDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${WEEKDAYS[weekday(date)]} ${day} ${MONTHS[(month as number) - 1]} ${year}`
}

/** When something is, in words: "Tuesday 5 January 2027, 14:30 to 15:00 (Europe/London)". */
export function sayWhen(start: string, end: string, allDay: boolean, zone: string): string {
  const [from = '', fromTime = ''] = start.split('T')
  const [to = '', toTime = ''] = end.split('T')
  if (allDay) {
    // An all-day event ends as the day after its last one begins.
    const last = to > from ? addDays(to, -1) : from
    return last === from
      ? `${sayDate(from)}, all day`
      : `${sayDate(from)} to ${sayDate(last)}, all day`
  }
  return from === to
    ? `${sayDate(from)}, ${fromTime} to ${toTime} (${zone})`
    : `${sayDate(from)} ${fromTime} to ${sayDate(to)} ${toTime} (${zone})`
}
