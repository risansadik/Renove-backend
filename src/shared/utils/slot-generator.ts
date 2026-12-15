import * as rruleModule from "rrule";
import type { RRule } from "rrule";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { startOfDay, addDays } from "date-fns";

const rrulePkg = rruleModule as unknown as {
  default?: {
    default?: { rrulestr: (s: string) => RRule };
    rrulestr?: (s: string) => RRule;
  };
  rrulestr?: (s: string) => RRule;
};

const rrulestr = (
  rrulePkg.default?.default?.rrulestr ||
  rrulePkg.default?.rrulestr ||
  rrulePkg.rrulestr
)!;

const TIMEZONE = "Asia/Kolkata";

export class SlotGenerator {
  static generateSlots(
    ruleStr: string,
    startDate: Date,
    endDate: Date,
    startTimeStr: string,
    endTimeStr: string
  ): { start: Date; end: Date }[] {
    const localStart = toZonedTime(startDate, TIMEZONE);
    const localEnd = toZonedTime(endDate, TIMEZONE);

    let finalRuleStr = ruleStr;

    if (!ruleStr.includes("DTSTART")) {
      const dtStart = startOfDay(localStart);
      const year = dtStart.getFullYear();
      const month = String(dtStart.getMonth() + 1).padStart(2, "0");
      const day = String(dtStart.getDate()).padStart(2, "0");

      const rrulePart = ruleStr.startsWith("RRULE:")
        ? ruleStr
        : `RRULE:${ruleStr}`;

      finalRuleStr = `DTSTART:${year}${month}${day}T000000\n${rrulePart}`;
    }

    const rule = rrulestr(finalRuleStr);

    const occurrences = rule.between(
      startOfDay(localStart),
      addDays(startOfDay(localEnd), 1),
      true
    );

    const [startH, startM] = startTimeStr.split(":").map(Number);
    const [endH, endM] = endTimeStr.split(":").map(Number);

    const now = new Date();
    const slots: { start: Date; end: Date }[] = [];

    for (const occurrence of occurrences) {
      const localDate = toZonedTime(occurrence, TIMEZONE);
      const year = localDate.getFullYear();
      const month = String(localDate.getMonth() + 1).padStart(2, "0");
      const day = String(localDate.getDate()).padStart(2, "0");

      const startLocal = new Date(
        year, month ? Number(month) - 1 : 0, day ? Number(day) : 1,
        startH, startM, 0, 0
      );

      const endLocal = new Date(
        year, Number(month) - 1, Number(day),
        endH, endM, 0, 0
      );

      const slotStart = fromZonedTime(startLocal, TIMEZONE);
      const slotEnd = fromZonedTime(endLocal, TIMEZONE);

      if (slotEnd > slotStart && slotStart > now) {
        slots.push({ start: slotStart, end: slotEnd });
      }
    }

    return slots;
  }
}
