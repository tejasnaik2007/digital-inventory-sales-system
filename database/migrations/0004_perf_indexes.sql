-- Speed up the dashboard and reports (date-range and store filters).
CREATE INDEX IF NOT EXISTS idx_sales_store_sold ON sales(store_id, sold_at);
CREATE INDEX IF NOT EXISTS idx_purchases_store_at ON purchases(store_id, purchased_at);
CREATE INDEX IF NOT EXISTS idx_expenses_store_spent ON expenses(store_id, spent_at);
CREATE INDEX IF NOT EXISTS idx_sale_returns_at ON sale_returns(returned_at);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_at ON purchase_returns(returned_at);
CREATE INDEX IF NOT EXISTS idx_products_expiry ON products(active, expiry_date);
CREATE INDEX IF NOT EXISTS idx_products_low ON products(active, min_stock, stock);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_status_sold ON sales(status, sold_at);
