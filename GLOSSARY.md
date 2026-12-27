# Bakery Production

Planning for a wholesale production bakery: turning customer demand for delivery dates into the work, ingredients and purchases needed to meet it.

## Demand

**Customer**:
A wholesale business (café, hotel, shop) that receives deliveries of Products from the bakery.
_Avoid_: Client, account, buyer

**Order**:
A Customer's request for quantities of Products on one Delivery Date, whatever channel it arrived through.
_Avoid_: Purchase, booking

**Order Line**:
One Product and its quantity on an Order; an Order has at most one Order Line per Product.
_Avoid_: Order item, row

**Order Source**:
The channel an Order arrived through: Ordermentum, phone, WhatsApp, email or other.
_Avoid_: Channel, origin

**Order Sheet**:
A spreadsheet in which the bakery keeps Orders, one row per Product on an Order.
_Avoid_: Excel, order log, order file

**Standing Order**:
A Customer's repeating weekly Order, kept in Ordermentum; the bakery sees only the Orders it generates.
_Avoid_: Recurring order, subscription

**Delivery Date**:
The date on which Products leave the bakery for a Customer.
_Avoid_: Order date, due date

**Order Cutoff**:
The moment after which the Orders for a Delivery Date are final: a number of days before it at a time of day, in the Organization's timezone (by default 1 day before, 14:00).
_Avoid_: Order deadline (that is a Supplier's, see Order Deadline), lock time

**Forecast**:
A predicted quantity of a Product for a Delivery Date, derived from past Orders.
_Avoid_: Prediction, estimate

**Forecast Override**:
A quantity set by hand for one Product on one Delivery Date, with a reason, replacing the Forecast.
_Avoid_: Manual forecast, adjustment

**Exceptional Day**:
A date whose Orders are left out of the history Forecasts learn from, such as a holiday or a closure.
_Avoid_: Holiday, outlier

**Demand**:
The quantity of a Product the bakery plans to deliver on a Delivery Date: the larger of Orders and Forecast before the Order Cutoff, and Orders alone after it. Until the Production Plan exists, stock usage is Demand × Recipe (see ADR-0005).
_Avoid_: Requirement, need

## Production

**Product**:
A baked good the bakery sells to Customers, such as a sourdough loaf or a croissant.
_Avoid_: Item, SKU, good

**Prep**:
Anything the bakery makes and then uses in other Recipes, such as croissant dough, levain, almond cream or caramel sauce; a Prep may contain Stock Items and other Preps.
_Avoid_: Dough (except as a Prep type), intermediate, base, semi-finished, sub-recipe

**Prep type**:
What a Prep is, from a fixed list: Dough, Pastry, Cream, Sauce, Filling, Glaze or Other. A label only: it never limits which Prep may contain which.
_Avoid_: Category, kind

**Recipe**:
The quantities of Stock Items and Preps for a batch of a Prep, with the quantity the batch yields, or for one unit of a Product.
_Avoid_: Formula, BOM

**Production Buffer**:
The extra units of a Product made beyond Demand to cover waste, retail and staff.
_Avoid_: Overage, safety margin, Safety Stock

**Shift**:
A named part of the working day, such as Day or Night, with a start and end time in the Organization's timezone; the Production Plan schedules work into Shifts, in the order the bakery sets. A Shift that crosses midnight (22:00–06:00) belongs to the date it starts on, so "Monday Night" is the night starting Monday.
_Avoid_: Session, roster slot

**Stage**:
One step in making a Product or a Prep, such as shaping croissants or baking them, timed as a number of days before (0–14) plus a Shift, with an optional note for the bench. A Product stage lands on the Production Plan on its Delivery Date minus its days before, in its Shift. A Prep stage counts back from the earliest stage of the Product or Prep that uses it: that stage's work date minus its days before, in its Shift, repeated up the Recipe graph for nested Preps. A Product or Prep has one ordered list of stages; one without stages is planned nowhere.
_Avoid_: Step, task, process

**Stage type**:
What a Stage is, from a fixed list: Mix, Laminate, Shape, Proof, Bake, Finish or Other. It decides the bench sheet the Stage lands on: Mix and Laminate on the mix sheet, Shape and Proof on the shape sheet, Bake and Finish on the bake sheet. A Product's Other stage goes on the bake sheet, a Prep's on the mix sheet.
_Avoid_: Stage kind, station

**Bench sheets**:
What each Shift does on a work date, on the Production Plan: the **mix sheet** (Preps: the exact quantity every Product and Prep using it needs, ≈ batches, and its Recipe scaled to that quantity), the **shape sheet** and the **bake sheet** (Products in pieces, with trays on the bake sheet). Each line names its Delivery Dates and is "final" or "includes Forecast".
_Avoid_: Production list, job sheet

**Pieces per tray**:
How many pieces of a Product fit on one tray, so the bake sheet can show trays ("47 = 4 trays, last tray 11"). Optional.
_Avoid_: Tray size, batch size

**Bench sheets**:
The printable lists one Shift works from on one work date, read off the Production Plan: the mix sheet (Preps to mix or laminate, with their scaled Recipes), the shape sheet (Products to shape or proof, in pieces) and the bake sheet (Products to bake or finish, in pieces and trays). A Shift's bench sheets print together, headed with the work date and Shift name.
_Avoid_: Production sheets, worksheets, tickets

**Production Plan**:
The work the bakery must do on each work date and shift so that Products are ready for their Delivery Dates.
_Avoid_: Bake list, production report

## Purchasing and stock

**Stock Item**:
Anything the bakery buys and counts: an Ingredient or Packaging.
_Avoid_: Material, supply, inventory item

**Ingredient**:
A Stock Item that goes into the food, such as flour, butter or yeast.
_Avoid_: Raw material, input

**Packaging**:
A Stock Item that holds or labels a Product, such as a bag, box or label.
_Avoid_: Consumables, disposables

**Supplier**:
A business the bakery buys Stock Items from.
_Avoid_: Vendor, wholesaler

**Stock on Hand**:
The quantity of a Stock Item the bakery believes it holds, from the last Stock Count adjusted by usage and deliveries since. Until the Production Plan exists, usage is Demand × Recipe on each Delivery Date, which for days already delivered is their Orders (see ADR-0004 and ADR-0005); afterwards it is the Production Plan × Recipe.
_Avoid_: Inventory, balance

**Projected Stock on Hand**:
The Stock on Hand a Stock Item is expected to have at the end of the horizon (7 days ahead), once the Demand × Recipe of each day until then is taken off (see ADR-0005).
_Avoid_: Forecast stock, future balance

**Stock Count**:
A physical count of Stock Items on the shelves, which resets Stock on Hand.
_Avoid_: Stocktake, audit

**Safety Stock**:
The minimum quantity of a Stock Item the bakery wants on its shelves at all times.
_Avoid_: Par level, minimum stock, buffer

**Order Deadline**:
A Supplier's last moment to order for one of its deliveries: a number of days before the delivery at a time of day, in the Organization's timezone. At the moment itself it has passed.
_Avoid_: Order Cutoff (that is for Customers' Orders), cutoff, lead time

**Purchase Order**:
A record that the bakery has ordered Stock Items from a Supplier; receiving it adds the delivered quantities to Stock on Hand.
_Avoid_: PO (in prose), supplier order

**Purchase List**:
What the bakery must order from each Supplier, and by when, so that Stock Items arrive before the Production Plan needs them.
_Avoid_: Shopping list, reorder list
