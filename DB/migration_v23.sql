-- ============================================================================
-- migration_v23.sql · Consultas v2, bloque 9 (Pedidos de producción)
--
-- "Plan — Consultas v2" en Notion. La dueña ve los pedidos de clientes (tortas,
-- empanadas, dulces) por día, marca los listos y toma pedidos nuevos desde el
-- teléfono. Los pedidos son los mismos de la caja (customer_orders), con la
-- misma forma: una torta es su base (bizcocho y tamaño, con el precio de la
-- variante) más sus sabores, unidos por group_id. La caja los sigue cobrando al
-- entregarlos (completeOrder).
--
--   1. customer_orders: listo_at, listo_por, origen y ticket_impreso_at
--   2. el aviso a la caja para imprimir el ticket de producción
--   3. permisos
--
-- Sólo agrega. Idempotente. Necesita la v19.
-- ============================================================================
BEGIN;

-- 1. Columnas nuevas -------------------------------------------------------------------
-- Listo: lo marca la dueña (status listo_para_entrega, que la caja ya conoce),
-- con quién y cuándo. origen: dónde se tomó. ticket_impreso_at: el ticket de
-- producción de un pedido tomado en el teléfono lo imprime la caja; queda
-- anotado para no imprimirlo dos veces.
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS listo_at timestamptz;
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS listo_por uuid REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'caja';
ALTER TABLE customer_orders ADD COLUMN IF NOT EXISTS ticket_impreso_at timestamptz;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_orders_origen_valido') THEN
        ALTER TABLE customer_orders ADD CONSTRAINT customer_orders_origen_valido CHECK (origen IN ('caja', 'consultas'));
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS customer_orders_entrega ON customer_orders (delivery_date) WHERE status <> 'cancelado';

-- 2. El ticket de producción ---------------------------------------------------------------
-- Un pedido tomado en el teléfono avisa a la caja (LISTEN pedidos), que imprime
-- el ticket en la térmica. Si no estaba escuchando, lo encuentra en su
-- revisión de cada minuto. El aviso va al confirmar la transacción, cuando el
-- pedido ya tiene sus ítems.
CREATE OR REPLACE FUNCTION avisar_pedido_consultas() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.origen = 'consultas' THEN
        PERFORM pg_notify('pedidos', NEW.id::text);
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS customer_orders_avisar ON customer_orders;
CREATE TRIGGER customer_orders_avisar AFTER INSERT ON customer_orders
    FOR EACH ROW EXECUTE FUNCTION avisar_pedido_consultas();

-- 3. Permisos ------------------------------------------------------------------------------
-- Consultas toma pedidos (origen 'consultas'), marca listos, corrige la entrega
-- y el cliente, y cancela. El cobro y la plata de la caja siguen en la caja.
GRANT SELECT, INSERT ON customer_orders, customer_order_items TO consultas;
GRANT UPDATE (status, listo_at, listo_por, delivery_date, customer_name, customer_phone, notes, motive)
    ON customer_orders TO consultas;
GRANT SELECT ON product_variants, composition_rules TO consultas;

COMMIT;
