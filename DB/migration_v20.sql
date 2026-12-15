-- ============================================================================
-- migration_v20.sql · Consultas v2, bloques 4 y 5 (la dueña administra)
--
-- "Plan — Consultas v2" en Notion. Sólo agrega: no cambia nada de lo que usa
-- la caja. Idempotente: se puede correr dos veces seguidas. Necesita la v19.
--
--   1. turnos_ajustes       los turnos que se pagaron distinto de lo normal
--   2. v_turnos_pagados     los turnos con su monto, ya corregidos
--   3. gastos_sin_factura   el panadero, la señora de la casa y otros
--   4. v_negocio_mes        resta también los gastos sin factura
--   5. permisos             lo que Administrar escribe
-- ============================================================================
BEGIN;

-- 1. Turnos pagados distinto -----------------------------------------------------
-- Guarda sólo las excepciones: un turno corto que se pagó menos, uno que no se
-- pagó (monto 0) o uno que no pasó por la caja (no está en v_turnos). Lo que no
-- está acá se paga con pago_turno. Las correcciones las hace la dueña, que es
-- quien paga; borrar una vuelve el turno a lo normal.
CREATE TABLE IF NOT EXISTS turnos_ajustes (
    employee_id  uuid        NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    dia          date        NOT NULL,
    franja       text        NOT NULL CHECK (franja IN ('manana', 'tarde')),
    monto        integer     NOT NULL CHECK (monto >= 0),
    nota         text,
    creado_por   uuid        REFERENCES employees(id) ON DELETE SET NULL,
    creado_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, dia, franja)
);
COMMENT ON TABLE turnos_ajustes IS
  'Turnos de cajera pagados distinto del pago_turno vigente. monto 0 = no se pagó. '
  'Un turno que no está en v_turnos = uno que no pasó por la caja.';

-- 2. Los turnos con su monto ---------------------------------------------------------
-- Se reemplaza la de la v19: las columnas nuevas van al final.
CREATE OR REPLACE VIEW v_turnos_pagados AS
SELECT coalesce(t.employee_id, a.employee_id) AS employee_id,
       coalesce(t.dia, a.dia)                 AS dia,
       coalesce(t.franja, a.franja)           AS franja,
       coalesce(a.monto,
                (SELECT p.monto FROM pago_turno p WHERE p.desde <= coalesce(t.dia, a.dia)
                  ORDER BY p.desde DESC LIMIT 1)) AS monto,
       a.employee_id IS NOT NULL AS corregido,
       t.employee_id IS NULL     AS agregado,
       a.nota
  FROM v_turnos t
  FULL JOIN turnos_ajustes a
    ON a.employee_id = t.employee_id AND a.dia = t.dia AND a.franja = t.franja;

-- 3. Gastos sin factura ------------------------------------------------------------------
-- Lo que se paga en efectivo y no deja rastro en el SII. El id lo pone el
-- teléfono: si la señal se corta y se reintenta, no se anota dos veces. No se
-- borra: se anula, y queda quién y cuándo.
CREATE TABLE IF NOT EXISTS gastos_sin_factura (
    id           uuid        PRIMARY KEY,
    fecha        date        NOT NULL,
    concepto     text        NOT NULL CHECK (concepto IN ('panadero', 'casa', 'otro')),
    detalle      text,
    monto        integer     NOT NULL CHECK (monto > 0),
    creado_por   uuid        REFERENCES employees(id) ON DELETE SET NULL,
    creado_at    timestamptz NOT NULL DEFAULT now(),
    anulado_at   timestamptz,
    anulado_por  uuid        REFERENCES employees(id) ON DELETE SET NULL,
    CHECK (concepto <> 'otro' OR detalle IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS gastos_sin_factura_fecha ON gastos_sin_factura (fecha) WHERE anulado_at IS NULL;

-- 4. Lo que queda cada mes ----------------------------------------------------------------
-- La de la v19, más los gastos sin factura (se restan) y cuántos turnos del
-- mes se corrigieron (si ninguno, lo de las cajeras es un estimado). Un turno
-- que no se pagó (monto 0) no cuenta como turno.
CREATE OR REPLACE VIEW v_negocio_mes AS
WITH ventas AS (
    SELECT date_trunc('month', sale_date AT TIME ZONE 'America/Santiago')::date AS mes,
           sum(net_amount) AS ventas, sum(total_amount) AS ventas_con_iva
      FROM sales GROUP BY 1
), lineas_gasto AS (
    SELECT dte_document_id AS id, sum(line_amount) AS monto
      FROM dte_document_lines WHERE line_class = 'gasto' GROUP BY 1
), docs AS (
    SELECT date_trunc('month', d.issue_date)::date AS mes,
           CASE WHEN d.doc_type = 61 THEN -1 ELSE 1 END AS signo,
           d.net_amount + d.exempt_amount + d.other_tax_amount AS costo,
           coalesce(g.monto, 0) AS gasto_en_lineas,
           coalesce(s.tipo_compra, 'gondola') AS tipo_compra, s.gasto_tipo,
           false AS sin_detalle
      FROM dte_documents d
      LEFT JOIN suppliers s ON s.id = d.supplier_id
      LEFT JOIN lineas_gasto g ON g.id = d.id
     WHERE d.doc_type IN (33, 34, 56, 61) AND d.status NOT IN ('anulado', 'ignorado')
    UNION ALL
    SELECT date_trunc('month', r.emision)::date,
           CASE WHEN r.doc_type = 61 THEN -1 ELSE 1 END,
           r.costo, 0,
           coalesce(s.tipo_compra, 'gondola'), s.gasto_tipo,
           true
      FROM rcv_compras r
      LEFT JOIN suppliers s ON s.rut = r.rut
     WHERE NOT EXISTS (SELECT 1 FROM dte_documents d
                        WHERE d.issuer_rut = r.rut
                          AND d.doc_type = r.doc_type AND d.folio = r.folio)
), facturas AS (
    SELECT mes,
           count(*)                FILTER (WHERE sin_detalle AND tipo_compra <> 'gasto') AS sin_detalle,
           sum(signo * costo)      FILTER (WHERE sin_detalle AND tipo_compra <> 'gasto') AS compras_sin_detalle,
           sum(signo * (costo - gasto_en_lineas)) FILTER (WHERE tipo_compra <> 'gasto') AS compras,
           sum(signo * gasto_en_lineas)           FILTER (WHERE tipo_compra <> 'gasto') AS almuerzo,
           sum(signo * costo) FILTER (WHERE gasto_tipo = 'mes')       AS servicios,
           sum(signo * costo) FILTER (WHERE gasto_tipo = 'inversion') AS inversion,
           sum(signo * costo) FILTER (WHERE gasto_tipo = 'personal')  AS personal
      FROM docs GROUP BY mes
), turnos AS (
    SELECT date_trunc('month', dia)::date AS mes,
           count(*) FILTER (WHERE monto > 0) AS turnos, sum(monto) AS cajeras,
           count(*) FILTER (WHERE corregido) AS corregidos
      FROM v_turnos_pagados GROUP BY 1
), sin_factura AS (
    SELECT date_trunc('month', fecha)::date AS mes, sum(monto) AS monto
      FROM gastos_sin_factura WHERE anulado_at IS NULL GROUP BY 1
), meses AS (
    SELECT mes FROM ventas UNION SELECT mes FROM facturas UNION SELECT mes FROM turnos
    UNION SELECT mes FROM sin_factura
)
SELECT m.mes,
       round(coalesce(v.ventas, 0))         AS ventas,
       round(coalesce(v.ventas_con_iva, 0)) AS ventas_con_iva,
       round(coalesce(f.compras, 0))        AS compras,
       round(coalesce(f.almuerzo, 0))       AS almuerzo,
       round(coalesce(f.servicios, 0))      AS servicios,
       round(coalesce(f.inversion, 0))      AS inversion,
       round(coalesce(f.personal, 0))       AS personal,
       coalesce(t.turnos, 0)                AS turnos,
       coalesce(t.cajeras, 0)               AS cajeras,
       round(coalesce(v.ventas, 0) - coalesce(f.compras, 0) - coalesce(f.almuerzo, 0)
             - coalesce(f.servicios, 0) - coalesce(t.cajeras, 0) - coalesce(g.monto, 0)) AS queda,
       coalesce(f.sin_detalle, 0)                   AS sin_detalle,
       round(coalesce(f.compras_sin_detalle, 0))    AS compras_sin_detalle,
       coalesce(g.monto, 0)                 AS sin_factura,
       coalesce(t.corregidos, 0)            AS turnos_corregidos
  FROM meses m
  LEFT JOIN ventas v      USING (mes)
  LEFT JOIN facturas f    USING (mes)
  LEFT JOIN turnos t      USING (mes)
  LEFT JOIN sin_factura g USING (mes);

-- 5. Permisos -------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON turnos_ajustes TO consultas;
GRANT SELECT, INSERT ON gastos_sin_factura TO consultas;
GRANT UPDATE (anulado_at, anulado_por) ON gastos_sin_factura TO consultas;
-- El pago por turno: uno nuevo desde una fecha, o corregir el de esa fecha.
GRANT INSERT ON pago_turno TO consultas;
GRANT UPDATE (monto, creado_por, creado_at) ON pago_turno TO consultas;
-- Alta, baja, clave y tarjeta de las cajeras. Que sólo sean cajeras lo
-- revisa el backend; acá, al menos, nunca se borra a nadie.
GRANT INSERT ON employees TO consultas;
GRANT UPDATE (is_active, barcode, password_hash) ON employees TO consultas;
GRANT SELECT ON v_turnos_pagados, v_negocio_mes TO consultas;

COMMIT;
