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
  variant: text("variant").notNull().default("Standard"),
  requiresPrescription: integer("requires_prescription").notNull().default(0),
  targetCoverageDays: integer("target_coverage_days").notNull().default(7),
  historyStartDate: text("history_start_date"),
  stockoutDays30: integer("stockout_days_30").notNull().default(0),
});

export const appointments = sqliteTable("appointments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientName: text("client_name").notNull(),
  startsAt: text("starts_at").notNull(),
  purpose: text("purpose").notNull().default("Eye examination"),
  status: text("status").notNull().default("requested"),
  prescriptionRef: text("prescription_ref"),
  customerUserId: text("customer_user_id"),
  customerId: integer("customer_id").references(() => customers.id),
  createdAt: text("created_at").notNull().default(""),
});

export const customers = sqliteTable("customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id").unique(),
  displayName: text("display_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const prescriptions = sqliteTable("prescriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  appointmentId: integer("appointment_id").notNull().unique().references(() => appointments.id),
  optometristUserId: text("optometrist_user_id").notNull(),
  odSphere: integer("od_sphere").notNull(),
  odCylinder: integer("od_cylinder").notNull(),
  odAxis: integer("od_axis").notNull(),
  osSphere: integer("os_sphere").notNull(),
  osCylinder: integer("os_cylinder").notNull(),
  osAxis: integer("os_axis").notNull(),
  pdMm: integer("pd_mm").notNull(),
  addPower: integer("add_power"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const appointmentEvents = sqliteTable("appointment_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  appointmentId: integer("appointment_id").notNull().references(() => appointments.id),
  type: text("type").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  oldStartsAt: text("old_starts_at"),
  newStartsAt: text("new_starts_at").notNull(),
  createdAt: text("created_at").notNull(),
});

export const users = sqliteTable("users", {
  userId: text("user_id").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  role: text("role").notNull().default("customer"),
  createdAt: text("created_at").notNull(),
});

export const staffInvites = sqliteTable("staff_invites", {
  email: text("email").primaryKey(),
  invitedBy: text("invited_by").notNull(),
  createdAt: text("created_at").notNull(),
  role: text("role").notNull().default("staff"),
});

export const salesOrders = sqliteTable("sales_orders", {
  id: text("id").primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  appointmentId: integer("appointment_id").references(() => appointments.id),
  prescriptionId: integer("prescription_id").references(() => prescriptions.id),
  total: integer("total").notNull(),
  paid: integer("paid").notNull().default(0),
  status: text("status").notNull().default("pending_release"),
  createdAt: text("created_at").notNull(),
  releasedAt: text("released_at"),
});

export const orderItems = sqliteTable("order_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: text("order_id").notNull().references(() => salesOrders.id),
  productId: integer("product_id").notNull().references(() => products.id),
  quantity: integer("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: text("order_id").notNull().references(() => salesOrders.id),
  amount: integer("amount").notNull(),
  method: text("method").notNull().default("cash"),
  createdAt: text("created_at").notNull(),
});

export const sales = sqliteTable("sales", {
  orderId: text("order_id").primaryKey().references(() => salesOrders.id),
  total: integer("total").notNull(),
  releasedAt: text("released_at").notNull(),
});

export const ruleConfig = sqliteTable("rule_config", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull().default(1),
  minHistoryDays: integer("min_history_days").notNull().default(30),
  fastVelocity: integer("fast_velocity").notNull().default(100),
  slowVelocity: integer("slow_velocity").notNull().default(10),
  updatedAt: text("updated_at").notNull().default(""),
});

export const recommendations = sqliteTable("recommendations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  productId: integer("product_id").notNull().references(() => products.id),
  ruleVersion: integer("rule_version").notNull(),
  inputsJson: text("inputs_json").notNull(),
  priority: text("priority").notNull(),
  movement: text("movement").notNull(),
  suggestedQuantity: integer("suggested_quantity"),
  reason: text("reason").notNull(),
  decision: text("decision").notNull().default("pending"),
  decisionReason: text("decision_reason"),
  decidedBy: text("decided_by"),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorUserId: text("actor_user_id").notNull(),
  action: text("action").notNull(),
  recordType: text("record_type").notNull(),
  recordId: text("record_id").notNull(),
  createdAt: text("created_at").notNull(),
});

export const clinicSettings = sqliteTable("clinic_settings", {
  id: integer("id").primaryKey(),
  openHour: integer("open_hour").notNull().default(9),
  closeHour: integer("close_hour").notNull().default(18),
  slotMinutes: integer("slot_minutes").notNull().default(30),
  slotCapacity: integer("slot_capacity").notNull().default(3),
  weekdays: text("weekdays").notNull().default("1,2,3,4,5,6"),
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
