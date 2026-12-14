import ICAL from 'ical.js';
import { digest, meeting, occurrence } from './providers';
import type { ImportBatch } from './meetings';

type Time = InstanceType<typeof ICAL.Time>;
type Component = InstanceType<typeof ICAL.Component>;
function stamp(time: Time, event: Component, property = 'dtstart') {
  if (time.zone !== ICAL.Timezone.localTimezone) return time.toUnixTime() * 1000;
  const zone = event.getFirstProperty(property)?.getParameter('tzid');
  if (!zone) return time.toJSDate().getTime();
  // Many exported files use an IANA name without a VTIMEZONE. Resolve each
  // occurrence in wall time so weekly meetings keep their hour across DST.
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: String(zone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const target = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(fmt.formatToParts(guess).map((x) => [x.type, Number(x.value)]));
    const difference = target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    if (!difference) return guess;
    guess += difference;
  }
  throw Error('Invalid local time');
}
export function parseInvites(text: string, now: number, email = ''): ImportBatch {
  const calendar = new ICAL.Component(ICAL.parse(text.trim()));
  const components = calendar.getAllSubcomponents('vevent');
  if (calendar.name !== 'vcalendar' || !components.length) throw Error('No events');
  const cancel = String(calendar.getFirstPropertyValue('method')).toUpperCase() === 'CANCEL';
  const entries = new Map<string, ImportBatch['events'][number]>();
  const remove: string[] = [],
    replaceSeries: string[] = [];
  // Process overrides last, including isolated occurrence cancellations.
  components.sort((a, b) => Number(a.hasProperty('recurrence-id')) - Number(b.hasProperty('recurrence-id')));
  let iterations = 0;
  for (const component of components) {
    const e = new ICAL.Event(component, { exceptions: [] });
    if (!e.uid) throw Error('Missing event identifier');
    const original = e.recurrenceId ? stamp(e.recurrenceId, component, 'recurrence-id') : undefined;
    if (original === undefined) replaceSeries.push(digest(e.uid));
    else {
      const key = occurrence(e.uid, original);
      entries.delete(key);
      remove.push(key);
    }
    const attendees = component.getAllProperties('attendee');
    const declined = attendees.some(
      (a) =>
        String(a.getParameter('partstat')).toUpperCase() === 'DECLINED' &&
        (email
          ? String(a.getFirstValue())
              .replace(/^mailto:/i, '')
              .toLowerCase() === email.toLowerCase()
          : attendees.length === 1),
    );
    if (
      cancel ||
      String(component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED' ||
      declined ||
      e.startDate.isDate
    )
      continue;
    function add(start: Time, end: Time, instance?: number) {
      const from = stamp(start, component);
      const to = stamp(end, component, component.hasProperty('dtend') ? 'dtend' : 'dtstart');
      if (to <= from || from < 0) return;
      const item = meeting(e.uid, e.summary, from, to, instance);
      entries.set(item.key, item);
      if (entries.size > 5000) throw Error('Too many meetings');
    }
    if (!e.isRecurring()) add(e.startDate, e.endDate, original);
    else {
      const it = e.iterator();
      for (let date = it.next(); date; date = it.next()) {
        if (++iterations > 50000) throw Error('Too many occurrences');
        const from = stamp(date, component);
        if (from > now + 366 * 86400000) break;
        if (from < now - 30 * 86400000) continue;
        const { startDate, endDate } = e.getOccurrenceDetails(date);
        add(startDate, endDate, from);
      }
    }
  }
  return { events: [...entries.values()], remove, replaceSeries };
}
