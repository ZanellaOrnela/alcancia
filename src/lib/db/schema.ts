import { bigint, boolean, date, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

const money = (name: string) => bigint(name, { mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["efectivo", "banco", "billetera", "tarjeta_credito"] }).notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  openingBalanceCents: money("opening_balance_cents").notNull().default(0),
  aliases: text("aliases").notNull().default(""),
  isMercadoPago: boolean("is_mercadopago").notNull().default(false),
  archived: boolean("archived").notNull().default(false),
  closingDay: integer("closing_day"),
  dueDay: integer("due_day"),
  createdAt: createdAt(),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull().default("•"),
  kind: text("kind", { enum: ["gasto", "ingreso"] }).notNull(),
  keywords: text("keywords").notNull().default(""),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
});

export const installmentPlans = pgTable("installment_plans", {
  id: serial("id").primaryKey(),
  description: text("description").notNull(),
  totalCents: money("total_cents").notNull(),
  installmentsCount: integer("installments_count").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  firstDueOn: date("first_due_on", { mode: "string" }).notNull(),
  accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
  categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
  provider: text("provider").notNull().default(""),
  externalId: text("external_id").unique(),
  createdAt: createdAt(),
});

export const recurringRules = pgTable("recurring_rules", {
  id: serial("id").primaryKey(),
  description: text("description").notNull(),
  kind: text("kind", { enum: ["gasto", "ingreso"] }).notNull(),
  amountCents: money("amount_cents").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  frequency: text("frequency", { enum: ["semanal", "mensual", "anual"] }).notNull(),
  anchorDay: integer("anchor_day").notNull(),
  startOn: date("start_on", { mode: "string" }).notNull(),
  endOn: date("end_on", { mode: "string" }),
  nextRunOn: date("next_run_on", { mode: "string" }).notNull(),
  accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
  categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  kind: text("kind", { enum: ["gasto", "ingreso", "transferencia"] }).notNull(),
  amountCents: money("amount_cents").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  description: text("description").notNull().default(""),
  accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
  toAccountId: integer("to_account_id").references(() => accounts.id, { onDelete: "set null" }),
  categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
  source: text("source", {
    enum: ["manual", "whatsapp", "chat", "mercadopago", "csv", "recurrente", "cuota", "demo"],
  })
    .notNull()
    .default("manual"),
  externalId: text("external_id").unique(),
  installmentPlanId: integer("installment_plan_id").references(() => installmentPlans.id, { onDelete: "cascade" }),
  installmentNumber: integer("installment_number"),
  recurringRuleId: integer("recurring_rule_id").references(() => recurringRules.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const budgets = pgTable("budgets", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id")
    .notNull()
    .unique()
    .references(() => categories.id, { onDelete: "cascade" }),
  amountCents: money("amount_cents").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  createdAt: createdAt(),
});

export const messages = pgTable("messages", {
  id: serial("id").primaryKey(),
  channel: text("channel", { enum: ["whatsapp", "chat"] }).notNull(),
  direction: text("direction", { enum: ["in", "out"] }).notNull(),
  body: text("body").notNull(),
  createdAt: createdAt(),
});

export const processedEvents = pgTable("processed_events", {
  id: text("id").primaryKey(),
  createdAt: createdAt(),
});

export const aiUsage = pgTable("ai_usage", {
  day: date("day", { mode: "string" }).primaryKey(),
  count: integer("count").notNull().default(0),
});

export const loginAttempts = pgTable("login_attempts", {
  id: serial("id").primaryKey(),
  succeeded: boolean("succeeded").notNull(),
  createdAt: createdAt(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const people = pgTable("people", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  aliases: text("aliases").notNull().default(""),
  sharesByDefault: boolean("shares_by_default").notNull().default(true),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
});

export const sharedItems = pgTable("shared_items", {
  id: serial("id").primaryKey(),
  personId: integer("person_id")
    .notNull()
    .references(() => people.id, { onDelete: "cascade" }),
  amountCents: money("amount_cents").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  description: text("description").notNull().default(""),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  transactionId: integer("transaction_id").references(() => transactions.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

export const goals = pgTable("goals", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  targetCents: money("target_cents").notNull(),
  currency: text("currency", { enum: ["ARS", "USD"] }).notNull().default("ARS"),
  targetDate: date("target_date", { mode: "string" }),
  archived: boolean("archived").notNull().default(false),
  createdAt: createdAt(),
});

export const goalContributions = pgTable("goal_contributions", {
  id: serial("id").primaryKey(),
  goalId: integer("goal_id")
    .notNull()
    .references(() => goals.id, { onDelete: "cascade" }),
  amountCents: money("amount_cents").notNull(),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  note: text("note").notNull().default(""),
  createdAt: createdAt(),
});

export type Person = typeof people.$inferSelect;
export type SharedItem = typeof sharedItems.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type InstallmentPlan = typeof installmentPlans.$inferSelect;
export type RecurringRule = typeof recurringRules.$inferSelect;
export type Budget = typeof budgets.$inferSelect;
export type TxKind = Transaction["kind"];
export type TxSource = Transaction["source"];
