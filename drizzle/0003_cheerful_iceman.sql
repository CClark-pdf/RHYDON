CREATE TABLE `appointment_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`appointment_id` integer NOT NULL,
	`type` text NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`old_starts_at` text,
	`new_starts_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `appointment_events` (`appointment_id`,`type`,`from_status`,`to_status`,`old_starts_at`,`new_starts_at`,`created_at`)
  SELECT id,'created',NULL,status,NULL,starts_at,COALESCE(NULLIF(created_at,''),strftime('%Y-%m-%dT%H:%M:%fZ','now')) FROM appointments;
--> statement-breakpoint
CREATE TRIGGER `appointment_created` AFTER INSERT ON `appointments` BEGIN
  INSERT INTO appointment_events(appointment_id,type,from_status,to_status,old_starts_at,new_starts_at,created_at)
    VALUES(NEW.id,'created',NULL,NEW.status,NULL,NEW.starts_at,NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER `appointment_valid_transition` BEFORE UPDATE OF status ON `appointments`
WHEN NEW.status <> OLD.status BEGIN
  SELECT CASE WHEN NOT (
    (OLD.status='requested' AND NEW.status IN ('confirmed','canceled')) OR
    (OLD.status='confirmed' AND NEW.status IN ('in_progress','canceled','no_show')) OR
    (OLD.status='in_progress' AND NEW.status='completed')
  ) THEN RAISE(ABORT,'Invalid appointment transition') END;
END;
--> statement-breakpoint
DROP TRIGGER `appointments_slot_insert`;
--> statement-breakpoint
CREATE TRIGGER `appointments_slot_insert` BEFORE INSERT ON `appointments`
WHEN NEW.status IN ('requested','confirmed','in_progress') BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM appointments WHERE starts_at=NEW.starts_at AND status IN ('requested','confirmed','in_progress')) >=
    COALESCE((SELECT slot_capacity FROM clinic_settings WHERE id=1),3)
    THEN RAISE(ABORT,'Appointment slot is full') END;
END;
--> statement-breakpoint
DROP TRIGGER `appointments_slot_update`;
--> statement-breakpoint
CREATE TRIGGER `appointments_slot_update` BEFORE UPDATE OF starts_at,status ON `appointments`
WHEN NEW.status IN ('requested','confirmed','in_progress') AND
  (OLD.status NOT IN ('requested','confirmed','in_progress') OR NEW.starts_at <> OLD.starts_at)
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM appointments WHERE starts_at=NEW.starts_at AND id<>OLD.id AND status IN ('requested','confirmed','in_progress')) >=
    COALESCE((SELECT slot_capacity FROM clinic_settings WHERE id=1),3)
    THEN RAISE(ABORT,'Appointment slot is full') END;
END;
--> statement-breakpoint
CREATE TRIGGER `appointment_changed` AFTER UPDATE OF starts_at,status ON `appointments`
WHEN NEW.status <> OLD.status OR NEW.starts_at <> OLD.starts_at BEGIN
  INSERT INTO appointment_events(appointment_id,type,from_status,to_status,old_starts_at,new_starts_at,created_at)
    VALUES(NEW.id,CASE WHEN NEW.status <> OLD.status THEN 'status_changed' ELSE 'rescheduled' END,
      OLD.status,NEW.status,OLD.starts_at,NEW.starts_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
