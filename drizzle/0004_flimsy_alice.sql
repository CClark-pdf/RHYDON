CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_user_id` text NOT NULL,
	`action` text NOT NULL,
	`record_type` text NOT NULL,
	`record_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text,
	`display_name` text NOT NULL,
	`email` text,
	`phone` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_user_id_unique` ON `customers` (`user_id`);--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` text NOT NULL,
	`product_id` integer NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `sales_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` text NOT NULL,
	`amount` integer NOT NULL,
	`method` text DEFAULT 'cash' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `sales_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `prescriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_id` integer NOT NULL,
	`appointment_id` integer NOT NULL,
	`optometrist_user_id` text NOT NULL,
	`od_sphere` integer NOT NULL,
	`od_cylinder` integer NOT NULL,
	`od_axis` integer NOT NULL,
	`os_sphere` integer NOT NULL,
	`os_cylinder` integer NOT NULL,
	`os_axis` integer NOT NULL,
	`pd_mm` integer NOT NULL,
	`add_power` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prescriptions_appointment_id_unique` ON `prescriptions` (`appointment_id`);--> statement-breakpoint
CREATE TABLE `recommendations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`rule_version` integer NOT NULL,
	`inputs_json` text NOT NULL,
	`priority` text NOT NULL,
	`movement` text NOT NULL,
	`suggested_quantity` integer,
	`reason` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`decision_reason` text,
	`decided_by` text,
	`created_at` text NOT NULL,
	`decided_at` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `rule_config` (
	`id` integer PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`min_history_days` integer DEFAULT 30 NOT NULL,
	`fast_velocity` integer DEFAULT 100 NOT NULL,
	`slow_velocity` integer DEFAULT 10 NOT NULL,
	`updated_at` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`order_id` text PRIMARY KEY NOT NULL,
	`total` integer NOT NULL,
	`released_at` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `sales_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sales_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` integer NOT NULL,
	`appointment_id` integer,
	`prescription_id` integer,
	`total` integer NOT NULL,
	`paid` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending_release' NOT NULL,
	`created_at` text NOT NULL,
	`released_at` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`prescription_id`) REFERENCES `prescriptions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `appointments` ADD `customer_id` integer REFERENCES customers(id);--> statement-breakpoint
ALTER TABLE `products` ADD `variant` text DEFAULT 'Standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `requires_prescription` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `target_coverage_days` integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `history_start_date` text;--> statement-breakpoint
ALTER TABLE `products` ADD `stockout_days_30` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `staff_invites` ADD `role` text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
INSERT INTO customers(user_id,display_name,email,phone,created_at,updated_at)
  SELECT customer_user_id,MIN(client_name),NULL,NULL,MIN(created_at),MIN(created_at)
  FROM appointments WHERE customer_user_id IS NOT NULL GROUP BY customer_user_id;
--> statement-breakpoint
UPDATE appointments SET customer_id=(SELECT id FROM customers WHERE user_id=appointments.customer_user_id)
  WHERE customer_user_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO customers(user_id,display_name,email,phone,created_at,updated_at)
  SELECT NULL,client_name,NULL,NULL,MIN(created_at),MIN(created_at)
  FROM appointments WHERE customer_user_id IS NULL GROUP BY client_name;
--> statement-breakpoint
UPDATE appointments SET customer_id=(SELECT id FROM customers WHERE user_id IS NULL AND display_name=appointments.client_name LIMIT 1)
  WHERE customer_id IS NULL;
--> statement-breakpoint
UPDATE products SET requires_prescription=1 WHERE category='Lenses';
--> statement-breakpoint
INSERT INTO sales_orders(id,customer_id,appointment_id,prescription_id,total,paid,status,created_at,released_at)
  SELECT 'legacy-'||o.id,a.customer_id,o.appointment_id,NULL,o.total,o.paid,o.status,o.created_at,
    CASE WHEN o.status IN ('released','returned','returned_unstocked') THEN o.created_at ELSE NULL END
  FROM orders o JOIN appointments a ON a.id=o.appointment_id WHERE a.customer_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO order_items(order_id,product_id,quantity,unit_price)
  SELECT 'legacy-'||o.id,o.product_id,o.quantity,o.total/o.quantity FROM orders o
  WHERE o.quantity>0 AND EXISTS (SELECT 1 FROM sales_orders s WHERE s.id='legacy-'||o.id);
--> statement-breakpoint
INSERT INTO payments(order_id,amount,method,created_at)
  SELECT 'legacy-'||o.id,o.paid,'cash',o.created_at FROM orders o
  WHERE o.paid>0 AND EXISTS (SELECT 1 FROM sales_orders s WHERE s.id='legacy-'||o.id);
--> statement-breakpoint
INSERT INTO sales(order_id,total,released_at)
  SELECT id,total,COALESCE(released_at,created_at) FROM sales_orders WHERE status IN ('released','returned','returned_unstocked');
--> statement-breakpoint
CREATE TRIGGER order_item_validate BEFORE INSERT ON order_items BEGIN
  SELECT CASE WHEN NEW.quantity<1 OR NEW.quantity>50 OR NEW.unit_price<0 OR
    (SELECT status FROM sales_orders WHERE id=NEW.order_id)<>'pending_release' OR
    (SELECT on_hand-reserved FROM products WHERE id=NEW.product_id)<NEW.quantity
    THEN RAISE(ABORT,'Invalid order item or insufficient stock') END;
END;
--> statement-breakpoint
CREATE TRIGGER order_item_reserve AFTER INSERT ON order_items BEGIN
  UPDATE products SET reserved=reserved+NEW.quantity WHERE id=NEW.product_id;
  INSERT INTO stock_events(product_id,type,quantity,detail,created_at)
    VALUES(NEW.product_id,'reserved',NEW.quantity,'Order '||NEW.order_id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER order_item_immutable_update BEFORE UPDATE ON order_items BEGIN SELECT RAISE(ABORT,'Order items are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER order_item_immutable_delete BEFORE DELETE ON order_items BEGIN SELECT RAISE(ABORT,'Order items are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER payment_validate BEFORE INSERT ON payments BEGIN
  SELECT CASE WHEN NEW.amount<=0 OR NEW.method NOT IN ('cash','gcash','bank','other') OR
    (SELECT status FROM sales_orders WHERE id=NEW.order_id) NOT IN ('pending_release','released') OR
    (SELECT paid+NEW.amount>total FROM sales_orders WHERE id=NEW.order_id)
    THEN RAISE(ABORT,'Invalid payment or amount exceeds balance') END;
END;
--> statement-breakpoint
CREATE TRIGGER payment_post AFTER INSERT ON payments BEGIN
  UPDATE sales_orders SET paid=paid+NEW.amount WHERE id=NEW.order_id;
END;
--> statement-breakpoint
CREATE TRIGGER payment_immutable_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT,'Payments are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER payment_immutable_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT,'Payments are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER sales_order_transition BEFORE UPDATE OF status ON sales_orders WHEN OLD.status<>NEW.status BEGIN
  SELECT CASE WHEN NOT (
    (OLD.status='pending_release' AND NEW.status IN ('released','canceled')) OR
    (OLD.status='released' AND NEW.status IN ('returned','returned_unstocked'))
  ) THEN RAISE(ABORT,'Invalid sales order transition') END;
  SELECT CASE WHEN NEW.status='released' AND
    (NEW.paid<>NEW.total OR NOT EXISTS(SELECT 1 FROM order_items WHERE order_id=NEW.id))
    THEN RAISE(ABORT,'Unpaid or empty order') END;
END;
--> statement-breakpoint
CREATE TRIGGER sales_order_release AFTER UPDATE OF status ON sales_orders WHEN OLD.status='pending_release' AND NEW.status='released' BEGIN
  UPDATE products SET on_hand=on_hand-(SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND product_id=products.id),
    reserved=reserved-(SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND product_id=products.id)
    WHERE id IN (SELECT product_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_events(product_id,type,quantity,detail,created_at)
    SELECT product_id,'released',-SUM(quantity),'Order '||NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM order_items WHERE order_id=NEW.id GROUP BY product_id;
  INSERT INTO sales(order_id,total,released_at) VALUES(NEW.id,NEW.total,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
--> statement-breakpoint
CREATE TRIGGER sales_order_cancel AFTER UPDATE OF status ON sales_orders WHEN OLD.status='pending_release' AND NEW.status='canceled' BEGIN
  UPDATE products SET reserved=reserved-(SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND product_id=products.id)
    WHERE id IN (SELECT product_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_events(product_id,type,quantity,detail,created_at)
    SELECT product_id,'reservation_reversed',-SUM(quantity),'Order '||NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM order_items WHERE order_id=NEW.id GROUP BY product_id;
END;
--> statement-breakpoint
CREATE TRIGGER sales_order_return AFTER UPDATE OF status ON sales_orders WHEN OLD.status='released' AND NEW.status='returned' BEGIN
  UPDATE products SET on_hand=on_hand+(SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND product_id=products.id)
    WHERE id IN (SELECT product_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_events(product_id,type,quantity,detail,created_at)
    SELECT product_id,'saleable_return',SUM(quantity),'Order '||NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM order_items WHERE order_id=NEW.id GROUP BY product_id;
END;
--> statement-breakpoint
CREATE TRIGGER sales_order_return_unstocked AFTER UPDATE OF status ON sales_orders WHEN OLD.status='released' AND NEW.status='returned_unstocked' BEGIN
  INSERT INTO stock_events(product_id,type,quantity,detail,created_at)
    SELECT product_id,'unsaleable_return',0,'Order '||NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM order_items WHERE order_id=NEW.id GROUP BY product_id;
END;
