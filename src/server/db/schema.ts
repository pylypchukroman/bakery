import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { STAGE_TYPES } from "../production/values";
import { PREP_TYPES } from "../recipes/values";
import { STOCK_ITEM_KINDS, STOCK_UNITS } from "../stock/values";

// Auth tables in the shape Better Auth (core + organization plugin) expects.
// Better Auth owns writes to these; domain code reads them through the organizations module.

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    activeOrganizationId: text("active_organization_id"),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  metadata: text("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Membership: a User's role in one Organization. */
export const member = pgTable(
  "member",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("member_organization_user_uq").on(t.organizationId, t.userId)],
);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

// Domain tables. Every domain table carries organization_id.

export const organizationSettings = pgTable("organization_settings", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull(),
  /** Order Cutoff: Orders for a Delivery Date are final from this many days before it, at `orderCutoffTime`, in `timezone`. */
  orderCutoffDaysBefore: integer("order_cutoff_days_before").notNull().default(1),
  orderCutoffTime: time("order_cutoff_time").notNull().default("14:00"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("organization_settings_order_cutoff_days_range", sql`${t.orderCutoffDaysBefore} between 0 and 30`),
]);

/**
 * Catalog: a baked good the bakery sells. `nameKey` is the name normalised by
 * `nameKey()` in src/server/catalog/names.ts; uniqueness per Organization is on it.
 */
export const product = pgTable(
  "product",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    active: boolean("active").notNull().default(true),
    /** Production: the Production Buffer, a percentage of Demand made on top of it (0–100, one decimal). */
    productionBufferPercent: numeric("production_buffer_percent", { precision: 4, scale: 1 }).notNull().default("0"),
    /** Production: how many pieces fit on one tray, for the bake sheet; null when not set. */
    piecesPerTray: integer("pieces_per_tray"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_organization_name_key_uq").on(t.organizationId, t.nameKey),
    check("product_production_buffer_range", sql`${t.productionBufferPercent} between 0 and 100`),
    check("product_pieces_per_tray_positive", sql`${t.piecesPerTray} > 0`),
    // The target of composite foreign keys that keep a reference inside the Organization.
    unique("product_id_organization_uq").on(t.id, t.organizationId),
  ],
);

/** Stock: whether a Stock Item goes into the food or holds or labels a Product. */
export const stockItemKind = pgEnum("stock_item_kind", STOCK_ITEM_KINDS);

/** Stock: the base unit every quantity of a Stock Item is kept in. Fixed once the Stock Item exists. */
export const stockUnit = pgEnum("stock_unit", STOCK_UNITS);

/**
 * Stock: anything the bakery buys and counts. `nameKey` is the name normalised by
 * `nameKey()` in src/server/catalog/names.ts; uniqueness per Organization is on it.
 */
export const stockItem = pgTable(
  "stock_item",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    kind: stockItemKind("kind").notNull(),
    unit: stockUnit("unit").notNull(),
    active: boolean("active").notNull().default(true),
    /** Purchasing: whom the Purchase List orders this from; null when not chosen yet. */
    preferredSupplierId: text("preferred_supplier_id").references((): AnyPgColumn => supplier.id),
    /** Purchasing: what the Supplier sells one pack of, in `unit`; null when not set. */
    packSize: numeric("pack_size", { precision: 14, scale: 4 }),
    /** Purchasing: the minimum the Purchase List keeps on the shelves, in `unit`. */
    safetyStock: numeric("safety_stock", { precision: 14, scale: 4 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("stock_item_organization_name_key_uq").on(t.organizationId, t.nameKey),
    check("stock_item_pack_size_positive", sql`${t.packSize} > 0`),
    check("stock_item_safety_stock_not_negative", sql`${t.safetyStock} >= 0`),
    // The target of composite foreign keys that keep a reference inside the Organization.
    unique("stock_item_id_organization_uq").on(t.id, t.organizationId),
  ],
);

/** Recipes: what a Prep is, as a label only. Existing Preps were all doughs. */
export const prepType = pgEnum("prep_type", PREP_TYPES);

/**
 * Recipes: anything the bakery makes and then uses in other Recipes (croissant dough,
 * levain, almond cream, caramel sauce). `yieldQuantity` is what one batch of its Recipe
 * yields, an exact decimal in `yieldUnit` (fixed once the Prep exists).
 * `nameKey` is the name normalised by `nameKey()` in src/server/catalog/names.ts;
 * uniqueness is among Preps only, so a Prep may share a Product's name.
 */
export const prep = pgTable(
  "prep",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    type: prepType("type").notNull().default("dough"),
    yieldQuantity: numeric("yield_quantity", { precision: 12, scale: 3 }).notNull(),
    yieldUnit: stockUnit("yield_unit").notNull().default("kg"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("prep_organization_name_key_uq").on(t.organizationId, t.nameKey),
    check("prep_yield_positive", sql`${t.yieldQuantity} > 0`),
    unique("prep_id_organization_uq").on(t.id, t.organizationId),
  ],
);

/**
 * Recipes: one line of a Recipe. The owner is exactly one of a Product (per one unit)
 * or a Prep (per batch); the component is exactly one of a Stock Item or a Prep.
 * `quantity` is in the component's base unit (kg, l or each; a Prep's yield unit) as an
 * exact decimal; it is entered and shown in g, ml or each. `position` keeps the order
 * the lines were entered in. Deleting the owner deletes its lines; a component in use
 * can't be deleted ("no action" rather than "restrict", checked at the end of the statement,
 * so deleting a whole Organization still cascades).
 */
export const recipeLine = pgTable(
  "recipe_line",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id").references(() => product.id, { onDelete: "cascade" }),
    prepId: text("prep_id").references(() => prep.id, { onDelete: "cascade" }),
    componentStockItemId: text("component_stock_item_id").references(() => stockItem.id, { onDelete: "no action" }),
    componentPrepId: text("component_prep_id").references(() => prep.id, { onDelete: "no action" }),
    quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    check("recipe_line_one_owner", sql`num_nonnulls(${t.productId}, ${t.prepId}) = 1`),
    check("recipe_line_one_component", sql`num_nonnulls(${t.componentStockItemId}, ${t.componentPrepId}) = 1`),
    check("recipe_line_quantity_positive", sql`${t.quantity} > 0`),
    // With exactly one owner and one component set, this is unique per (owner, component).
    unique("recipe_line_owner_component_uq")
      .on(t.productId, t.prepId, t.componentStockItemId, t.componentPrepId)
      .nullsNotDistinct(),
    index("recipe_line_prep_idx").on(t.prepId),
    index("recipe_line_component_stock_item_idx").on(t.componentStockItemId),
    index("recipe_line_component_prep_idx").on(t.componentPrepId),
  ],
);

/**
 * Stock: a physical count of Stock Items on the shelves, taken at the end of its date.
 * At most one per date per Organization; a Stock Item left out wasn't counted that time.
 */
export const stockCount = pgTable(
  "stock_count",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stock_count_organization_date_uq").on(t.organizationId, t.date)],
);

/** Stock: one Stock Item's counted quantity on a Stock Count, in the Stock Item's unit. */
export const stockCountLine = pgTable(
  "stock_count_line",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    stockCountId: text("stock_count_id")
      .notNull()
      .references(() => stockCount.id, { onDelete: "cascade" }),
    stockItemId: text("stock_item_id")
      .notNull()
      .references(() => stockItem.id),
    quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull(),
  },
  (t) => [
    uniqueIndex("stock_count_line_count_item_uq").on(t.stockCountId, t.stockItemId),
    index("stock_count_line_organization_item_idx").on(t.organizationId, t.stockItemId),
    check("stock_count_line_quantity_not_negative", sql`${t.quantity} >= 0`),
  ],
);

/** Catalog: a wholesale business the bakery delivers to. */
export const customer = pgTable(
  "customer",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** The name trimmed and case-folded (see catalog/names.ts); unique per Organization. */
    nameKey: text("name_key").notNull(),
    /** Usual delivery weekdays, "mon".."sun", in week order. */
    deliveryWeekdays: text("delivery_weekdays").array().notNull().default([]),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("customer_organization_name_key_uq").on(t.organizationId, t.nameKey)],
);

/**
 * Catalog: another name for a Product, as written in Order Sheets, matched once
 * and then used by every later import. `nameKey` (see catalog/names.ts) is
 * unique per Organization and never equals another Product's name key.
 */
export const productAlias = pgTable(
  "product_alias",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => product.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_alias_organization_name_key_uq").on(t.organizationId, t.nameKey),
    index("product_alias_product_idx").on(t.productId),
  ],
);

/** Catalog: another name for a Customer, as written in Order Sheets. Same rules as `productAlias`. */
export const customerAlias = pgTable(
  "customer_alias",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("customer_alias_organization_name_key_uq").on(t.organizationId, t.nameKey),
    index("customer_alias_customer_idx").on(t.customerId),
  ],
);

/** How an Order arrived. */
export const orderSource = pgEnum("order_source", ["ordermentum", "phone", "whatsapp", "email", "other"]);

/** Whether a change to an Order was made by hand or by an Order Sheet import. */
export const orderChangeVia = pgEnum("order_change_via", ["manual", "import"]);

/**
 * Orders: one Customer's Products for one Delivery Date. At most one per
 * Customer and Delivery Date; saving again replaces its lines.
 */
export const order = pgTable(
  "order",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customer.id),
    deliveryDate: date("delivery_date", { mode: "string" }).notNull(),
    source: orderSource("source").notNull(),
    orderRef: text("order_ref"),
    /** Who last wrote this Order: a person by hand, or an import (the import preview flags hand-edited Orders). */
    lastChangedVia: orderChangeVia("last_changed_via").notNull(),
    lastChangedByUserId: text("last_changed_by_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("order_organization_customer_delivery_date_uq").on(t.organizationId, t.customerId, t.deliveryDate),
    index("order_organization_delivery_date_idx").on(t.organizationId, t.deliveryDate),
  ],
);

/** Orders: one Product and its quantity on an Order. */
export const orderLine = pgTable(
  "order_line",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => product.id),
    quantity: integer("quantity").notNull(),
    notes: text("notes"),
  },
  (t) => [
    uniqueIndex("order_line_order_product_uq").on(t.orderId, t.productId),
    check("order_line_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

/**
 * Orders: the change history. One entry per save or delete of an Order, by
 * hand or by import. Kept after the Order is deleted (no foreign key to it).
 */
export const orderAudit = pgTable(
  "order_audit",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    orderId: text("order_id").notNull(),
    action: text("action", { enum: ["created", "replaced", "deleted"] }).notNull(),
    via: orderChangeVia("via").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** The Order as it was after the change (before it, for a delete): Source, Order Ref and lines. */
    snapshot: jsonb("snapshot").notNull(),
  },
  (t) => [index("order_audit_organization_order_idx").on(t.organizationId, t.orderId)],
);

/**
 * Orders: one Order Sheet import. Records who imported which file, when, what
 * it did to Orders, and the Delivery Dates it covered.
 */
export const importBatch = pgTable(
  "import_batch",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, { onDelete: "set null" }),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    created: integer("created").notNull(),
    replaced: integer("replaced").notNull(),
    unchanged: integer("unchanged").notNull(),
    lineCount: integer("line_count").notNull(),
    dateFrom: date("date_from", { mode: "string" }),
    dateTo: date("date_to", { mode: "string" }),
  },
  (t) => [index("import_batch_organization_imported_at_idx").on(t.organizationId, t.importedAt)],
);

/**
 * Purchasing: a business the bakery buys Stock Items from. `nameKey` is the name normalised by
 * `nameKey()` in src/server/catalog/names.ts; uniqueness per Organization is on it.
 * `deliveryWeekdays` are ISO weekdays (1 = Monday … 7 = Sunday). The order deadline for a delivery
 * is `deadlineDaysBefore` days earlier at `deadlineTime`, in the Organization's timezone.
 */
export const supplier = pgTable(
  "supplier",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    active: boolean("active").notNull().default(true),
    deliveryWeekdays: integer("delivery_weekdays").array().notNull().default(sql`'{}'::integer[]`),
    deadlineDaysBefore: integer("deadline_days_before").notNull().default(1),
    deadlineTime: time("deadline_time").notNull().default("14:00"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("supplier_organization_name_key_uq").on(t.organizationId, t.nameKey),
    check("supplier_delivery_weekdays_valid", sql`${t.deliveryWeekdays} <@ array[1,2,3,4,5,6,7]`),
    check("supplier_deadline_days_before_not_negative", sql`${t.deadlineDaysBefore} >= 0`),
    unique("supplier_id_organization_uq").on(t.id, t.organizationId),
  ],
);

/**
 * Purchasing: Stock Items ordered from one Supplier for an expected delivery date. Open while
 * `receivedDate` is null; once received it is fixed. Its Supplier is in the same Organization
 * (composite foreign key).
 */
export const purchaseOrder = pgTable(
  "purchase_order",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    supplierId: text("supplier_id").notNull(),
    expectedDeliveryDate: date("expected_delivery_date", { mode: "string" }).notNull(),
    receivedDate: date("received_date", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "purchase_order_supplier_fk",
      columns: [t.supplierId, t.organizationId], foreignColumns: [supplier.id, supplier.organizationId] }),
    unique("purchase_order_id_organization_uq").on(t.id, t.organizationId),
    index("purchase_order_organization_received_idx").on(t.organizationId, t.receivedDate),
  ],
);

/**
 * Purchasing: one Stock Item on a Purchase Order, at most once, with the quantity ordered and,
 * once received, the quantity that arrived; both in the Stock Item's unit, at Stock Count precision.
 */
export const purchaseOrderLine = pgTable(
  "purchase_order_line",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    purchaseOrderId: text("purchase_order_id").notNull(),
    stockItemId: text("stock_item_id").notNull(),
    orderedQuantity: numeric("ordered_quantity", { precision: 14, scale: 4 }).notNull(),
    receivedQuantity: numeric("received_quantity", { precision: 14, scale: 4 }),
  },
  (t) => [
    foreignKey({
      name: "purchase_order_line_purchase_order_fk",
      columns: [t.purchaseOrderId, t.organizationId],
      foreignColumns: [purchaseOrder.id, purchaseOrder.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "purchase_order_line_stock_item_fk",
      columns: [t.stockItemId, t.organizationId], foreignColumns: [stockItem.id, stockItem.organizationId] }),
    uniqueIndex("purchase_order_line_order_item_uq").on(t.purchaseOrderId, t.stockItemId),
    index("purchase_order_line_organization_item_idx").on(t.organizationId, t.stockItemId),
    check("purchase_order_line_ordered_positive", sql`${t.orderedQuantity} > 0`),
    check("purchase_order_line_received_not_negative", sql`${t.receivedQuantity} >= 0`),
  ],
);

/**
 * Production: a part of the working day the Production Plan schedules work into, such as Day or
 * Night, with a start and end time of day in the Organization's timezone. A Shift may cross
 * midnight (22:00–06:00); it belongs to the date it starts on. `sortOrder` is the Shift order the
 * plan and the sheets follow. `nameKey` as for Suppliers.
 */
export const shift = pgTable(
  "shift",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    sortOrder: integer("sort_order").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("shift_organization_name_key_uq").on(t.organizationId, t.nameKey),
    check("shift_start_differs_from_end", sql`${t.startTime} <> ${t.endTime}`),
    unique("shift_id_organization_uq").on(t.id, t.organizationId),
  ],
);

/** Production: what a stage is, which decides its bench sheet. */
export const stageType = pgEnum("stage_type", STAGE_TYPES);

/**
 * Production: one step of making a Product or a Prep (the owner, exactly one of them, as for
 * Recipe lines), timed as `daysBefore` plus a Shift. A Product stage's work date is its Delivery
 * Date minus `daysBefore`. `position` keeps the order of the owner's stage list. Deleting the
 * owner deletes its stages; a Shift with stages can't be deleted.
 */
export const stage = pgTable(
  "stage",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    productId: text("product_id"),
    prepId: text("prep_id"),
    type: stageType("type").notNull(),
    daysBefore: integer("days_before").notNull(),
    shiftId: text("shift_id").notNull(),
    note: text("note"),
    position: integer("position").notNull(),
  },
  (t) => [
    foreignKey({
      name: "stage_product_fk",
      columns: [t.productId, t.organizationId], foreignColumns: [product.id, product.organizationId] }).onDelete("cascade"),
    foreignKey({
      name: "stage_prep_fk",
      columns: [t.prepId, t.organizationId], foreignColumns: [prep.id, prep.organizationId] }).onDelete("cascade"),
    foreignKey({
      name: "stage_shift_fk",
      columns: [t.shiftId, t.organizationId], foreignColumns: [shift.id, shift.organizationId] }),
    check("stage_one_owner", sql`num_nonnulls(${t.productId}, ${t.prepId}) = 1`),
    check("stage_days_before_range", sql`${t.daysBefore} between 0 and 14`),
    index("stage_product_idx").on(t.productId),
    index("stage_prep_idx").on(t.prepId),
    index("stage_shift_idx").on(t.shiftId),
  ],
);
