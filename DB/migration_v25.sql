-- ============================================================================
-- migration_v25.sql · Plan de mejoras: gastos y facturas del SII
--
-- "Plan — Mejoras de caja, Consultas y base" en Notion, bloque G:
--
--   1. proveedores por clasificar  la dueña dice qué es cada proveedor nuevo,
--                                  y mientras no lo dice su factura no se
--                                  ofrece para recibir (G2)
--   2. v_gastos_sii                las facturas de gasto del SII, por mes (G3)
--   3. codigos_off                 lo que respondió Open Food Facts por cada
--                                  código de barras (G7)
--   5. rol caja                    la caja deja de entrar como superusuario (E1)
--
-- Funciona igual con las imágenes de antes: volver atrás es cambiar de imagen,
-- no restaurar la base (la vista de por recibir sólo deja fuera, además, lo de
-- un proveedor nuevo sin clasificar). Idempotente. Necesita la v24.
-- ============================================================================
BEGIN;

-- 1. Proveedores por clasificar (G2) ----------------------------------------------------
-- «Nuevo» es sin tipo y con alguna factura desde el corte de la instalación
-- (dte_fecha_corte, la fija instalar.sh): los proveedores viejos que siguen sin
-- tipo no aparecen. Sin corte (antes de instalar), nadie está por clasificar.
CREATE OR REPLACE VIEW v_proveedores_por_clasificar AS
SELECT s.id, s.name AS nombre, s.rut,
       count(*)::int                                          AS facturas,
       sum(d.total_amount)                                    AS monto,
       min(d.issue_date)                                      AS desde,
       (array_agg(d.id ORDER BY d.issue_date, d.folio))[1]    AS primera_factura
  FROM suppliers s
  JOIN dte_documents d ON d.supplier_id = s.id
 WHERE s.tipo_compra IS NULL
   AND d.status NOT IN ('anulado', 'ignorado')
   AND d.issue_date >= (SELECT value::date FROM settings WHERE key = 'dte_fecha_corte')
 GROUP BY s.id, s.name, s.rut;
COMMENT ON VIEW v_proveedores_por_clasificar IS
  'G2: proveedores sin tipo con facturas desde la instalación. Su factura no se ofrece para recibir hasta que la dueña los clasifica.';

CREATE OR REPLACE FUNCTION proveedor_por_clasificar(p_supplier uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM v_proveedores_por_clasificar WHERE id = p_supplier)
$$;

-- Lo mismo de la v22, más: no de un proveedor nuevo sin clasificar. Si fuera de
-- gasto, la cajera lo recibiría y crearía productos.
CREATE OR REPLACE VIEW v_facturas_por_recibir AS
SELECT d.id, d.doc_type, d.folio, d.issuer_rut, d.issuer_name, d.supplier_id, d.issue_date, d.total_amount
  FROM dte_documents d
 WHERE d.status = 'pendiente'
   AND d.kind = 'mercaderia'
   AND d.doc_type IN (33, 34, 46, 52)
   AND NOT EXISTS (SELECT 1 FROM suppliers sg WHERE sg.id = d.supplier_id AND sg.tipo_compra = 'gasto')
   AND EXISTS (SELECT 1 FROM dte_document_lines lm
                WHERE lm.dte_document_id = d.id AND lm.line_class IN ('producto', 'sin_nombre'))
   AND NOT (d.doc_type = 52 AND EXISTS (SELECT 1 FROM dte_documents fc
                                         WHERE fc.id = d.consolidated_by_id AND fc.status = 'procesado'))
   AND NOT proveedor_por_clasificar(d.supplier_id);

-- El rol consultas no escribe suppliers (v19): clasifica por esta función, que
-- sólo toca proveedores sin tipo. mercaderia queda como góndola (lo mismo que
-- sin tipo hasta hoy); el resto es gasto, de su tipo.
CREATE OR REPLACE FUNCTION clasificar_proveedor(p_supplier uuid, p_tipo text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
    IF p_tipo IS NULL OR p_tipo NOT IN ('mercaderia', 'mes', 'inversion', 'personal') THEN
        RAISE EXCEPTION 'Tipo de proveedor no válido: %', p_tipo USING ERRCODE = '22023';
    END IF;
    UPDATE suppliers
       SET tipo_compra = CASE WHEN p_tipo = 'mercaderia' THEN 'gondola' ELSE 'gasto' END,
           gasto_tipo  = CASE WHEN p_tipo = 'mercaderia' THEN NULL ELSE p_tipo END
     WHERE id = p_supplier AND tipo_compra IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n > 0;
END $$;
COMMENT ON FUNCTION clasificar_proveedor(uuid, text) IS
  'G2: la dueña clasifica un proveedor sin tipo desde Consultas: mercaderia, mes, inversion o personal.';
REVOKE ALL ON FUNCTION clasificar_proveedor(uuid, text) FROM PUBLIC;

-- Clasificar cambia lo que se puede recibir y los números de Negocio: avisa (D1).
SET LOCAL client_min_messages = warning;
DROP TRIGGER IF EXISTS avisar_insert ON suppliers;
DROP TRIGGER IF EXISTS avisar_update ON suppliers;
DROP TRIGGER IF EXISTS avisar_delete ON suppliers;
CREATE TRIGGER avisar_insert AFTER INSERT ON suppliers REFERENCING NEW TABLE AS filas
    FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio();
CREATE TRIGGER avisar_update AFTER UPDATE ON suppliers REFERENCING NEW TABLE AS filas
    FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio();
CREATE TRIGGER avisar_delete AFTER DELETE ON suppliers REFERENCING OLD TABLE AS filas
    FOR EACH STATEMENT EXECUTE FUNCTION avisar_cambio();

-- 2. Gastos del SII (G3) ----------------------------------------------------------------
-- Las facturas de los proveedores de gasto, como las cuenta v_negocio_mes: las
-- que tienen XML y, de las que no, el monto del registro de compras. La nota de
-- crédito resta. sin_detalle: del registro de compras, sin XML.
CREATE OR REPLACE VIEW v_gastos_sii AS
SELECT date_trunc('month', d.issue_date)::date                        AS mes,
       d.issue_date                                                   AS fecha,
       coalesce(s.name, d.issuer_name)                                AS proveedor,
       d.issuer_rut                                                   AS rut,
       d.doc_type, d.folio,
       (CASE WHEN d.doc_type = 61 THEN -1 ELSE 1 END)
         * (d.net_amount + d.exempt_amount + d.other_tax_amount)      AS monto,
       s.gasto_tipo,
       false                                                          AS sin_detalle
  FROM dte_documents d
  JOIN suppliers s ON s.id = d.supplier_id AND s.tipo_compra = 'gasto'
 WHERE d.doc_type IN (33, 34, 56, 61)
   AND d.status NOT IN ('anulado', 'ignorado')
UNION ALL
SELECT date_trunc('month', r.emision)::date, r.emision, coalesce(s.name, r.rut), r.rut, r.doc_type, r.folio,
       (CASE WHEN r.doc_type = 61 THEN -1 ELSE 1 END) * r.costo, s.gasto_tipo, true
  FROM rcv_compras r
  JOIN suppliers s ON s.rut = r.rut AND s.tipo_compra = 'gasto'
 WHERE NOT EXISTS (SELECT 1 FROM dte_documents d
                    WHERE d.issuer_rut = r.rut AND d.doc_type = r.doc_type AND d.folio = r.folio);
COMMENT ON VIEW v_gastos_sii IS
  'G3: facturas de gasto del SII por mes, como las cuenta v_negocio_mes (servicios = mes, inversión, personal).';

-- 3. Respuestas de Open Food Facts (G7) --------------------------------------------------
-- Cada código se consulta una sola vez, también los que no encontró
-- (encontrado = false). Datos con licencia ODbL: la pantalla cita la fuente.
CREATE TABLE IF NOT EXISTS codigos_off (
    codigo       text        PRIMARY KEY,
    encontrado   boolean     NOT NULL,
    nombre       text,
    marca        text,
    cantidad     text,
    consultado_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE codigos_off IS
  'G7: lo que respondió Open Food Facts por código de barras (nombre, marca, tamaño). ODbL: se cita la fuente.';

-- 4. Permisos de Consultas ---------------------------------------------------------------
GRANT SELECT ON v_proveedores_por_clasificar, v_gastos_sii TO consultas;
GRANT EXECUTE ON FUNCTION clasificar_proveedor(uuid, text), proveedor_por_clasificar(uuid) TO consultas;
GRANT SELECT, INSERT, UPDATE ON codigos_off TO consultas;

-- 5. Rol de la caja (E1) ----------------------------------------------------------------
-- La caja entraba como postgres (superusuario: podía crear extensiones, leer
-- archivos del servidor y ejecutar programas). Ahora entra como caja, sin nada
-- de eso: lee y escribe las tablas, y nada más. Con permisos y no siendo dueña:
-- no puede borrar ni alterar tablas. Las migraciones siguen corriendo como
-- postgres, y lo que creen después le llega solo (DEFAULT PRIVILEGES). La
-- clave la pone scripts/rol-caja.sh, desde el .env. La imagen de antes sigue
-- entrando como postgres: volver atrás no depende de esto.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'caja') THEN
        CREATE ROLE caja NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
    END IF;
    EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO caja', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO caja;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public TO caja;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO caja;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO caja;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES TO caja;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO caja;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO caja;

INSERT INTO migraciones (version) VALUES ('v25') ON CONFLICT (version) DO NOTHING;

COMMIT;
