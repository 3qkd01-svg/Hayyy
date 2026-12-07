const OFFSET = 7 * 3600000;
export const HOURS = Object.freeze([11, 13, 15, 17, 19, 21]);
export const OPENING_GRACE_MS = 30000;

// Fixed UTC+7, independent of the VPS time zone. A late startup does not
// replay an earlier :55 occurrence; the manual launcher remains available.
export function nextOpening(now) {
  if (!Number.isFinite(now)) throw Error('INVALID_TIME');
  const date = new Date(now + OFFSET);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - OFFSET;
  for (let day = 0; day < 2; day++) for (const hour of HOURS) {
    const slotAt = midnight + day * 86400000 + hour * 3600000;
    const openAt = slotAt - 5 * 60000;
    if (openAt >= now) return {openAt, slotAt};
  }
  throw Error('INVALID_TIME');
}

export function hanoiTime(now) {
  return new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'}).format(now);
}

// The selected occurrence is consumed before awaiting the callback. Repeated
// ticks and a backwards clock correction cannot create duplicate launches.
export class OpeningSchedule {
  constructor({now = Date.now, onDue, onChange = () => {}}) {
    this.now = now;
    this.onDue = onDue;
    this.onChange = onChange;
    this.target = nextOpening(now());
    this.busy = false;
    this.stopped = false;
  }
  stop() { this.stopped = true; }
  async tick() {
    if (this.stopped || this.busy || this.now() < this.target.openAt) return;
    this.busy = true;
    const target = this.target;
    this.target = nextOpening(Math.max(this.now(), target.openAt) + 1);
    try {
      if (this.now() - target.openAt <= OPENING_GRACE_MS) await this.onDue(target);
      // Allow normal scheduling jitter, but skip a long-missed opening after sleep.
    } finally {
      this.target = nextOpening(Math.max(this.now(), this.target.openAt));
      this.busy = false;
      if (!this.stopped) this.onChange(this.target);
    }
  }
}
