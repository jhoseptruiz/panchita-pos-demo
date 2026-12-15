-- ============================================================================
-- migration_v22.sql · Consultas v2, bloque 8 (Recibir desde el teléfono)
--
-- "Plan — Consultas v2" en Notion. La cajera revisa la factura del SII en el
-- teléfono y dice qué producto es cada línea y cuánto llegó. Quien lo aplica
-- es la caja, con el mismo quickReceiveFromDte de su botón Recibir: las reglas
-- de recepción (pedidos, guías, costos, precios, productos nuevos) siguen en
-- un solo lugar, y la caja no abre ninguna puerta nueva.
--
--   1. v_facturas_por_recibir   qué facturas se pueden recibir (caja y Consultas)
--   2. recepciones_pedidas      lo que confirmó la cajera, esperando a la caja
--
-- Sólo agrega. Idempotente. Necesita la v19.
-- ============================================================================
BEGIN;

-- 1. Facturas por recibir -----------------------------------------------------------
-- El criterio de «Por recibir» de la caja (resumenBandeja en dteQuery.service.js):
-- pendiente, de mercadería, de un tipo que suma stock (33, 34, 46, 52), de un
-- proveedor que no es de gasto, con alguna línea de mercadería, y no una guía
-- que ya entró con su factura.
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
                                         WHERE fc.id = d.consolidated_by_id AND fc.status = 'procesado'));

-- 2. Recepciones pedidas desde el teléfono --------------------------------------------
-- overrides tiene la forma que ya recibe quickReceiveFromDte:
--   { [lineId]: { productId, quantityReceived, code } }
-- La caja la toma (pedida → aplicando), la aplica y anota el resultado
-- (aplicada) o el error (fallo). Una factura tiene a lo más una recepción viva:
-- tocar dos veces no la recibe dos veces. Una que falló se puede volver a pedir.
--
-- El id lo pone el teléfono: si la señal se corta y se reintenta, es la misma.
CREATE TABLE IF NOT EXISTS recepciones_pedidas (
    id               uuid        PRIMARY KEY,
    dte_document_id  uuid        NOT NULL REFERENCES dte_documents(id) ON DELETE CASCADE,
    overrides        jsonb       NOT NULL DEFAULT '{}'::jsonb,
    pedido_por       uuid        REFERENCES employees(id) ON DELETE SET NULL,
    pedido_at        timestamptz NOT NULL DEFAULT now(),
    estado           text        NOT NULL DEFAULT 'pedida'
                                 CHECK (estado IN ('pedida', 'aplicando', 'aplicada', 'fallo')),
    tomada_at        timestamptz,
    aplicada_at      timestamptz,
    resultado        jsonb,
    error            text
);
CREATE UNIQUE INDEX IF NOT EXISTS recepciones_pedidas_una_viva
    ON recepciones_pedidas (dte_document_id) WHERE estado <> 'fallo';
CREATE INDEX IF NOT EXISTS recepciones_pedidas_por_aplicar
    ON recepciones_pedidas (pedido_at) WHERE estado = 'pedida';

-- La caja escucha (LISTEN recepciones) y la aplica al tiro; si no estaba
-- escuchando, la encuentra al arrancar o en su revisión de cada minuto.
CREATE OR REPLACE FUNCTION avisar_recepcion_pedida() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('recepciones', NEW.id::text);
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recepciones_pedidas_avisar ON recepciones_pedidas;
CREATE TRIGGER recepciones_pedidas_avisar AFTER INSERT ON recepciones_pedidas
    FOR EACH ROW EXECUTE FUNCTION avisar_recepcion_pedida();

GRANT SELECT ON v_facturas_por_recibir TO consultas;
GRANT SELECT, INSERT ON recepciones_pedidas TO consultas;

COMMIT;
