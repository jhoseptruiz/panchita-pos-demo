-- ============================================================================
-- migration_v13.sql · De dónde salió cada producto del catálogo
--
-- El módulo de DTE crea productos al recibir una factura. Eso está bien —
-- preguntar por cada SKU nuevo no es viable— pero deja el catálogo con dos
-- poblaciones que no se pueden distinguir mirándolo:
--
--   los 737 que cargó la dueña a mano, con nombre del local y código escaneado
--   los que nacieron de una línea de factura, con el nombre del proveedor
--
-- Sin poder separarlas, la herramienta de fusión propone unir un SKU de factura
-- con un producto que creó OTRA factura. Medido: 79 de 248 candidatos, y las 29
-- que se auto-aprobaron por "nombre idéntico" eran las 29 así. El nombre es
-- idéntico justamente porque ese producto salió de esa línea.
--
-- Peor todavía: el clon con nombre idéntico le gana siempre al producto del
-- local que se llama distinto ("COCA COCA X05 VIDRIO 1.000 CC" contra "Coca
-- Cola 1 litro"), así que la coincidencia que de verdad importaba quedaba
-- tapada y nunca se proponía.
--
-- El default es 'manual', que es lo correcto para una base donde el módulo
-- nunca corrió: en producción esta migración no cambia nada.
--
-- El backfill usa la firma exacta que escribe quickReceive al crear un producto
-- (cost_source 'factura' + categoría 'Otros'), no la fecha de creación. La
-- fecha parecía servir y no servía: al reconstruir la base, las migraciones
-- siembran los elaborados de pastelería el mismo día, y 42 Berlines y
-- Bizcochos habrían quedado marcados como nacidos de factura.
-- ============================================================================
BEGIN;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS origen VARCHAR(8) NOT NULL DEFAULT 'manual';

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_origen_valido;
ALTER TABLE products ADD  CONSTRAINT products_origen_valido
  CHECK (origen IN ('manual', 'dte'));

UPDATE products
   SET origen = 'dte'
 WHERE origen = 'manual'
   AND cost_source = 'factura'
   AND category = 'Otros';

COMMENT ON COLUMN products.origen IS
  'manual = lo cargó una persona · dte = lo creó una recepción de factura. '
  'La fusión sólo propone contra los manual: unir una factura con un producto '
  'que creó otra factura no une nada.';

CREATE INDEX IF NOT EXISTS idx_products_origen ON products (origen) WHERE origen = 'dte';

COMMIT;
