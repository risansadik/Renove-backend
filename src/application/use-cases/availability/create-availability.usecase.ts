import type { IAvailabilityRepository, ISlotRepository } from "../../../domain/repositories/availability.repository";
import { SlotGenerator } from "../../../shared/utils/slot-generator";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { addDays, startOfDay } from "date-fns";
import { AppError } from "../../../shared/utils/AppError";
import { HttpStatus } from "../../../shared/constants/index";

import type { CreateAvailabilityDTO, ICreateAvailabilityUseCase } from "../../interfaces/availability/IAvailabilityUseCase";
import { inject, injectable } from "inversify";
import { TYPES } from "../../../shared/constants/tokens";


@injectable()
export class CreateAvailabilityUseCase implements ICreateAvailabilityUseCase {
  constructor(
    @inject(TYPES.AvailabilityRepository) private readonly _availabilityRepo: IAvailabilityRepository,
    @inject(TYPES.SlotRepository) private readonly _slotRepo: ISlotRepository
  ) { }

  async execute(data: CreateAvailabilityDTO) {
    const genStartDate = fromZonedTime(
      startOfDay(toZonedTime(new Date(), "Asia/Kolkata")),
      "Asia/Kolkata"
    );
    const genEndDate = data.endDate ? new Date(data.endDate) : addDays(genStartDate, 60);

    // 1. Generate proposed slots
    const slotsToCreate = SlotGenerator.generateSlots(
      data.recurrenceRule,
      genStartDate,
      genEndDate,
      data.startTime,
      data.endTime
    );

    if (slotsToCreate.length === 0) {
      throw new AppError("No valid slots generated with the provided recurrence rule", HttpStatus.BAD_REQUEST);
    }

    // 2. Fetch existing slots for this therapist that fall in the range
    const existingSlots = await this._slotRepo.findByTherapistIdAndDateRange(
      data.therapistId,
      genStartDate,
      genEndDate
    );

    // Filter for active conflicting slots: AVAILABLE, RESERVED, BOOKED
    const conflictingStatuses = ["AVAILABLE", "RESERVED", "BOOKED"];
    const activeExistingSlots = existingSlots.filter(s => conflictingStatuses.includes(s.status));

    // 3. Validate against overlaps
    for (const proposed of slotsToCreate) {
      const proposedStart = proposed.start;
      const proposedEnd = proposed.end;

      const overlap = activeExistingSlots.find(existing => {
        return proposedStart < existing.endTime && proposedEnd > existing.startTime;
      });

      if (overlap) {
        const dateStr = proposedStart.toLocaleDateString(undefined, { dateStyle: "medium" });
        const timeStr = `${proposedStart.toLocaleTimeString(undefined, { timeStyle: "short" })} - ${proposedEnd.toLocaleTimeString(undefined, { timeStyle: "short" })}`;
        throw new AppError(
          `Cannot create availability: slot on ${dateStr} from ${timeStr} overlaps with an existing slot in your schedule.`,
          HttpStatus.BAD_REQUEST
        );
      }
    }

    // 4. Create availability if validation passes
    const availability = await this._availabilityRepo.create({
      ...data,
      timezone: "Asia/Kolkata",
      isActive: true
    });

    // 5. Persist slots
    const slotEntities = slotsToCreate.map(slot => ({
      therapistId: data.therapistId,
      availabilityId: availability.id,
      startTime: slot.start,
      endTime: slot.end,
      status: "AVAILABLE" as const
    }));


    if (slotEntities.length > 0) {
      await this._slotRepo.createMany(slotEntities);
    }

    return availability;
  }
}
