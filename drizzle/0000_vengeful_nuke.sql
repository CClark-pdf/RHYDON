CREATE TABLE `appointments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`client_name` text NOT NULL,
	`starts_at` text NOT NULL,
	`purpose` text DEFAULT 'Eye examination' NOT NULL,
	`status` text DEFAULT 'requested' NOT NULL,
	`prescription_ref` text,
	`created_at` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`appointment_id` integer,
	`product_id` integer NOT NULL,
	`quantity` integer NOT NULL,
	`total` integer NOT NULL,
	`paid` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending_release' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`price` integer NOT NULL,
	`on_hand` integer DEFAULT 0 NOT NULL,
	`reserved` integer DEFAULT 0 NOT NULL,
	`weekly_demand` integer DEFAULT 0 NOT NULL,
	`lead_days` integer DEFAULT 5 NOT NULL,
	`safety_stock` integer DEFAULT 2 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_sku_unique` ON `products` (`sku`);--> statement-breakpoint
CREATE TABLE `stock_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`order_id` integer,
	`type` text NOT NULL,
	`quantity` integer NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `appointments_active_slot` ON `appointments` (`starts_at`) WHERE `status` IN ('requested','confirmed');
--> statement-breakpoint
CREATE TRIGGER `reserve_order` AFTER INSERT ON `orders` WHEN NEW.status = 'pending_release' BEGIN
  SELECT CASE WHEN NEW.quantity < 1 OR NEW.paid < 0 OR NEW.paid > NEW.total OR
    (SELECT on_hand - reserved FROM products WHERE id = NEW.product_id) < NEW.quantity
    THEN RAISE(ABORT, 'Insufficient stock or invalid order') END;
  UPDATE products SET reserved = reserved + NEW.quantity WHERE id = NEW.product_id;
  INSERT INTO stock_events(product_id,order_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,NEW.id,'reserved',NEW.quantity,'Order confirmed',NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER `release_order` AFTER UPDATE OF status ON `orders` WHEN OLD.status = 'pending_release' AND NEW.status = 'released' BEGIN
  UPDATE products SET on_hand = on_hand - NEW.quantity, reserved = reserved - NEW.quantity WHERE id = NEW.product_id;
  INSERT INTO stock_events(product_id,order_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,NEW.id,'released',-NEW.quantity,'Reservation finalized; no second availability deduction',datetime('now'));
END;
--> statement-breakpoint
CREATE TRIGGER `cancel_order` AFTER UPDATE OF status ON `orders` WHEN OLD.status = 'pending_release' AND NEW.status = 'canceled' BEGIN
  UPDATE products SET reserved = reserved - NEW.quantity WHERE id = NEW.product_id;
  INSERT INTO stock_events(product_id,order_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,NEW.id,'reservation_reversed',-NEW.quantity,'Canceled before release',datetime('now'));
END;
--> statement-breakpoint
CREATE TRIGGER `return_saleable` AFTER UPDATE OF status ON `orders` WHEN OLD.status = 'released' AND NEW.status = 'returned' BEGIN
  UPDATE products SET on_hand = on_hand + NEW.quantity WHERE id = NEW.product_id;
  INSERT INTO stock_events(product_id,order_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,NEW.id,'saleable_return',NEW.quantity,'Authorized saleable return',datetime('now'));
END;
--> statement-breakpoint
CREATE TRIGGER `return_unsaleable` AFTER UPDATE OF status ON `orders` WHEN OLD.status = 'released' AND NEW.status = 'returned_unstocked' BEGIN
  INSERT INTO stock_events(product_id,order_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,NEW.id,'unsaleable_return',0,'Returned item not restored to saleable stock',datetime('now'));
END;
