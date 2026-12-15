-- ============================================================================
-- migration_v24.sql · Plan de mejoras de caja, Consultas y base
--
-- "Plan — Mejoras de caja, Consultas y base" en Notion. La base de lo que se
-- instala junto con Consultas v2:
--
--   1. migraciones        qué migraciones tiene esta base (E3)
--   2. JIT apagado        Negocio pasa de ~2 s a ~0,1 s (A1)
--   3. índices que faltan (A2)
--   4. sueldos de prueba  las 2 filas de payroll_logs del 29/10/2025 (E4)
--   5. huella de la venta el cobro a prueba de cortes (B1)
--   6. avisar_cambio()    el teléfono y la caja se actualizan por aviso (D1)
--
-- Funciona igual con las imágenes de antes: volver atrás es cambiar de imagen,
-- no restaurar la base. Idempotente. Necesita la v23.
-- ============================================================================
BEGIN;

-- 1. Migraciones -----------------------------------------------------------------------
-- Cada migración desde ésta se anota al final. Las de Consultas v2 (v19 a
-- v23) se reconocen por lo que dejaron, con la fecha en que la v24 las
-- encontró; las de antes las revisa instalar.sh por sus marcas.
CREATE TABLE IF NOT EXISTS migraciones (
    version     text PRIMARY KEY,
    aplicada_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE migraciones IS
  'Qué migraciones tiene esta base. v19 a v23: la fecha es cuando la v24 las encontró.';

INSERT INTO migraciones (version)
SELECT v FROM (VALUES
    ('v19', to_regclass('public.rcv_compras') IS NOT NULL),
    ('v20', to_regclass('public.gastos_sin_factura') IS NOT NULL),
    ('v21', to_regclass('public.conteos') IS NOT NULL),
    ('v22', to_regclass('public.recepciones_pedidas') IS NOT NULL),
    ('v23', EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'customer_orders'
                       AND column_name = 'ticket_impreso_at'))
) AS hay(v, esta)
WHERE esta
ON CONFLICT (version) DO NOTHING;

-- 2. JIT -------------------------------------------------------------------------------
-- Con 60 mil ventas el JIT compila más de lo que ahorra: v_negocio_mes tardaba
-- ~2 s, casi todo compilando. Vale para las conexiones nuevas: las de la caja y
-- Consultas se abren de nuevo al levantar las imágenes.
DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
END $$;

-- 3. Índices que faltan ----------------------------------------------------------------
-- Las claves foráneas que se recorren al revés (los ítems de una venta, de un
-- pedido, de una orden de compra) no tenían índice. Las tablas son chicas: el
-- bloqueo dura milisegundos.
CREATE INDEX IF NOT EXISTS sale_items_venta              ON sale_items (sale_id);
CREATE INDEX IF NOT EXISTS purchase_order_items_orden    ON purchase_order_items (purchase_order_id);
CREATE INDEX IF NOT EXISTS customer_order_items_pedido   ON customer_order_items (order_id);
CREATE INDEX IF NOT EXISTS cambios_precio_producto       ON cambios_precio (product_id);
CREATE INDEX IF NOT EXISTS dte_documents_consolidada_por ON dte_documents (consolidated_by_id)
    WHERE consolidated_by_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cash_sessions_empleado        ON cash_sessions (employee_id);

-- 4. Sueldos de prueba -----------------------------------------------------------------
-- Consultas v1 dejó 2 sueldos de prueba de $500.000 el 29/10/2025. Nadie los
-- pagó y sólo los leía el reporte de ganancia de la caja, que sale (A6). Se
-- borran sólo si siguen siendo esos: mismo id, monto y día.
DELETE FROM payroll_logs
 WHERE id IN ('7ab6de8a-1cc5-48be-808a-0b7e288b572b', '8383a96e-e9c0-4d26-a588-a5924bff6b49')
   AND amount = 500000
   AND (created_at AT TIME ZONE 'America/Santiago')::date = DATE '2025-10-29';

-- 5. Huella de la venta ---------------------------------------------------------------
-- La pantalla genera el id de la venta al empezar el carro y lo manda al cobrar
-- (B1). Si llega dos veces, la caja devuelve la que ya entró sólo si es el mismo
-- carro: esta huella (sha256 del medio de pago y los ítems tal como llegaron).
-- Nula en las ventas sin id: las de antes y las de una pantalla vieja.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS huella text;
COMMENT ON COLUMN sales.huella IS
  'B1: sha256 del carro que mandó la pantalla con su id. Un reintento con el mismo id y otra huella es 409.';

-- 6. Avisos de cambios (D1) -------------------------------------------------------------
-- Consultas y la caja escuchan 'cambios' para recargar lo que está a la vista
-- en vez de preguntar cada minuto. Un aviso por sentencia, no por fila: recibir
-- una factura que mueve 40 productos es un aviso, y Postgres junta los iguales
-- de una misma transacción. Sólo si la sentencia tocó filas: las consultas
-- periódicas de la caja (UPDATE ... WHERE que no encuentra nada) no avisan. El
-- aviso dice sólo qué tabla cambió: ni montos ni datos.
CREATE OR REPLACE FUNCTION avisar_cambio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM filas) THEN
        PERFORM pg_notify('cambios', TG_TABLE_NAME);
    END IF;
    RETURN NULL;
END $$;
COMMENT ON FUNCTION avisar_cambio() IS
  'D1: pg_notify(''cambios'', tabla) una vez por sentencia que tocó filas. Lo escuchan Consultas y la caja.';

SET LOCAL client_min_messages = warning;  -- sin los NOTICE de DROP TRIGGER IF EXISTS
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['customer_orders', 'customer_order_items', 'sales', 'cash_sessions', 'cambios_precio',
                             'conteos', 'conteo_lineas', 'recepciones_pedidas', 'dte_documents', 'gastos_sin_factura',
                             'turnos_ajustes', 'pago_turno', 'incidencias'] LOOP
        IF to_regclass(format('public.%I', t)) IS NULL THEN CONTINUE; END IF;
        -- Tres triggers por tabla: una tabla de transición sirve para un solo evento.
        EXECUTE format('DROP TRIGGER IF EXISTS avisar_insert ON %I', t);
        EXECUTE format('DROP TRIGGER IF EXISTS avisar_update ON %I', t);
        EXECUTE format('DROP TRIGGER IF EXISTS avisar_delete ON %I', t);
        EXECUTE format('CREATE TRIGGER avisar_insert AFTER INSERT ON %I REFERENCING NEW TABLE AS filas
                        FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio()', t);
        EXECUTE format('CREATE TRIGGER avisar_update AFTER UPDATE ON %I REFERENCING NEW TABLE AS filas
                        FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio()', t);
        EXECUTE format('CREATE TRIGGER avisar_delete AFTER DELETE ON %I REFERENCING OLD TABLE AS filas
                        FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio()', t);
    END LOOP;
END $$;

INSERT INTO migraciones (version) VALUES ('v24') ON CONFLICT (version) DO NOTHING;

COMMIT;
