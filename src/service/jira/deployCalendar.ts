import { IssueObject } from "./jiraClient";
import { FEATURE_TEAM_FIELD } from "./jiraService";

export const DEPLOY_DATE_FIELD = "customfield_11590";
const DEPLOYMENT_TIME_FIELD = "customfield_11596";
const DEFAULT_DEPLOY_MINUTES = 30;
export const DEPLOY_ACCEPTED_STATUS = "Accepted [PROD]";
const DEPLOY_TIMEZONE = "Europe/Warsaw";
const DAY_START_MINUTES = 7 * 60;
const DAY_END_MINUTES = 17 * 60;
const SLOT_MINUTES = 30;
const BEST_HOURS_PER_DAY = 3;
const OUR_FEATURE_TEAM = "TNT";
const SUNDAY = 0;
const FRIDAY = 5;
const SATURDAY = 6;

export const deployCalendarJql = (days: number) =>
  `project = "TR" AND issuetype = "Deploy" AND cf[11590] >= startOfDay() AND cf[11590] < startOfDay("+${days}d") AND status NOT IN ("Deployed [PROD]", Closed, Cancelled) ORDER BY cf[11590] ASC`;

export const DEPLOY_CALENDAR_FIELDS = [
  "summary",
  "status",
  "assignee",
  DEPLOY_DATE_FIELD,
  DEPLOYMENT_TIME_FIELD,
  FEATURE_TEAM_FIELD,
];

type SlotState = "free" | "pending" | "reserved";

interface CalendarDeploy {
  key: string;
  summary: string;
  status: string;
  assignee: string | null;
  featureTeam: string | null;
  ourTeam: boolean;
  time: string;
  duration: string;
  accepted: boolean;
}

// The same deploy is repeated in every slot it occupies; `continued` marks
// the slots after the one it starts in.
interface SlotDeploy extends CalendarDeploy {
  continued: boolean;
}

interface CalendarSlot {
  label: string;
  startMinutes: number;
  deploys: SlotDeploy[];
  acceptedCount: number;
  pendingCount: number;
  state: SlotState;
  past: boolean;
  isHour: boolean;
  freeze: boolean;
}

interface HourWindow {
  date: string;
  dayLabel: string;
  label: string;
  freeSlots: number;
  acceptedCount: number;
  pendingCount: number;
}

interface CalendarDay {
  date: string;
  label: string;
  isToday: boolean;
  freeze: boolean;
  slots: CalendarSlot[];
  acceptedCount: number;
  pendingCount: number;
  freeSlots: number;
  bestHours: HourWindow[];
}

const localPartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: DEPLOY_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dayLabelFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
});

const toLocal = (date: Date) => {
  const p = Object.fromEntries(
    localPartsFormatter.formatToParts(date).map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
};

const pad = (n: number) => n.toString().padStart(2, "0");
const minutesToLabel = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// Calendar arithmetic on plain dates, done in UTC so DST never shifts the day.
const addDays = (isoDate: string, days: number) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days));
};

const formatDuration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
};

const countDeploys = (slots: CalendarSlot[], accepted: boolean) =>
  new Set(
    slots.flatMap((s) => s.deploys.filter((d) => d.accepted === accepted).map((d) => d.key)),
  ).size;

const slotState = (accepted: number, pending: number): SlotState =>
  accepted > 0 ? "reserved" : pending > 0 ? "pending" : "free";

const compareWindows = (a: HourWindow, b: HourWindow) =>
  b.freeSlots - a.freeSlots ||
  a.acceptedCount - b.acceptedCount ||
  a.pendingCount - b.pendingCount ||
  a.date.localeCompare(b.date) ||
  a.label.localeCompare(b.label);

export const buildDeployCalendar = (
  issues: IssueObject[],
  days: number,
  now: Date = new Date(),
) => {
  const today = toLocal(now);
  const calendarDays: CalendarDay[] = [];

  for (let i = 0; i < days; i++) {
    const utcDay = addDays(today.date, i);
    const dow = utcDay.getUTCDay();
    if (dow === SUNDAY || dow === SATURDAY) continue;
    const date = utcDay.toISOString().slice(0, 10);
    const freeze = dow === FRIDAY;
    const slots: CalendarSlot[] = [];
    for (let m = DAY_START_MINUTES; m < DAY_END_MINUTES; m += SLOT_MINUTES) {
      slots.push({
        label: minutesToLabel(m),
        startMinutes: m,
        deploys: [],
        acceptedCount: 0,
        pendingCount: 0,
        state: "free",
        past: date === today.date && m + SLOT_MINUTES <= today.minutes,
        isHour: m % 60 === 0,
        freeze,
      });
    }
    calendarDays.push({
      date,
      label: dayLabelFormatter.format(utcDay),
      isToday: date === today.date,
      freeze,
      slots,
      acceptedCount: 0,
      pendingCount: 0,
      freeSlots: 0,
      bestHours: [],
    });
  }

  const daysByDate = new Map(calendarDays.map((d) => [d.date, d]));
  const hidden: CalendarDeploy[] = [];

  for (const issue of issues) {
    const raw = issue.fields[DEPLOY_DATE_FIELD];
    if (!raw) continue;
    const start = new Date(raw);
    const local = toLocal(start);
    const rawDuration = Number(issue.fields[DEPLOYMENT_TIME_FIELD]);
    const hasDuration = Number.isFinite(rawDuration) && rawDuration > 0;
    const durationMinutes = hasDuration ? rawDuration : DEFAULT_DEPLOY_MINUTES;
    const end = toLocal(new Date(start.getTime() + durationMinutes * 60_000));
    const status: string = issue.fields.status?.name ?? "Unknown";
    const featureTeam: string | null = issue.fields[FEATURE_TEAM_FIELD]?.value ?? null;
    const deploy: CalendarDeploy = {
      key: issue.key,
      summary: issue.fields.summary,
      status,
      assignee: issue.fields.assignee?.displayName ?? null,
      featureTeam,
      ourTeam: featureTeam === OUR_FEATURE_TEAM,
      time: `${local.date} ${minutesToLabel(local.minutes)}–${minutesToLabel(end.minutes)}`,
      duration: hasDuration
        ? formatDuration(durationMinutes)
        : `${formatDuration(durationMinutes)} (domyślnie, brak Deployment Time)`,
      accepted: status === DEPLOY_ACCEPTED_STATUS,
    };
    const day = daysByDate.get(local.date);
    const endMinutes = local.minutes + durationMinutes;
    if (!day || endMinutes <= DAY_START_MINUTES || local.minutes >= DAY_END_MINUTES) {
      hidden.push(deploy);
      continue;
    }
    if (deploy.accepted) day.acceptedCount++;
    else day.pendingCount++;
    for (const slot of day.slots) {
      const slotEnd = slot.startMinutes + SLOT_MINUTES;
      if (slotEnd <= local.minutes || slot.startMinutes >= endMinutes) continue;
      slot.deploys.push({ ...deploy, continued: slot.startMinutes > local.minutes });
      if (deploy.accepted) slot.acceptedCount++;
      else slot.pendingCount++;
    }
  }

  const allWindows: HourWindow[] = [];
  for (const day of calendarDays) {
    for (const slot of day.slots) {
      slot.state = slotState(slot.acceptedCount, slot.pendingCount);
      if (!day.freeze && !slot.past && slot.acceptedCount === 0) day.freeSlots++;
    }
    if (day.freeze) continue;
    const slotsPerHour = 60 / SLOT_MINUTES;
    const windows: HourWindow[] = [];
    for (let i = 0; i < day.slots.length; i += slotsPerHour) {
      const hourSlots = day.slots.slice(i, i + slotsPerHour).filter((s) => !s.past);
      const freeSlots = hourSlots.filter((s) => s.acceptedCount === 0).length;
      if (freeSlots === 0) continue;
      const start = day.slots[i].startMinutes;
      windows.push({
        date: day.date,
        dayLabel: day.label,
        label: `${minutesToLabel(start)}–${minutesToLabel(start + 60)}`,
        freeSlots,
        acceptedCount: countDeploys(hourSlots, true),
        pendingCount: countDeploys(hourSlots, false),
      });
    }
    windows.sort(compareWindows);
    day.bestHours = windows.slice(0, BEST_HOURS_PER_DAY);
    allWindows.push(...windows);
  }
  allWindows.sort(compareWindows);

  return {
    timezone: DEPLOY_TIMEZONE,
    range: `${minutesToLabel(DAY_START_MINUTES)}–${minutesToLabel(DAY_END_MINUTES)}`,
    slotMinutes: SLOT_MINUTES,
    days: calendarDays,
    rows: (calendarDays[0]?.slots ?? []).map((s, idx) => ({
      label: s.label,
      isHour: s.isHour,
      cells: calendarDays.map((d) => d.slots[idx]),
    })),
    bestWindow: allWindows[0] ?? null,
    acceptedTotal: calendarDays.reduce((n, d) => n + d.acceptedCount, 0),
    pendingTotal: calendarDays.reduce((n, d) => n + d.pendingCount, 0),
    hidden,
  };
};
