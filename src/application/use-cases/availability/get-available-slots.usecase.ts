import { inject, injectable } from "inversify";
import type { IAvailabilityRepository, ISlotRepository } from "../../../domain/repositories/availability.repository";
import { IGetAvailableSlotsUseCase } from "../../interfaces/availability/IAvailabilityUseCase";
import { TYPES } from "../../../shared/constants/tokens";
import { TherapistSlotEntity } from "../../../domain/entities/TherapistAvailability.entity";
import { SlotGenerator } from "../../../shared/utils/slot-generator";
import { addDays, startOfDay, isBefore } from "date-fns";

@injectable()
export class GetAvailableSlotsUseCase implements IGetAvailableSlotsUseCase {
  constructor(
    @inject(TYPES.SlotRepository) private readonly _slotRepo: ISlotRepository,
    @inject(TYPES.AvailabilityRepository) private readonly _availabilityRepo: IAvailabilityRepository
  ) {}

  async execute({ therapistId, startDate, endDate }: { therapistId: string; startDate: Date; endDate: Date }): Promise<TherapistSlotEntity[]> {
    await this.syncFutureSlots(therapistId, startDate, endDate);
    return await this._slotRepo.findAvailable(therapistId, startDate, endDate);
  }

  public async syncFutureSlots(therapistId: string, startDate?: Date, endDate?: Date): Promise<void> {
    const rules = await this._availabilityRepo.findByTherapistId(therapistId);
    const activeRules = rules.filter(r => r.isActive);
    if (activeRules.length === 0) return;

    const now = new Date();
    const effectiveStart = startDate ?? now;
    const windowStart = startOfDay(isBefore(effectiveStart, now) ? effectiveStart : now);
    const defaultEnd = addDays(windowStart, 30);
    const effectiveEnd = endDate ?? defaultEnd;
    const windowEnd = defaultEnd > effectiveEnd ? defaultEnd : addDays(effectiveEnd, 7);

    // Fetch existing slots in window to avoid duplicating or conflicting
    const existingSlots = await this._slotRepo.findByTherapistIdAndDateRange(
      therapistId,
      windowStart,
      windowEnd
    );
    const existingTimeSet = new Set(existingSlots.map(s => s.startTime.getTime()));

    const slotsToCreate: TherapistSlotEntity[] = [];

    for (const rule of activeRules) {
      const ruleEnd = rule.endDate && rule.endDate < windowEnd ? rule.endDate : windowEnd;
      if (ruleEnd < windowStart) continue;

      const generated = SlotGenerator.generateSlots(
        rule.recurrenceRule,
        windowStart,
        ruleEnd,
        rule.startTime,
        rule.endTime
      );

      for (const slot of generated) {
        const timeKey = slot.start.getTime();
        if (!existingTimeSet.has(timeKey)) {
          existingTimeSet.add(timeKey);
          slotsToCreate.push({
            therapistId,
            availabilityId: rule.id!,
            startTime: slot.start,
            endTime: slot.end,
            status: "AVAILABLE",
          });
        }
      }
    }

    if (slotsToCreate.length > 0) {
      await this._slotRepo.createMany(slotsToCreate);
    }
  }

  public async syncAllTherapistsFutureSlots(daysAhead: number = 30): Promise<number> {
    const activeRules = await this._availabilityRepo.findAllActiveRules();
    if (activeRules.length === 0) return 0;

    const now = new Date();
    const windowStart = startOfDay(now);
    const windowEnd = addDays(windowStart, daysAhead);

    let totalCreated = 0;

    // Group rules by therapist
    const therapistMap = new Map<string, typeof activeRules>();
    for (const rule of activeRules) {
      const list = therapistMap.get(rule.therapistId) ?? [];
      list.push(rule);
      therapistMap.set(rule.therapistId, list);
    }

    for (const [therapistId, rules] of therapistMap.entries()) {
      const existingSlots = await this._slotRepo.findByTherapistIdAndDateRange(
        therapistId,
        windowStart,
        windowEnd
      );
      const existingTimeSet = new Set(existingSlots.map(s => s.startTime.getTime()));
      const slotsToCreate: TherapistSlotEntity[] = [];

      for (const rule of rules) {
        const ruleEnd = rule.endDate && rule.endDate < windowEnd ? rule.endDate : windowEnd;
        if (ruleEnd < windowStart) continue;

        const generated = SlotGenerator.generateSlots(
          rule.recurrenceRule,
          windowStart,
          ruleEnd,
          rule.startTime,
          rule.endTime
        );

        for (const slot of generated) {
          const timeKey = slot.start.getTime();
          if (!existingTimeSet.has(timeKey)) {
            existingTimeSet.add(timeKey);
            slotsToCreate.push({
              therapistId,
              availabilityId: rule.id!,
              startTime: slot.start,
              endTime: slot.end,
              status: "AVAILABLE",
            });
          }
        }
      }

      if (slotsToCreate.length > 0) {
        await this._slotRepo.createMany(slotsToCreate);
        totalCreated += slotsToCreate.length;
      }
    }

    return totalCreated;
  }
}
