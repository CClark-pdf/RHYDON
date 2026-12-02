import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const products = sqliteTable("products", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sku: text("sku").notNull().unique(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  price: integer("price").notNull(),
  onHand: integer("on_hand").notNull().default(0),
  reserved: integer("reserved").notNull().default(0),
  weeklyDemand: integer("weekly_demand").notNull().default(0),
  leadDays: integer("lead_days").notNull().default(5),
  safetyStock: integer("safety_stock").notNull().default(2),
});

export const appointments = sqliteTable("appointments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientName: text("client_name").notNull(),
  startsAt: text("starts_at").notNull(),
  purpose: text("purpose").notNull().default("Eye examination"),
  status: text("status").notNull().default("requested"),
  prescriptionRef: text("prescription_ref"),
  createdAt: text("created_at").notNull().default(""),
});

export const orders = sqliteTable("orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appointmentId: integer("appointment_id").references(() => appointments.id),
  productId: integer("product_id").notNull().references(() => products.id),
  quantity: integer("quantity").notNull(),
  total: integer("total").notNull(),
  paid: integer("paid").notNull().default(0),
  status: text("status").notNull().default("pending_release"),
  createdAt: text("created_at").notNull(),
});

export const stockEvents = sqliteTable("stock_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  productId: integer("product_id").notNull().references(() => products.id),
  orderId: integer("order_id").references(() => orders.id),
  type: text("type").notNull(),
  quantity: integer("quantity").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: text("created_at").notNull(),
});
