import {setTimeout as delay} from 'node:timers/promises';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;
const HANOI_OFFSET_MS = 7 * HOUR_MS;

export function createHourlySchedule(startedAt = Date.now()) {
  const day = Math.floor((startedAt + HANOI_OFFSET_MS) / DAY_MS) * DAY_MS - HANOI_OFFSET_MS;
  const stopAt = day + 22 * HOUR_MS + 10 * MINUTE_MS;
  const slots = Array.from({length: 13}, (_, index) => day + (10 + index) * HOUR_MS);
  const openAt = startAt => startAt - 10 * MINUTE_MS;
  const endAt = startAt => startAt + 8 * MINUTE_MS;

  function current(now = Date.now()) {
    return slots.find(slot => now >= openAt(slot) && now < endAt(slot)) ?? null;
  }

  function next(now = Date.now(), afterSlot = -Infinity) {
    if (now >= stopAt) return null;
    return slots.find(slot => slot > afterSlot && now < endAt(slot)) ?? null;
  }

  function trialDeadline(now = Date.now(), maximumMs = 900_000) {
    const nextOpening = slots.map(openAt).find(at => at > now) ?? stopAt;
    return Math.min(now + maximumMs, nextOpening, stopAt);
  }

  async function waitUntil(at, {cancelled = () => false, now = Date.now, sleep = delay} = {}) {
    while (!cancelled() && now() < at) await sleep(Math.max(1, Math.min(250, at - now())));
  }

  async function waitForOpen({startAt, cancelled = () => false, now = Date.now, sleep = delay}) {
    const scheduledAt = openAt(startAt);
    const beganAt = now();
    await waitUntil(scheduledAt, {cancelled, now, sleep});
    const state = cancelled() ? 'stopped' : now() >= endAt(startAt) ? 'missed-slot' :
      beganAt <= scheduledAt ? 'opening-on-schedule' : 'opening-late';
    return {mode: 'hourly-50', slotAt: startAt, scheduledAt, waitingStartedAt: beganAt,
      requestedAt: ['stopped', 'missed-slot'].includes(state) ? null : now(), state};
  }

  return {slots, stopAt, openAt, endAt, current, next, trialDeadline, waitForOpen, waitUntil};
}
