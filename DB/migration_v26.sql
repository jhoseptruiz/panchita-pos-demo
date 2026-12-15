-- ============================================================================
-- migration_v26.sql · Pedidos: cuánto del abono entró en efectivo a la caja
--
-- Un pedido guardaba un solo medio para todo el abono (down_payment_method).
-- Desde que la caja puede corregir un pedido y sumarle un abono nuevo, el abono
-- puede venir mezclado (parte con tarjeta, parte en efectivo), y al eliminar el
-- pedido la caja devolvía en efectivo el abono entero o nada. abono_efectivo es
-- lo que de verdad entró en efectivo a la caja: es lo que se devuelve.
--
-- Lo de Consultas (medio 'duena') nunca entra a la caja: queda en 0.
-- Funciona igual con las imágenes de antes (no leen la columna). Idempotente.
-- Necesita la v25.
-- ============================================================================
BEGIN;

ALTER TABLE customer_orders
    ADD COLUMN IF NOT EXISTS abono_efectivo numeric(10,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN customer_orders.abono_efectivo IS
  'Parte del abono que entró en efectivo a la caja (lo que se devuelve si el pedido se elimina).';

-- Hasta ahora el abono era de un solo medio: si fue en efectivo, entró entero.
UPDATE customer_orders
   SET abono_efectivo = coalesce(down_payment, 0)
 WHERE down_payment_method = 'efectivo'
   AND abono_efectivo = 0
   AND coalesce(down_payment, 0) > 0;

INSERT INTO migraciones (version) VALUES ('v26') ON CONFLICT (version) DO NOTHING;

COMMIT;
