-- ============================================================================
-- migration_v15.sql · Caja con código de barras y facturas que deciden solas
--
-- Todo el esquema de la salida a producción del 24/10 ("Plan — Salida a
-- producción: caja y facturas" en Notion). Idempotente: se puede correr dos
-- veces seguidas sobre la misma base.
--
--   1. products.pendiente       lo que nace de factura espera a la caja (V0)
--   2. products.costo_ref       el costo con que se fijó el precio (Pr)
--   3. origen 'caja'            lo que crea la caja a la 3ª venta
--   4. sale_items.scanned_code  lo que se escaneó, aunque no fuera un producto
--   5. codigos_aprendidos       qué pasó con cada código (no el conteo)
--   6. rechazos_codigo          los «No es esto» (regla 7)
--   7. suppliers.tipo_compra    góndola · granel · insumo · gasto (B1)
--   8. cambios_precio           las etiquetas por cambiar (Pr)
--   9. quantity_received        lo que de verdad llegó de cada línea (Rec2)
--  10. v_indicadores            los dos números del criterio de cierre (M)
-- ============================================================================
BEGIN;

-- 1. Pendiente ---------------------------------------------------------------
-- Un producto que nace de factura trae nombre, costo y stock, pero no precio:
-- el precio lo pone la caja. Mientras tanto queda fuera de todo lo que filtra
-- por is_active (búsqueda de la caja, reposición, bajo stock, apareo), sin
-- tener que tocar esas consultas.
ALTER TABLE products ADD COLUMN IF NOT EXISTS pendiente boolean NOT NULL DEFAULT false;
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_pendiente_inactivo;
ALTER TABLE products ADD  CONSTRAINT products_pendiente_inactivo
  CHECK (NOT (pendiente AND is_active));
COMMENT ON COLUMN products.pendiente IS
  'Nació de factura y espera a la caja: sin precio hasta 3 ventas al mismo '
  'precio. Siempre con is_active = false.';

-- 2. Costo de referencia -----------------------------------------------------
-- El precio sigue al costo en proporción (Pr). La proporción se mide contra el
-- costo con que se fijó el precio, no contra el de la factura anterior: si no,
-- tres alzas de 3% nunca pasan el umbral de 5% y el margen se come solo.
ALTER TABLE products ADD COLUMN IF NOT EXISTS costo_ref numeric(12,4);
COMMENT ON COLUMN products.costo_ref IS
  'Costo unitario con que se fijó el precio de venta actual. NULL = no se '
  'sabe: la próxima factura lo fija sin mover el precio.';
-- Sólo un costo de factura sirve de ancla. Los manuales no son confiables:
-- en el respaldo del 24/10 hay 46 guardados ×100 por el formulario viejo, y los
-- que tienen factura quedan en una mediana de 34% bajo el costo real, así que
-- la primera factura habría subido esos precios un tercio de una vez.
UPDATE products SET costo_ref = cost_price
 WHERE costo_ref IS NULL AND cost_price > 0 AND cost_source = 'factura';

-- 3. Origen 'caja' -----------------------------------------------------------
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_origen_valido;
ALTER TABLE products ADD  CONSTRAINT products_origen_valido
  CHECK (origen IN ('manual', 'dte', 'caja'));

-- Lo que la factura creó activo y con precio calculado antes de esta versión,
-- y nadie vendió, pasa a esperar a la caja como todo lo demás. En producción
-- no hay ninguno (nunca recibió facturas); en la base de desarrollo, sí.
UPDATE products p
   SET is_active = false, pendiente = true, selling_price = 0, safety_stock = 0
 WHERE p.origen = 'dte' AND p.is_active
   AND NOT EXISTS (SELECT 1 FROM sale_items si WHERE si.product_id = p.id);

-- 4. Lo que se escaneó -------------------------------------------------------
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS scanned_code varchar(14);
CREATE INDEX IF NOT EXISTS idx_sale_items_scanned_code
  ON sale_items (scanned_code) WHERE scanned_code IS NOT NULL;
COMMENT ON COLUMN sale_items.scanned_code IS
  'El código que se escaneó. En una Venta Rápida es lo único que dice qué se '
  'vendió, y de ahí aprende la caja.';

-- 5. Qué pasó con cada código ------------------------------------------------
-- El conteo de las 3 ventas NO vive acá: se calcula desde sale_items cada vez,
-- así un reintento o dos cajas a la vez no suman doble.
CREATE TABLE IF NOT EXISTS codigos_aprendidos (
  code        varchar(14) PRIMARY KEY,
  product_id  uuid REFERENCES products(id) ON DELETE SET NULL,
  -- 'activado': un pendiente de factura que la caja dio por bueno.
  -- 'creado':   un código desconocido que la caja convirtió en producto.
  -- 'soltado':  dos cajeras dijeron «No es esto»: el código ya no es de ese
  --             pendiente y aprende como desconocido.
  evento      varchar(10) NOT NULL CHECK (evento IN ('activado', 'creado', 'soltado')),
  soltado_de  uuid REFERENCES products(id) ON DELETE SET NULL,
  precio      numeric(10,2),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 6. «No es esto» ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rechazos_codigo (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        varchar(14) NOT NULL,
  product_id  uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES employees(id) ON DELETE SET NULL,
  sale_id     uuid REFERENCES sales(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rechazos_codigo ON rechazos_codigo (code, product_id);

-- 7. Tipo de proveedor (B1) --------------------------------------------------
-- NULL = sin clasificar, y se trata como góndola: lo que nace es pendiente y
-- no aparece en la caja, así que equivocarse no ensucia nada.
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tipo_compra varchar(10);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS gasto_tipo varchar(10);
ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_tipo_compra_valido;
ALTER TABLE suppliers ADD  CONSTRAINT suppliers_tipo_compra_valido
  CHECK (tipo_compra IN ('gondola', 'granel', 'insumo', 'gasto'));
ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_gasto_tipo_valido;
ALTER TABLE suppliers ADD  CONSTRAINT suppliers_gasto_tipo_valido
  CHECK (gasto_tipo IS NULL OR (tipo_compra = 'gasto' AND gasto_tipo IN ('mes', 'inversion', 'personal')));
COMMENT ON COLUMN suppliers.gasto_tipo IS
  'Sólo para gasto: del mes (luz, gas), inversión (obras, equipos: restarlas '
  'del mes mostraría pérdidas que no son) o personal (almuerzo).';

-- 8. Etiquetas por cambiar (Pr) ----------------------------------------------
CREATE TABLE IF NOT EXISTS cambios_precio (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  precio_anterior numeric(10,2) NOT NULL,
  precio_nuevo    numeric(10,2) NOT NULL,
  costo_anterior  numeric(12,4),
  costo_nuevo     numeric(12,4) NOT NULL,
  dte_document_id uuid REFERENCES dte_documents(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- NULL mientras la etiqueta de la góndola siga con el precio viejo.
  etiquetado_at   timestamptz,
  etiquetado_por  uuid REFERENCES employees(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_cambios_precio_por_etiquetar
  ON cambios_precio (created_at) WHERE etiquetado_at IS NULL;

-- 9. Lo que llegó de verdad (Rec2) -------------------------------------------
ALTER TABLE dte_document_lines ADD COLUMN IF NOT EXISTS quantity_received numeric(12,3);
COMMENT ON COLUMN dte_document_lines.quantity_received IS
  'Lo que la cajera confirmó que llegó. NULL = llegó todo. Si es menos que '
  'quantity, la diferencia se le reclama al proveedor.';

-- 10. Los dos indicadores (M) ------------------------------------------------
-- Líneas de venta identificadas: las que no son Venta Rápida, últimos 30 días.
-- Monto comprado que cae en un producto: líneas de factura (33, 34) vinculadas
-- por código aprendido o por EAN, o ya recibidas, últimos 180 días. Lo vinculado
-- sólo por parecido de nombre no cuenta: la recepción tampoco lo usa (Rec1).
-- Las guías (52) quedan fuera: la factura que las consolida ya trae ese monto y
-- se contaría dos veces.
CREATE OR REPLACE VIEW v_indicadores AS
WITH ventas AS (
  SELECT COUNT(*)                                          AS lineas,
         COUNT(*) FILTER (WHERE p.name <> 'VENTA RÁPIDA')   AS lineas_identificadas,
         COALESCE(SUM(si.subtotal), 0)                     AS monto,
         COALESCE(SUM(si.subtotal) FILTER (WHERE p.name <> 'VENTA RÁPIDA'), 0) AS monto_identificado
    FROM sale_items si
    JOIN sales s    ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
   WHERE s.sale_date >= now() - interval '30 days'
), compras AS (
  SELECT COALESCE(SUM(l.line_amount), 0) AS monto,
         COALESCE(SUM(l.line_amount) FILTER (
             WHERE l.status = 'creado'
                OR (l.status = 'vinculado' AND l.match_method IN ('codigo', 'ean'))), 0) AS monto_en_producto
    FROM dte_document_lines l
    JOIN dte_documents d ON d.id = l.dte_document_id
   WHERE d.doc_type IN (33, 34) AND d.kind = 'mercaderia' AND d.status <> 'anulado'
     AND d.issue_date >= now() - interval '180 days'
)
SELECT v.lineas, v.lineas_identificadas,
       ROUND(100.0 * v.lineas_identificadas / NULLIF(v.lineas, 0), 1)        AS pct_lineas_identificadas,
       ROUND(100.0 * v.monto_identificado / NULLIF(v.monto, 0), 1)           AS pct_monto_vendido_identificado,
       c.monto AS monto_comprado, c.monto_en_producto,
       ROUND(100.0 * c.monto_en_producto / NULLIF(c.monto, 0), 1)            AS pct_monto_comprado_en_producto
  FROM ventas v, compras c;

COMMIT;
