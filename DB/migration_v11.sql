-- ============================================================================
-- migration_v11.sql · No todo lo que viene en una factura es un producto
--
-- Una factura trae mercadería, pero también el flete, el redondeo del efectivo
-- y a veces una línea que sí es mercadería con un nombre que no identifica
-- nada ("OFERTA VENDEDOR"). Las tres entraban al catálogo igual que una
-- Coca-Cola: 216 líneas de flete por $1.367.988 y 37 ajustes de $1 a $3 se
-- volvían productos con stock. Como el flete no trae EAN, cada recepción
-- creaba uno nuevo: en el catálogo quedaron 4 "Flete de Mercaderias".
--
-- `line_class` guarda qué es cada línea. Se llena en la ingesta y decide si la
-- línea puede crear un producto y sumar stock. Se guarda en vez de calcularse
-- al vuelo por dos razones: se puede consultar cuánto flete se pagó por
-- proveedor sin recorrer el catálogo, y si un patrón queda mal se ve en una
-- consulta y se arregla con scripts/reclasificar-lineas.mjs.
--
-- El default es 'producto': una línea que nadie clasificó se comporta como
-- antes de esta migración. Equivocarse hacia 'producto' ensucia el catálogo,
-- que es visible; equivocarse hacia 'cargo' hace desaparecer stock en silencio.
--
-- Los patrones viven en backend/src/utils/dteLinea.util.js, no acá: acá se
-- duplicarían y las dos copias se irían separando. El backfill lo hace el
-- script, que usa el mismo clasificador que la ingesta.
-- ============================================================================
BEGIN;

ALTER TABLE dte_document_lines
  ADD COLUMN IF NOT EXISTS line_class VARCHAR(16) NOT NULL DEFAULT 'producto';

ALTER TABLE dte_document_lines DROP CONSTRAINT IF EXISTS dte_lines_clase_valida;
ALTER TABLE dte_document_lines ADD  CONSTRAINT dte_lines_clase_valida
  -- 'gasto' (25/10): líneas de gasto dentro de un proveedor que también trae
  -- mercadería (deploy/gastos-por-linea.json). Va acá y no en una migración
  -- nueva porque v11 corre en cada instalación y recrearía la restricción sin ella.
  CHECK (line_class IN ('producto', 'cargo', 'ajuste', 'sin_nombre', 'gasto'));

COMMENT ON COLUMN dte_document_lines.line_class IS
  'Qué es la línea: producto | cargo (flete) | ajuste (redondeo) | sin_nombre. '
  'Sólo producto entra a stock. Patrones en backend/src/utils/dteLinea.util.js.';

-- Las consultas que importan filtran por esto: la bandeja para no ofrecer
-- recibir un flete, y el reporte de cargos para sumarlos por proveedor.
CREATE INDEX IF NOT EXISTS idx_dte_line_clase
  ON dte_document_lines (line_class) WHERE line_class <> 'producto';

COMMIT;
