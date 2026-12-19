import { loadEvents, loadConversations, loadReports, type EventType } from './store';
import { DIMENSIONS } from './scoring';

const count = (events: { type: EventType }[], type: EventType) => events.filter(e => e.type === type).length;

export interface Metric {
  id: 'completion' | 'readRate' | 'helpClick' | 'turns';
  value: number | null;
  primary: number;
  secondary: number;
  available: boolean;
}

/** Returns stable IDs and raw values only; presentation and number formatting belong to the current locale. */
export function computeMetrics() {
  const events = loadEvents();
  const conversations = loadConversations();
  const reports = loadReports();

  const started = count(events, 'assess_start');
  const submitted = count(events, 'assess_submit');
  const read = reports.filter(r => r.read).length;
  const helpClicks = count(events, 'help_click');
  const turns = count(events, 'talk_turn');
  const blocked = count(events, 'talk_blocked');
  const sends = count(events, 'talk_send');
  const chats = conversations.length;

  const completion = started ? submitted / started : null;
  const readRate = submitted ? read / submitted : null;
  const avgTurns = chats ? turns / chats : null;

  const dimensionAverages = DIMENSIONS.map(d => {
    const normalizedScores: number[] = [];
    for (const r of reports) {
      const matching = r.report.dimensions.filter(
        x => x.complete && (x.signal === d.id || x.id === d.id),
      );
      for (const dim of matching) {
        const minVal = dim.total;
        const maxVal = dim.maxScore ?? dim.total * 5;
        const span = Math.max(1, maxVal - minVal);
        // Normalize onto 5..25 equivalent scale so 5-item and 10-item dimensions combine smoothly
        normalizedScores.push(5 + ((dim.score - minVal) / span) * 20);
      }
    }
    return {
      id: d.id,
      average: normalizedScores.length ? normalizedScores.reduce((s, v) => s + v, 0) / normalizedScores.length : null,
      samples: normalizedScores.length,
    };
  });

  const days = new Map<string, number>();
  events.forEach(e => { const d = e.at.slice(0, 10); days.set(d, (days.get(d) || 0) + 1); });
  const timeline = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([date, n]) => ({ date, count: n }));

  const metrics: Metric[] = [
    { id: 'completion', value: completion === null ? null : completion * 100, primary: submitted, secondary: started, available: started > 0 },
    { id: 'readRate', value: readRate === null ? null : readRate * 100, primary: read, secondary: submitted, available: submitted > 0 },
    { id: 'helpClick', value: helpClicks, primary: helpClicks, secondary: chats, available: true },
    { id: 'turns', value: avgTurns, primary: turns, secondary: chats, available: chats > 0 },
  ];

  const funnel = [
    { id: 'assessStart', n: started },
    { id: 'reportSubmit', n: submitted },
    { id: 'reportRead', n: read },
    { id: 'talkOpen', n: count(events, 'talk_open') },
    { id: 'firstSend', n: sends },
    { id: 'helpClick', n: helpClicks },
  ];

  return { metrics, funnel, dimensionAverages, timeline, totals: { reports: reports.length, conversations: chats, events: events.length, blocked, turns, helpClicks }, hasData: events.length > 0 || reports.length > 0 || chats > 0 };
}
