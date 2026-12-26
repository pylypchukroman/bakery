# Stock usage comes from Orders until the Production Plan exists

Stock on Hand is calculated, never stored: a Stock Item's latest Stock Count minus usage since that count's date. Until the Production Plan exists, usage is the Orders delivered after the count, up to the day in question, multiplied through Recipes (Product → Preps → Stock Items), and charged on each Order's Delivery Date. We accept this ahead of Phase 3 because the bakery needs to see how much butter and flour is left now, and the Recipes entered for it carry straight over into the planner.

This temporarily departs from the product plan and ADR-0002, which derive usage from what the Production Plan says to make. The known errors: the Production Buffer isn't counted, so usage reads low, and ingredients for make-ahead Preps (laminated butter, levain) are charged on the Delivery Date, not the day they are mixed. Regular Stock Counts correct the drift. When the Production Plan arrives, usage switches to Production Plan × Recipe at each line's consumption stage, and this ADR is superseded.

Considered and rejected: a stored quantity decremented on each sale, because re-importing or editing an Order would have to adjust stock backwards; waiting for Phase 3, which leaves the bakery without a stock view; manual counts only, which can't answer "will we run out this week?".

Superseded in part by [ADR-0005](0005-stock-usage-from-demand-until-production-plan.md): usage is now Demand × Recipe rather than Orders × Recipe.
