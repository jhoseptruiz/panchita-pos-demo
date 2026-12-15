-- ============================================================================
-- migration_v7.sql  ·  Bloque A del plan de costos reales (06/09/2026)
--
-- Objetivo: que el sistema pueda decir "no sé el costo" en vez de inventarlo,
-- y que los parámetros de negocio vivan en la BD y no quemados en el código.
--
-- Ver plan: "Plan de implementación — Costos reales e ingesta de DTE"
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. products · el costo puede ser desconocido, y se registra de dónde vino
-- ---------------------------------------------------------------------------
ALTER TABLE products ALTER COLUMN cost_price DROP NOT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_source varchar(10);

COMMENT ON COLUMN products.cost_source IS
  'Procedencia de cost_price: estimado (despejado del precio con la fórmula) | '
  'factura (vino de un DTE) | manual (lo escribió una persona) | '
  'receta (calculado desde insumos) | na (centinela Venta Rápida). '
  'NULL = costo desconocido.';

-- 1.a · El centinela de Venta Rápida no es un producto real: su costo no aplica.
UPDATE products SET cost_source = 'na'
WHERE name = 'VENTA RÁPIDA';

-- 1.b · Costo despejado del precio con la fórmula (margen 40% x IVA 19%).
--       No vino de ninguna compra. La tolerancia de 1,5 absorbe el Math.ceil
--       que calculateSellingPrice aplica al precio de venta.
UPDATE products SET cost_source = 'estimado'
WHERE cost_source IS NULL
  AND selling_price > 0
  AND cost_price > 0
  AND abs(cost_price - selling_price / (1.40 * 1.19)) <= 1.5;

-- 1.c · Costo cero: es una ausencia, no una medición. Son elaborados
--       (pastelería, masas, empanadas, tortas) que ningún código costea todavía.
--       Quedan en NULL hasta que C4 los calcule desde la receta.
UPDATE products SET cost_price = NULL, cost_source = NULL
WHERE cost_source IS NULL
  AND cost_price = 0;

-- 1.d · Lo que queda con costo lo escribió una persona a sabiendas.
UPDATE products SET cost_source = 'manual'
WHERE cost_source IS NULL
  AND cost_price IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. categories · margen y modo de precio por categoría
--    Reemplaza el 1.40 quemado en price.service.js y la rama muerta
--    'Frutas y Verduras' (esa categoría no existe en el negocio).
-- ---------------------------------------------------------------------------
ALTER TABLE categories ADD COLUMN IF NOT EXISTS margin_pct numeric(5,2);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS price_mode varchar(10) NOT NULL DEFAULT 'auto';

COMMENT ON COLUMN categories.margin_pct IS 'Margen en % sobre el costo neto. NULL = usa default_margin_pct de settings.';
COMMENT ON COLUMN categories.price_mode IS 'auto = precio calculado con el margen | manual = respeta el precio sugerido del proveedor.';

-- Se siembra en 40 porque es lo que el código hacía de hecho para el 100%.
UPDATE categories SET margin_pct = 40 WHERE margin_pct IS NULL;

-- ---------------------------------------------------------------------------
-- 3. product_variants · la columna cost_price existe desde v6 pero la entidad
--    nunca la mapeó, así que el frontend la mandaba y TypeORM la descartaba.
--    Mismo criterio: 0 es ausencia, no medición.
-- ---------------------------------------------------------------------------
ALTER TABLE product_variants ALTER COLUMN cost_price DROP DEFAULT;
UPDATE product_variants SET cost_price = NULL WHERE cost_price = 0;

-- ---------------------------------------------------------------------------
-- 4. settings · parámetros que estaban quemados en el código
-- ---------------------------------------------------------------------------
INSERT INTO settings (key, value, description) VALUES
  ('default_margin_pct',       '40',    'Margen por defecto cuando la categoría no define uno'),
  ('analysis_window_days',     '30',    'Ventana de días para calcular la demanda en reposición'),
  ('anomaly_factor',           '4',     'Múltiplo del promedio sobre el cual una venta se considera anomalía'),
  ('anomaly_cap',              '3',     'Tope al que se recorta una venta anómala'),
  ('safety_stock_cap_days',    '30',    'Tope en días del colchón de stock de seguridad'),
  ('deactivate_on_zero_stock', 'false', 'Desactivar el producto al llegar a stock 0. En false para que siga apareciendo en las recomendaciones de compra'),
  ('default_lead_time',        '2',     'Días de entrega por defecto de un proveedor'),
  ('default_order_cycle',      '7',     'Días entre pedidos por defecto de un proveedor')
ON CONFLICT (key) DO NOTHING;

COMMIT;
