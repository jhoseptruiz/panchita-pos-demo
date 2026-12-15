-- ============================================================================
-- migration_v17.sql · Anular una venta
--
-- No existía cómo anular una venta: un cobro equivocado quedaba en la caja, en
-- el stock y en los reportes. Anular (sale.service.js, anularVenta) saca la
-- venta de sales y sale_items —así ningún cierre ni reporte la cuenta, sin
-- tocar cada consulta— y la guarda acá completa, con quién, cuándo y por qué.
-- Idempotente: se puede correr dos veces seguidas sobre la misma base.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS ventas_anuladas (
    id           uuid PRIMARY KEY,                      -- el id que tenía la venta
    venta        jsonb NOT NULL,                        -- la venta tal como era
    items        jsonb NOT NULL,                        -- sus líneas
    motivo       text,
    anulada_por  uuid REFERENCES employees(id) ON DELETE SET NULL,
    anulada_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ventas_anuladas_anulada_at ON ventas_anuladas (anulada_at);

COMMIT;
