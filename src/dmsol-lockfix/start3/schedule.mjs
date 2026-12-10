import {setTimeout as delay} from 'node:timers/promises';
import {HOURS, DAY, SHIFT, checkSlot} from '../core.mjs';

export const BROWSER_LEAD_MS = 12 * 60000;
export const PROMOTION_LEAD_MS = 11 * 60000;
export const ROUND_MS = 60000;

export function browserOpenAt(startAt) {
  checkSlot(startAt);
  return startAt - BROWSER_LEAD_MS;
}

export function canPromoteTrial(startAt, now = Date.now()) {
  return now >= startAt - PROMOTION_LEAD_MS && now < startAt + ROUND_MS;
}

export function chooseSlot(now = Date.now(), afterSlot = -Infinity) {
  const reference = Math.max(now, afterSlot);
  const day = Math.floor((reference + SHIFT) / DAY) * DAY - SHIFT;
  for (const offset of [0, DAY]) {
    const slot = HOURS.map(hour => day + offset + hour * 3600000)
      .find(at => at > afterSlot && now < at + ROUND_MS);
    if (slot !== undefined) return slot;
  }
  throw Error('INVALID_SLOT');
}

export async function waitForBrowserOpen({startAt, cancelled = () => false, now = Date.now, sleep = delay}) {
  const scheduledAt = browserOpenAt(startAt), beganAt = now();
  while (!cancelled() && now() < scheduledAt) await sleep(Math.max(1, Math.min(250, scheduledAt - now())));
  const state = cancelled() ? 'stopped' : now() >= startAt + ROUND_MS ? 'missed-slot' :
    beganAt <= scheduledAt ? 'opening-on-schedule' : 'opening-late';
  return {mode: 'start3-48', slotAt: startAt, scheduledAt, waitingStartedAt: beganAt,
    requestedAt: ['stopped', 'missed-slot'].includes(state) ? null : now(), state};
}
