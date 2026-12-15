-- ============================================================================
-- migration_v19.sql · Consultas v2, entrega E1 (la dueña mira)
--
-- "Plan — Consultas v2" en Notion, bloques 1 a 3. Sólo agrega: no cambia nada
-- de lo que usa la caja. Idempotente: se puede correr dos veces seguidas.
--
--   1. consultas_sesiones   la sesión de Consultas, en la base y no en un JWT
--   2. login_intentos       el límite de intentos del login
--   3. rol consultas        el usuario de Postgres de Consultas, con lo justo
--   4. pago_turno           cuánto se paga un turno, con historia
--   5. v_turnos             los turnos de las cajeras: cajera + día + franja
--   6. rcv_compras          lo que el registro de compras del SII dice de cada factura
--   7. v_negocio_mes        lo que queda cada mes, definido una sola vez
--
-- La clave del rol no va acá: la pone scripts/rol-consultas.sh con la variable
-- CONSULTAS_DB_PASSWORD del .env (la de la torre no sale de la torre).
-- ============================================================================
BEGIN;

-- 1. Sesiones -----------------------------------------------------------------
-- Consultas está en internet. Un JWT no se puede anular: si una cajera pierde
-- el teléfono o deja de trabajar, su token servía hasta vencer, y además se
-- firmaba con el mismo secreto de la caja (un token de la caja entraba acá).
-- La cookie lleva un número al azar; en la base queda sólo su hash.
CREATE TABLE IF NOT EXISTS consultas_sesiones (
    id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash          bytea       NOT NULL UNIQUE,
    employee_id         uuid        NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    creada_at           timestamptz NOT NULL DEFAULT now(),
    vista_at            timestamptz NOT NULL DEFAULT now(),
    expira_at           timestamptz NOT NULL,
    revocada_at         timestamptz,
    -- Entró con una clave que no sirve para internet: hasta cambiarla no ve nada.
    debe_cambiar_clave  boolean     NOT NULL DEFAULT false,
    agente              text
);
CREATE INDEX IF NOT EXISTS consultas_sesiones_empleado
    ON consultas_sesiones (employee_id) WHERE revocada_at IS NULL;
COMMENT ON TABLE consultas_sesiones IS
  'Sesiones de Consultas (la app del teléfono). token_hash = SHA-256 del valor '
  'de la cookie. La dueña: 30 días que se renuevan al usarla; una cajera: 14 h.';

-- 2. Intentos de login -------------------------------------------------------
-- 5 fallos del mismo RUT o 30 de la misma IP en 15 minutos bloquean 15 minutos.
-- Va en la base y no en memoria: sobrevive a un reinicio del backend.
CREATE TABLE IF NOT EXISTS login_intentos (
    id    bigserial   PRIMARY KEY,
    rut   varchar(12),
    ip    inet,
    ok    boolean     NOT NULL,
    at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_intentos_rut ON login_intentos (rut, at);
CREATE INDEX IF NOT EXISTS login_intentos_ip  ON login_intentos (ip, at);

-- 3. El usuario de Postgres de Consultas -------------------------------------
-- Hasta ahora Consultas entraba como postgres: un error que dejara mandar SQL
-- desde internet podía leer las cookies de la sesión del SII (sii_sesiones),
-- borrar ventas o ejecutar comandos en el contenedor (COPY … TO PROGRAM).
-- Con este rol lee sólo lo que muestra y escribe sólo lo suyo. Cada migración
-- de Consultas que agrega una tabla trae su GRANT.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'consultas') THEN
        CREATE ROLE consultas LOGIN;
    END IF;
END $$;

-- current_database(): en el PC se prueba en otras bases (pos_panchita_torre, …).
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO consultas', current_database()); END $$;
GRANT USAGE ON SCHEMA public TO consultas;

-- Lo que muestran Hoy y Negocio, y el login.
GRANT SELECT ON employees, cash_sessions, sales, sale_items, products, categories,
                settings, suppliers, dte_documents, dte_document_lines,
                stock_movements, v_indicadores
    TO consultas;

-- Lo suyo.
GRANT SELECT, INSERT, UPDATE, DELETE ON consultas_sesiones, login_intentos TO consultas;
GRANT USAGE ON SEQUENCE login_intentos_id_seq TO consultas;

-- Cambiar la propia clave, y dejar registro de lo que se hace desde Consultas.
GRANT UPDATE (password_hash) ON employees TO consultas;
GRANT INSERT ON action_logs TO consultas;

-- 4. Pago por turno ------------------------------------------------------------
-- Con historia: si el pago sube, los meses pasados no cambian. Cada turno se
-- paga con el valor vigente ese día. Lo cambia la dueña en Administrar (E2).
CREATE TABLE IF NOT EXISTS pago_turno (
    desde       date        PRIMARY KEY,
    monto       integer     NOT NULL CHECK (monto > 0),
    creado_por  uuid        REFERENCES employees(id) ON DELETE SET NULL,
    creado_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pago_turno (desde, monto) VALUES ('2000-01-01', 20000) ON CONFLICT DO NOTHING;

-- 5. Turnos --------------------------------------------------------------------
-- La caja registra sesiones, no turnos. Un turno es cajera + día + franja:
-- mañana si abrió antes de las 15:00; tarde si abrió desde las 15:00 o cerró
-- después de las 17:00. Así el turno doble (cerrar a las 16 y volver a abrir)
-- cuenta dos, y una reapertura en la misma franja no suma. Agosto: 64 sesiones,
-- 57 días-cajera; por franja, lo que de verdad se trabajó.
-- Sólo cuentas de cajera: lo que abre un admin no es un turno pagado.
CREATE OR REPLACE VIEW v_turnos AS
WITH s AS (
    SELECT cs.employee_id,
           cs.start_time AT TIME ZONE 'America/Santiago'                AS ini,
           coalesce(cs.end_time, now()) AT TIME ZONE 'America/Santiago' AS fin
      FROM cash_sessions cs
      JOIN employees e ON e.id = cs.employee_id
     WHERE e.role = 'cajero'
)
SELECT employee_id, ini::date AS dia, 'manana'::text AS franja FROM s WHERE ini::time < '15:00'
UNION
SELECT employee_id, ini::date, 'tarde' FROM s
 WHERE ini::time >= '15:00' OR fin::time > '17:00' OR fin::date > ini::date;

CREATE OR REPLACE VIEW v_turnos_pagados AS
SELECT t.employee_id, t.dia, t.franja,
       (SELECT p.monto FROM pago_turno p WHERE p.desde <= t.dia ORDER BY p.desde DESC LIMIT 1) AS monto
  FROM v_turnos t;

-- 6. El registro de compras del SII --------------------------------------------
-- El portal entrega los XML de forma intermitente: la noche del 27/10 faltaban
-- 41 (8 de agosto, 13 de septiembre, 21 de octubre), entre ellas dos facturas de
-- harina de $409.375. Sin ellas, las compras del mes salen bajas y Negocio
-- muestra más ganancia de la que hay. El registro de compras (RCV) sí las trae,
-- con sus montos: la conciliación de la corrida diaria lo consulta todos los días
-- y guarda acá cada fila. Sirve para contar la plata; el detalle (productos,
-- stock, costos por producto) sigue esperando el XML.
--
-- costo = Monto Total − Monto IVA Recuperable: neto + exento + otros impuestos
-- (+ IVA no recuperable), lo mismo que se cuenta de un XML.
CREATE TABLE IF NOT EXISTS rcv_compras (
    rut               varchar(12)   NOT NULL,
    doc_type          smallint      NOT NULL,
    folio             bigint        NOT NULL,
    emision           date          NOT NULL,
    periodo           char(6)       NOT NULL,
    proveedor         text,
    neto              numeric(14,2) NOT NULL DEFAULT 0,
    exento            numeric(14,2) NOT NULL DEFAULT 0,
    iva_recuperable   numeric(14,2) NOT NULL DEFAULT 0,
    total             numeric(14,2) NOT NULL DEFAULT 0,
    costo             numeric(14,2) NOT NULL DEFAULT 0,
    visto_at          timestamptz   NOT NULL DEFAULT now(),
    PRIMARY KEY (rut, doc_type, folio)
);
CREATE INDEX IF NOT EXISTS rcv_compras_emision ON rcv_compras (emision);
COMMENT ON TABLE rcv_compras IS
  'Filas del Registro de Compras del SII, una por documento (33, 34, 56, 61). '
  'La escribe la conciliación de la corrida diaria (dteReconcile.service.js).';

-- 7. Lo que queda cada mes -----------------------------------------------------
-- Todo en neto: el IVA de las ventas es del SII y el de las compras se
-- recupera; en bruto, lo que se paga en el F29 aparecía como ganancia (agosto:
-- $1.498.551 en bruto, $1.025.929 en neto). Las definiciones viven acá y no en
-- el código, para que el número se defina una sola vez.
--
--   ventas     sales.net_amount
--   compras    facturas (33, 34) y notas de débito (56) menos notas de crédito
--              (61) de proveedores que no son gasto: neto + exento + impuesto
--              adicional (el IVA es crédito fiscal, el impuesto adicional sí es
--              costo). Las guías (52) no: las trae la factura. Sin las líneas de
--              gasto que vienen dentro. Lo que el SII registra pero cuyo XML no
--              llegó se cuenta con los montos del RCV (sin_detalle).
--   almuerzo   esas líneas de gasto (la carne del almuerzo del personal).
--   servicios  proveedores con gasto_tipo 'mes': luz, gas, teléfono…
--   inversion  gasto_tipo 'inversion' (obras, equipos): se muestra, no se resta.
--   personal   gasto_tipo 'personal' (de la familia): no es del negocio.
--   cajeras    v_turnos_pagados.
--   queda      ventas − compras − almuerzo − servicios − cajeras.
--
-- Sin anulados ni ignorados. El mes de una factura es el de su emisión.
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
    -- Lo que el SII registra y cuyo XML no llegó (ni anulado ni ignorado: no está).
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
    SELECT date_trunc('month', dia)::date AS mes, count(*) AS turnos, sum(monto) AS cajeras
      FROM v_turnos_pagados GROUP BY 1
), meses AS (
    SELECT mes FROM ventas UNION SELECT mes FROM facturas UNION SELECT mes FROM turnos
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
             - coalesce(f.servicios, 0) - coalesce(t.cajeras, 0)) AS queda,
       -- Cuántas de las compras del mes se cuentan con el RCV porque su XML no llegó.
       coalesce(f.sin_detalle, 0)                   AS sin_detalle,
       round(coalesce(f.compras_sin_detalle, 0))    AS compras_sin_detalle
  FROM meses m
  LEFT JOIN ventas v   USING (mes)
  LEFT JOIN facturas f USING (mes)
  LEFT JOIN turnos t   USING (mes);

GRANT SELECT ON pago_turno, v_turnos, v_turnos_pagados, rcv_compras, v_negocio_mes TO consultas;

COMMIT;
