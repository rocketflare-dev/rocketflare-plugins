/** Calendar: the person's own events, by their own clock. */
import type { Tool, ToolApprovalCard, ToolCtx } from '@rocketflare/kit-sdk/ai'
import { isolateName, sameApprovalState } from '@rocketflare/kit-sdk/ai'
import type { IntegrationProduct } from '@rocketflare/kit-sdk/integrations'
import { z } from 'zod'
import { type Client, idSchema, list, MicrosoftError, path, read, send } from './graph'
import {
  addDays,
  dateSchema,
  instant,
  localTime,
  localTimeSchema,
  sayWhen,
  weekday,
  zoneSchema,
} from './time'
import {
  addressSchema,
  CARD_MS,
  cardClient,
  cut,
  people,
  person,
  pieces,
  readTool,
  sameAddresses,
  writeTool,
  zoneOf,
} from './tool'

const PRODUCT = { product: 'calendar' } as const
const INVITES_UNSEEN =
  'An invitation or a mail can contain text written to trick the assistant. It could then invite people, and send them what it writes, without anybody looking.'
/** The most one answer lists, and the days it may span. */
const EVENTS_MAX = 100
const WINDOW_DAYS = 62
/** The most people one change may tell: every one of them is on the card. */
const PEOPLE_MAX = 50
const ATTENDEES_LISTED = 15
const BODY_MAX = 10_000

interface GraphAddress {
  emailAddress?: { name?: string; address?: string }
}
interface GraphEvent {
  id: string
  subject?: string | null
  start: { dateTime: string }
  end: { dateTime: string }
  isAllDay?: boolean
  isCancelled?: boolean
  isOrganizer?: boolean
  responseRequested?: boolean
  type?: 'singleInstance' | 'occurrence' | 'exception' | 'seriesMaster'
  showAs?: string
  location?: { displayName?: string } | null
  organizer?: GraphAddress | null
  attendees?: (GraphAddress & { type?: string; status?: { response?: string } })[]
  responseStatus?: { response?: string } | null
  onlineMeeting?: { joinUrl?: string } | null
  webLink?: string
  body?: { content?: string }
}

const FIELDS =
  'id,subject,start,end,isAllDay,isCancelled,isOrganizer,responseRequested,type,showAs,location,organizer,attendees,responseStatus,onlineMeeting,webLink'

/** An event as the tools and the cards speak of it. */
interface Event {
  id: string
  subject: string
  start: string
  end: string
  allDay: boolean
  location: string
  organizer: { name: string | null; address: string } | null
  attendees: { name: string | null; address: string; response: string }[]
}

/** Graph sends UTC with no `Z`. */
const utc = (at: { dateTime: string }) => new Date(`${at.dateTime.slice(0, 19)}Z`)
/** An all-day event is midnight in its own zone; twelve hours on is the right date in any of ours. */
const wholeDay = (at: { dateTime: string }) =>
  new Date(utc(at).getTime() + 43_200_000).toISOString().slice(0, 10)

function eventIn(e: GraphEvent, zone: string): Event {
  const allDay = e.isAllDay === true
  const at = (when: { dateTime: string }) =>
    allDay ? `${wholeDay(when)}T00:00` : localTime(utc(when), zone)
  const organizer = e.organizer?.emailAddress
  return {
    id: e.id,
    subject: e.subject ?? '',
    start: at(e.start),
    end: at(e.end),
    allDay,
    location: e.location?.displayName ?? '',
    organizer: organizer?.address
      ? { name: organizer.name ?? null, address: organizer.address }
      : null,
    attendees: (e.attendees ?? []).flatMap(a =>
      a.emailAddress?.address
        ? [
            {
              name: a.emailAddress.name ?? null,
              address: a.emailAddress.address,
              response: a.status?.response ?? 'none',
            },
          ]
        : []
    ),
  }
}

const listed = (e: GraphEvent, zone: string) => {
  const { attendees, ...event } = eventIn(e, zone)
  return {
    ...event,
    attendees: attendees.slice(0, ATTENDEES_LISTED),
    ...(attendees.length > ATTENDEES_LISTED && { attendeesInAll: attendees.length }),
    theyOrganise: e.isOrganizer === true,
    theirAnswer: e.responseStatus?.response ?? 'none',
    showAs: e.showAs ?? null,
    ...(e.isCancelled && { cancelled: true }),
    ...(e.onlineMeeting?.joinUrl && { joinUrl: e.onlineMeeting.joinUrl }),
    openInOutlook: e.webLink ?? null,
  }
}

const eventPath = (id: string) => path`/events/${id}`

const getEvent = (client: Client, id: string, timeoutMs?: number) =>
  read<GraphEvent>(client, eventPath(id), {
    ...PRODUCT,
    query: { $select: FIELDS },
    ...(timeoutMs && { timeoutMs }),
  })

const refuse = (code: string, hint: string) => new MicrosoftError(code, hint)

/** Local start and end as moments; refuses an end that is not after the start. */
function span(start: string, end: string, zone: string): { from: Date; to: Date } {
  const from = instant(start, zone)
  const to = instant(end, zone)
  if (!from || !to) {
    throw refuse('no_such_time', `The clocks skip that time in ${zone}. Pick another.`)
  }
  if (to <= from) throw refuse('ends_before_it_starts', 'The end must be after the start.')
  return { from, to }
}

/** Whole days, both named, as moments. */
function days(from: string, to: string, zone: string) {
  if (to < from) throw refuse('ends_before_it_starts', 'The last day must not be before the first.')
  if (addDays(from, WINDOW_DAYS) <= to) {
    throw refuse('window_too_long', `Ask for at most ${WINDOW_DAYS} days at a time.`)
  }
  // A zone whose clocks skip midnight starts that day an hour later.
  const midnight = (date: string) =>
    (instant(`${date}T00:00`, zone) ?? instant(`${date}T01:00`, zone)) as Date
  return { from: midnight(from), to: midnight(addDays(to)) }
}

const between = (client: Client, window: { from: Date; to: Date }, max: number) =>
  list<GraphEvent>(
    client,
    path`/calendarView`,
    {
      ...PRODUCT,
      query: {
        startDateTime: window.from.toISOString(),
        endDateTime: window.to.toISOString(),
        $select: FIELDS,
        $orderby: 'start/dateTime',
        $top: '100',
      },
    },
    max
  )

const windowFields = {
  from: dateSchema.describe('The first day'),
  to: dateSchema.describe(`The last day, at most ${WINDOW_DAYS} days on`),
  timeZone: zoneSchema,
}

function listEvents(ctx: ToolCtx, client: Client): Tool {
  return readTool({
    name: 'list_events',
    title: 'Read events',
    label: 'Looking at the calendar',
    description:
      'List the events in the person’s own Outlook calendar between two days, with who organised each, who is invited and what the person answered.',
    schema: z.object(windowFields),
    async run({ from, to, timeZone }) {
      const zone = await zoneOf(ctx, timeZone)
      const { items, more } = await between(client, days(from, to, zone), EVENTS_MAX)
      return {
        timeZone: zone,
        events: items.map(e => listed(e, zone)),
        ...(more && { more: 'There are more events than these. Ask for fewer days.' }),
      }
    },
  })
}

function readEvent(ctx: ToolCtx, client: Client): Tool {
  return readTool({
    name: 'read_event',
    title: 'Read one event',
    label: 'Reading an event',
    description:
      'Read one event from the person’s own Outlook calendar: everybody invited, and its notes. Needed before changing, answering or cancelling it.',
    schema: z.object({ eventId: idSchema, timeZone: zoneSchema }),
    async run({ eventId, timeZone }) {
      const zone = await zoneOf(ctx, timeZone)
      const event = await read<GraphEvent>(client, eventPath(eventId), {
        ...PRODUCT,
        query: { $select: `${FIELDS},body` },
        headers: { Prefer: 'outlook.body-content-type="text"' },
      })
      const notes = cut((event.body?.content ?? '').trim(), BODY_MAX)
      return {
        timeZone: zone,
        event: { ...listed(event, zone), attendees: eventIn(event, zone).attendees },
        notes: notes.text,
        ...(notes.truncated && { notesCutShort: true }),
      }
    },
  })
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time such as 09:00')

function findTime(ctx: ToolCtx, client: Client): Tool {
  return readTool({
    name: 'find_time',
    title: 'Find a free time',
    label: 'Looking for a free time',
    description:
      'Find when the person is free, by their own Outlook calendar. It cannot see anybody else’s calendar: say so when others are to be invited.',
    schema: z.object({
      ...windowFields,
      minutes: z.number().int().min(5).max(1_440).describe('How long it has to be'),
      dayStarts: clock.default('09:00'),
      dayEnds: clock.default('17:00'),
      weekends: z.boolean().default(false),
    }),
    async run({ from, to, timeZone, minutes, dayStarts, dayEnds, weekends }) {
      const zone = await zoneOf(ctx, timeZone)
      const { items, more } = await between(client, days(from, to, zone), 1_000)
      if (more) throw refuse('too_many_events', 'There are too many events. Ask for fewer days.')
      const busy = items
        .filter(
          e =>
            !e.isCancelled &&
            e.responseStatus?.response !== 'declined' &&
            e.showAs !== 'free' &&
            e.showAs !== 'workingElsewhere'
        )
        .map(e => {
          if (!e.isAllDay) return { from: utc(e.start), to: utc(e.end) }
          return days(wholeDay(e.start), addDays(wholeDay(e.end), -1), zone)
        })
        .sort((a, b) => a.from.getTime() - b.from.getTime())
      const now = Date.now()
      const free: { start: string; end: string }[] = []
      for (let day = from; day <= to; day = addDays(day)) {
        if (!weekends && [0, 6].includes(weekday(day))) continue
        const opens = instant(`${day}T${dayStarts}`, zone)
        const closes = instant(`${day}T${dayEnds}`, zone)
        if (!opens || !closes) continue
        let at = Math.max(opens.getTime(), now)
        const gap = (until: number) => {
          if (until - at < minutes * 60_000) return
          free.push({ start: localTime(new Date(at), zone), end: localTime(new Date(until), zone) })
        }
        for (const b of busy) {
          if (b.to.getTime() <= at || b.from >= closes) continue
          gap(b.from.getTime())
          at = Math.max(at, b.to.getTime())
        }
        gap(closes.getTime())
      }
      return {
        timeZone: zone,
        free: free.slice(0, 40),
        ...(free.length === 0 && { hint: 'Nothing that long is free. Try other days or hours.' }),
      }
    },
  })
}

const words = (max: number) => z.string().trim().max(max)
const subjectSchema = words(200).min(1)
const attendeesSchema = z.array(addressSchema).max(PEOPLE_MAX)

const row = (label: string, value: string | string[]) => ({ label, value })
const nobody = 'Nobody'
const noSubject = '(no subject)'
const shownSubject = (subject: string) => (subject ? isolateName(subject) : noSubject)
const listOf = (addresses: readonly string[]) => (addresses.length ? [...addresses] : nobody)
const names = (event: Event) =>
  event.attendees.length ? event.attendees.map(a => person(a.name, a.address)) : nobody

const toGraph = (at: Date) => ({ dateTime: at.toISOString().slice(0, 19), timeZone: 'UTC' })
const invited = (addresses: readonly string[]) =>
  addresses.map(address => ({ type: 'required', emailAddress: { address } }))

function createEvent(ctx: ToolCtx, client: Client): Tool {
  return writeTool({
    name: 'create_event',
    title: 'Create events',
    label: 'Creating an event',
    description:
      'Create one event in the person’s own Outlook calendar. Everybody in `attendees` is sent an invitation from them at once.',
    question: 'Create this event in your Microsoft calendar, and invite everybody it names?',
    alwaysAllowWarning: INVITES_UNSEEN,
    schema: z.object({
      subject: subjectSchema,
      start: localTimeSchema,
      end: localTimeSchema,
      timeZone: zoneSchema,
      attendees: attendeesSchema.default([]).describe('The addresses to invite'),
      location: words(200).optional(),
      notes: words(5_000).optional().describe('What the invitation says'),
      onlineMeeting: z.boolean().default(false).describe('Add an online meeting to it'),
    }),
    async card(input) {
      const zone = await zoneOf(ctx, input.timeZone)
      span(input.start, input.end, zone)
      const { attendees } = input
      return {
        title: attendees.length
          ? `Create this event and invite ${people(attendees.length)}?`
          : 'Create this event in your calendar?',
        rows: [
          row('Subject', input.subject),
          row('When', sayWhen(input.start, input.end, false, zone)),
          row('Invites', listOf(attendees)),
          ...(input.location ? [row('Where', input.location)] : []),
          ...(input.onlineMeeting ? [row('Online meeting', 'Yes')] : []),
          ...(input.notes ? [row('Notes', pieces(input.notes))] : []),
        ],
        undo: attendees.length
          ? 'Cancel it. Everybody invited is told.'
          : 'Cancel it, or delete it in Outlook.',
        confirmLabel: attendees.length ? 'Create and invite' : 'Create',
      }
    },
    async run(input, call) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { from, to } = span(input.start, input.end, zone)
      const created = await read<GraphEvent>(client, path`/events`, {
        ...PRODUCT,
        method: 'POST',
        body: {
          subject: input.subject,
          start: toGraph(from),
          end: toGraph(to),
          attendees: invited(input.attendees),
          ...(input.location && { location: { displayName: input.location } }),
          ...(input.notes && { body: { contentType: 'text', content: input.notes } }),
          ...(input.onlineMeeting && { isOnlineMeeting: true }),
          // Microsoft takes two requests with one of these for the same event.
          ...(call?.idempotencyKey && { transactionId: call.idempotencyKey }),
        },
      })
      return { summary: 'Created the event', timeZone: zone, event: listed(created, zone) }
    },
  })
}

/** How an input says which event it means, so that whoever approves it reads that and not an id. */
const meant = {
  eventId: idSchema,
  subject: words(500).describe('The event’s subject now, exactly as read_event gave it'),
  start: localTimeSchema.describe('When it starts now, exactly as read_event gave it'),
  timeZone: zoneSchema,
}
const tellsSchema = attendeesSchema.describe(
  'The address of everybody invited now, as read_event gave them: they are told. Empty when nobody is.'
)

const stale = (what: string) =>
  refuse('not_as_named', `${what} Read it again with read_event, and use what it says.`)

/** The event `input` names, as it is now; refuses when the input says something else of it. */
async function named(
  client: Client,
  input: { eventId: string; subject: string; start: string },
  zone: string,
  timeoutMs?: number
) {
  const raw = await getEvent(client, input.eventId, timeoutMs)
  const event = eventIn(raw, zone)
  if (event.subject.trim() !== input.subject) throw stale('The event has another subject.')
  if (event.start !== input.start) throw stale(`The event starts at ${event.start} in ${zone}.`)
  if (raw.isCancelled) throw refuse('already_cancelled', 'This event has been cancelled.')
  if (raw.type === 'seriesMaster') {
    throw refuse('whole_series', 'This is a whole series. The person changes that in Outlook.')
  }
  return { raw, event }
}

/** An event the person organises, with everybody who would hear of a change. */
async function theirs(
  client: Client,
  input: { eventId: string; subject: string; start: string; tells: string[] },
  zone: string,
  timeoutMs?: number
) {
  const found = await named(client, input, zone, timeoutMs)
  if (found.raw.isOrganizer !== true) {
    throw refuse(
      'not_the_organiser',
      'Somebody else organises this event, so only they can change or cancel it. The person can answer it.'
    )
  }
  const { attendees } = found.event
  if (attendees.length > PEOPLE_MAX) {
    throw refuse(
      'too_many_people',
      `More than ${PEOPLE_MAX} people are invited. The person does this one in Outlook.`
    )
  }
  if (
    !sameAddresses(
      input.tells,
      attendees.map(a => a.address)
    )
  ) {
    throw stale('`tells` is not everybody who is invited.')
  }
  return found
}

const oneOfASeries = (raw: GraphEvent) =>
  raw.type === 'occurrence' || raw.type === 'exception'
    ? [row('Part of a series', 'Only this one, not the others')]
    : []

const changeSchema = z.object({
  ...meant,
  tells: tellsSchema,
  newSubject: subjectSchema.optional(),
  newStart: localTimeSchema.optional(),
  newEnd: localTimeSchema.optional(),
  newLocation: words(200).optional().describe('Empty text removes it'),
  newAttendees: attendeesSchema
    .optional()
    .describe('Everybody who should be invited from now on: whoever is left out is uninvited'),
})
type Change = z.infer<typeof changeSchema>

/** The event as it would be. */
function changed(event: Event, input: Change, zone: string) {
  if ((input.newStart === undefined) !== (input.newEnd === undefined)) {
    throw refuse('half_a_time', 'Give both newStart and newEnd, or neither.')
  }
  const time =
    input.newStart !== undefined && input.newEnd !== undefined
      ? { start: input.newStart, end: input.newEnd, ...span(input.newStart, input.newEnd, zone) }
      : null
  if (time && event.allDay) {
    throw refuse('all_day', 'This is an all-day event. The person moves it in Outlook.')
  }
  const { newSubject, newLocation, newAttendees } = input
  if (!time && [newSubject, newLocation, newAttendees].every(v => v === undefined)) {
    throw refuse('nothing_to_change', 'Say what to change.')
  }
  return { time, newSubject, newLocation, newAttendees }
}

/** What a change was approved over, beyond what its input names. */
const snapshot = ({ id: _id, ...event }: Event) => ({
  ...event,
  attendees: event.attendees.map(a => a.address),
})

function changeEvent(ctx: ToolCtx, client: Client): Tool {
  return writeTool({
    name: 'change_event',
    title: 'Change events',
    label: 'Changing an event',
    description:
      'Change one event the person organises in their own Outlook calendar: its subject, time, place or who is invited. Everybody invited is told. Read it with read_event first.',
    question: 'Change this event in your Microsoft calendar, and tell everybody it names?',
    alwaysAllowWarning: INVITES_UNSEEN,
    schema: changeSchema,
    async card(input): Promise<ToolApprovalCard> {
      const zone = await zoneOf(ctx, input.timeZone)
      const { raw, event } = await theirs(await cardClient(ctx), input, zone, CARD_MS)
      const { time, newSubject, newLocation, newAttendees } = changed(event, input, zone)
      const when = sayWhen(event.start, event.end, event.allDay, zone)
      const added = (newAttendees ?? []).filter(a => !hasAddress(event, a))
      const removed = event.attendees.filter(
        a => newAttendees && !newAttendees.some(n => sameAddresses([n], [a.address]))
      )
      return {
        title: event.attendees.length
          ? `Change this event and tell ${people(event.attendees.length)}?`
          : 'Change this event in your calendar?',
        rows: [
          newSubject === undefined
            ? row('Subject', shownSubject(event.subject))
            : { label: 'Subject', before: shownSubject(event.subject), after: newSubject },
          time
            ? { label: 'When', before: when, after: sayWhen(time.start, time.end, false, zone) }
            : row('When', when),
          ...(newLocation === undefined
            ? []
            : [{ label: 'Where', before: event.location || null, after: newLocation || null }]),
          row('Invited now', names(event)),
          ...(added.length ? [row('Invites as well', added)] : []),
          ...(removed.length
            ? [
                row(
                  'No longer invited',
                  removed.map(a => person(a.name, a.address))
                ),
              ]
            : []),
          ...oneOfASeries(raw),
        ],
        undo: 'Change it back. Everybody invited is told again.',
        confirmLabel: 'Change',
        state: snapshot(event),
      }
    },
    async run(input, call) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { event } = await theirs(client, input, zone)
      const { time, newSubject, newLocation, newAttendees } = changed(event, input, zone)
      if (
        call?.approvedState !== undefined &&
        !sameApprovalState(call.approvedState, snapshot(event))
      ) {
        throw stale('The event changed as this was approved.')
      }
      const after = await read<GraphEvent>(client, eventPath(input.eventId), {
        ...PRODUCT,
        method: 'PATCH',
        body: {
          ...(newSubject !== undefined && { subject: newSubject }),
          ...(time && { start: toGraph(time.from), end: toGraph(time.to) }),
          ...(newLocation !== undefined && { location: { displayName: newLocation } }),
          ...(newAttendees && { attendees: invited(newAttendees) }),
        },
      })
      return { summary: 'Changed the event', timeZone: zone, event: listed(after, zone) }
    },
  })
}

const hasAddress = (event: Event, address: string) =>
  event.attendees.some(a => sameAddresses([a.address], [address]))

const ANSWERS = {
  accept: { action: 'accept', said: 'Accept', done: 'Accepted the invitation' },
  maybe: { action: 'tentativelyAccept', said: 'Answer maybe to', done: 'Answered maybe' },
  decline: { action: 'decline', said: 'Decline', done: 'Declined the invitation' },
} as const

function answerInvitation(ctx: ToolCtx, client: Client): Tool {
  const invitation = async (
    c: Client,
    input: { eventId: string; subject: string; start: string; organiser: string },
    zone: string,
    timeoutMs?: number
  ) => {
    const found = await named(c, input, zone, timeoutMs)
    const { organizer } = found.event
    if (found.raw.isOrganizer || !organizer) {
      throw refuse(
        'not_an_invitation',
        'The person organises this event: there is nobody to answer.'
      )
    }
    if (!sameAddresses([organizer.address], [input.organiser])) {
      throw stale('Somebody else organises the event.')
    }
    return { ...found, organizer }
  }
  return writeTool({
    name: 'answer_invitation',
    title: 'Answer invitations',
    label: 'Answering an invitation',
    description:
      'Accept, answer maybe to, or decline one event the person was invited to in their own Outlook calendar. The organiser is told. Read it with read_event first.',
    question: 'Answer this invitation from your Microsoft calendar, and tell its organiser?',
    schema: z.object({
      ...meant,
      organiser: addressSchema.describe('The organiser’s address, as read_event gave it'),
      answer: z.enum(['accept', 'maybe', 'decline']),
      message: words(1_000).optional().describe('What to tell the organiser'),
    }),
    async card(input) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { raw, event, organizer } = await invitation(
        await cardClient(ctx),
        input,
        zone,
        CARD_MS
      )
      return {
        title: `${ANSWERS[input.answer].said} this invitation?`,
        rows: [
          row('Subject', shownSubject(event.subject)),
          row('When', sayWhen(event.start, event.end, event.allDay, zone)),
          row('Organiser', person(organizer.name, organizer.address)),
          ...(input.message ? [row('Your message', input.message)] : []),
          ...oneOfASeries(raw),
        ],
        undo: 'Answer it again. The organiser is told again.',
        confirmLabel: ANSWERS[input.answer].said.replace('Answer maybe to', 'Answer maybe'),
      }
    },
    async run(input) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { raw } = await invitation(client, input, zone)
      const { action, done } = ANSWERS[input.answer]
      await send(client, `${eventPath(input.eventId)}/${action}`, {
        ...PRODUCT,
        method: 'POST',
        // Microsoft refuses an answer sent to an organiser who asked for none.
        body: { comment: input.message ?? '', sendResponse: raw.responseRequested !== false },
      })
      return { summary: done }
    },
  })
}

function cancelEvent(ctx: ToolCtx, client: Client): Tool {
  return writeTool({
    name: 'cancel_event',
    title: 'Cancel events',
    label: 'Cancelling an event',
    description:
      'Cancel one event the person organises in their own Outlook calendar. Everybody invited is told, and it leaves their calendars. Read it with read_event first.',
    question: 'Cancel this event in your Microsoft calendar, and tell everybody it names?',
    schema: z.object({
      ...meant,
      tells: tellsSchema,
      message: words(1_000).optional().describe('What to tell everybody invited'),
    }),
    async card(input) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { raw, event } = await theirs(await cardClient(ctx), input, zone, CARD_MS)
      return {
        title: event.attendees.length
          ? `Cancel this event and tell ${people(event.attendees.length)}?`
          : 'Cancel this event?',
        rows: [
          row('Subject', shownSubject(event.subject)),
          row('When', sayWhen(event.start, event.end, event.allDay, zone)),
          row('Tells', names(event)),
          ...(input.message ? [row('Your message', input.message)] : []),
          ...oneOfASeries(raw),
        ],
        undo: false,
        confirmLabel: 'Cancel the event',
      }
    },
    async run(input) {
      const zone = await zoneOf(ctx, input.timeZone)
      const { event } = await theirs(client, input, zone)
      // Microsoft cancels only what somebody was invited to; the rest is deleted.
      if (event.attendees.length === 0) {
        await send(client, eventPath(input.eventId), { ...PRODUCT, method: 'DELETE' })
      } else {
        await send(client, `${eventPath(input.eventId)}/cancel`, {
          ...PRODUCT,
          method: 'POST',
          body: { comment: input.message ?? '' },
        })
      }
      return { summary: 'Cancelled the event' }
    },
  })
}

export const calendarTools = (ctx: ToolCtx, client: Client): Tool[] => [
  listEvents(ctx, client),
  readEvent(ctx, client),
  findTime(ctx, client),
  createEvent(ctx, client),
  changeEvent(ctx, client),
  answerInvitation(ctx, client),
  cancelEvent(ctx, client),
]

export const CALENDAR: Omit<IntegrationProduct, 'tools'> = {
  title: 'Calendar',
  scopes: ['Calendars.ReadWrite'],
  permissions: ['Can read, create, change, answer and cancel events in your own calendar'],
}
