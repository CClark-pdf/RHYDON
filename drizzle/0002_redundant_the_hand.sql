CREATE TABLE `clinic_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`open_hour` integer DEFAULT 9 NOT NULL,
	`close_hour` integer DEFAULT 18 NOT NULL,
	`slot_minutes` integer DEFAULT 30 NOT NULL,
	`slot_capacity` integer DEFAULT 3 NOT NULL,
	`weekdays` text DEFAULT '1,2,3,4,5,6' NOT NULL
);
--> statement-breakpoint
DROP INDEX `appointments_active_slot`;
--> statement-breakpoint
CREATE TRIGGER `appointments_slot_insert` BEFORE INSERT ON `appointments`
WHEN NEW.status IN ('requested','confirmed')
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM appointments WHERE starts_at=NEW.starts_at AND status IN ('requested','confirmed')) >=
    COALESCE((SELECT slot_capacity FROM clinic_settings WHERE id=1),3)
    THEN RAISE(ABORT,'Appointment slot is full') END;
END;
--> statement-breakpoint
CREATE TRIGGER `appointments_slot_update` BEFORE UPDATE OF starts_at,status ON `appointments`
WHEN NEW.status IN ('requested','confirmed')
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM appointments WHERE starts_at=NEW.starts_at AND id<>OLD.id AND status IN ('requested','confirmed')) >=
    COALESCE((SELECT slot_capacity FROM clinic_settings WHERE id=1),3)
    THEN RAISE(ABORT,'Appointment slot is full') END;
END;
