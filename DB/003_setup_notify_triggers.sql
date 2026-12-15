-- DB/003_setup_notify_triggers.sql

-- 1. Create the generic trigger function
CREATE OR REPLACE FUNCTION notify_table_update()
RETURNS TRIGGER AS $$
DECLARE
    payload_json text;
BEGIN
    -- Construct a simple JSON payload containing only essential metadata
    -- to keep the payload size well below the 8000 byte limit of NOTIFY.
    
    -- We assume standard tables with an 'id' primary key for this generic trigger.
    IF TG_OP = 'DELETE' THEN
        payload_json = json_build_object(
            'table', TG_TABLE_NAME,
            'action', TG_OP,
            'id', OLD.id
        )::text;
    ELSE
        payload_json = json_build_object(
            'table', TG_TABLE_NAME,
            'action', TG_OP,
            'id', NEW.id
        )::text;
    END IF;

    -- Broadcast the notification to the 'db_notifications' channel
    PERFORM pg_notify('db_notifications', payload_json);

    -- Return the updated row (important for BEFORE/AFTER triggers)
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Attach the trigger to the 'sales' table
-- We use AFTER INSERT to ensure the row actually committed before notifying clients.
DROP TRIGGER IF EXISTS sales_notify_trigger ON sales;
CREATE TRIGGER sales_notify_trigger
AFTER INSERT OR UPDATE ON sales
FOR EACH ROW
EXECUTE FUNCTION notify_table_update();

-- 3. Attach the trigger to the 'action_logs' table (for cash movements)
DROP TRIGGER IF EXISTS action_logs_notify_trigger ON action_logs;
CREATE TRIGGER action_logs_notify_trigger
AFTER INSERT OR UPDATE ON action_logs
FOR EACH ROW
EXECUTE FUNCTION notify_table_update();

-- 4. Optionally, attach to 'purchase_orders' and 'products' if you want realtime
-- stock and incoming order updates immediately on the dashboard.
DROP TRIGGER IF EXISTS purchase_orders_notify_trigger ON purchase_orders;
CREATE TRIGGER purchase_orders_notify_trigger
AFTER INSERT OR UPDATE ON purchase_orders
FOR EACH ROW
EXECUTE FUNCTION notify_table_update();

DROP TRIGGER IF EXISTS products_notify_trigger ON products;
CREATE TRIGGER products_notify_trigger
AFTER UPDATE ON products
FOR EACH ROW
EXECUTE FUNCTION notify_table_update();

-- Note: We focus on metadata (ID and table name). The listening backend 
-- will refetch the required full row data or inform the frontend to refetch,
-- ensuring the SSE streams and database logs don't get bloated.
