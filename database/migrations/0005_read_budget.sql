-- Cut D1 rows read (free plan: 5M/day). Sale lines are read by the dashboard and profit report;
-- this covering index answers them from the index alone (one row read per line instead of two).
CREATE INDEX IF NOT EXISTS idx_sale_items_cover ON sale_items(sale_id, product_id, qty, cost, total);
CREATE INDEX IF NOT EXISTS idx_sale_return_items_return ON sale_return_items(return_id);
