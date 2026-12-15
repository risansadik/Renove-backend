import cron from "node-cron";
import { appContainer } from "./di/container";
import { ExpirePaymentUseCase } from "../application/use-cases/payment/expire-payment.usecase";
import { GetAvailableSlotsUseCase } from "../application/use-cases/availability/get-available-slots.usecase";
import { TYPES } from "../shared/constants/tokens";
import { ILogger } from "../application/interfaces/services/ILoggerService";
import type { ISlotRepository } from "../domain/repositories/availability.repository";

export const initCronJobs = () => {
  const expirePaymentUC = appContainer.get<ExpirePaymentUseCase>(TYPES.ExpirePaymentUseCase);
  const getAvailableSlotsUC = appContainer.get<GetAvailableSlotsUseCase>(TYPES.GetAvailableSlotsUseCase);
  const slotRepo = appContainer.get<ISlotRepository>(TYPES.SlotRepository);
  const logger = appContainer.get<ILogger>(TYPES.Logger);

  // Initial future slot generation on boot
  getAvailableSlotsUC
    .syncAllTherapistsFutureSlots(30)
    .then((count) => {
      if (count > 0) {
        logger.info(`Initial slot sync complete: generated ${count} upcoming slots.`);
      }
    })
    .catch((error) => {
      logger.error("Initial slot sync error", { error });
    });

  // Run payment expiration and expired locks release every minute
  cron.schedule("* * * * *", async () => {
    await expirePaymentUC.execute().catch((error) => {
      logger.error("Error in Payment Expiration Cron Job", { error });
    });
    await slotRepo.releaseExpiredLocks().catch((error) => {
      logger.error("Error releasing expired slot locks", { error });
    });
  });

  cron.schedule("0 0 * * *", async () => {
    try {
      const deleted = await slotRepo.deletePastAvailableSlots(
        new Date(new Date().setUTCHours(0, 0, 0, 0))
      );

      logger.info(`Daily cleanup: permanently deleted ${deleted} past available slots.`);

      const created = await getAvailableSlotsUC.syncAllTherapistsFutureSlots(30);

      logger.info(`Daily slot maintenance: generated ${created} future slots.`);
    } catch (error) {
      logger.error("Error in Daily Slot Maintenance Cron Job", { error });
    }
  }, {
    timezone: "Etc/UTC"
  });

  logger.info("Cron Jobs Initialized");
};
