-- ============================================================================
-- migration_v9.sql  ·  Bloque B: módulo de ingesta de DTE
--
-- El esquema sale de medir 1.029 facturas electrónicas reales del SII
-- (sep-2025 a sep-2026, 4.991 líneas, 1.257 SKU de proveedor). Cada decisión
-- responde a algo observado en esos datos, no a un diseño en abstracto.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. dte_documents · un documento recibido del SII
--
-- La unicidad (RUT emisor, tipo, folio) es lo que hace idempotente la ingesta:
-- las descargas del portal se solapan entre sí — bajando agosto dos veces se
-- obtuvieron 303 documentos que eran 182 únicos.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dte_documents (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    doc_type            smallint      NOT NULL,   -- 33 factura · 34 exenta · 39 boleta · 52 guía · 56 ND · 61 NC
    folio               bigint        NOT NULL,
    issuer_rut          varchar(12)   NOT NULL,   -- normalizado 'XXXXXXXX-D', sin puntos
    issuer_name         varchar(255),
    supplier_id         uuid REFERENCES suppliers(id) ON DELETE SET NULL,

    issue_date          date          NOT NULL,   -- FchEmis
    ingested_at         timestamptz   DEFAULT now(),

    exempt_amount       numeric(12,2) DEFAULT 0,
    net_amount          numeric(12,2) DEFAULT 0,
    tax_amount          numeric(12,2) DEFAULT 0,  -- IVA: crédito fiscal, NO es costo
    other_tax_amount    numeric(12,2) DEFAULT 0,  -- impuesto adicional: SÍ es costo
    total_amount        numeric(12,2) DEFAULT 0,

    -- 'mercaderia' entra a stock; 'servicio' (Frontel, Abastible) va a gastos.
    -- Se distinguen solos: los servicios traen 0% de código de producto.
    kind                varchar(12)   NOT NULL DEFAULT 'mercaderia',

    status              varchar(20)   NOT NULL DEFAULT 'pendiente',
        -- pendiente | procesado | excepcion | ignorado | anulado

    -- Referencia a otro documento. En las notas de crédito viene explícita
    -- (TpoDocRef + FolioRef + CodRef) y permite revertir sin intervención:
    -- CodRef = 1 anula el documento completo.
    ref_doc_type        smallint,
    ref_folio           bigint,
    ref_code            smallint,

    -- Las guías (52) las consolida una factura mensual. El enlace NO viene en
    -- el XML: se resuelve por proveedor. Sin esto se cuenta el stock dos veces
    -- (2 proveedores, ~27 guías/mes).
    consolidated_by_id  uuid REFERENCES dte_documents(id) ON DELETE SET NULL,

    purchase_order_id   uuid REFERENCES purchase_orders(id) ON DELETE SET NULL,
    source_file         varchar(255),
    raw_xml             text,

    CONSTRAINT dte_documents_unico UNIQUE (issuer_rut, doc_type, folio)
);

CREATE INDEX IF NOT EXISTS idx_dte_doc_fecha     ON dte_documents (issue_date);
CREATE INDEX IF NOT EXISTS idx_dte_doc_estado    ON dte_documents (status);
CREATE INDEX IF NOT EXISTS idx_dte_doc_proveedor ON dte_documents (supplier_id);
CREATE INDEX IF NOT EXISTS idx_dte_doc_ref       ON dte_documents (ref_doc_type, ref_folio);

COMMENT ON TABLE dte_documents IS 'Documentos tributarios electrónicos recibidos del SII. Único por (RUT emisor, tipo, folio) para que reingerir el mismo XML no duplique nada.';

-- ---------------------------------------------------------------------------
-- 2. dte_document_lines · el detalle, que es lo que hace valioso al DTE
--
-- El CSV del Registro de Compras y el RCV por API entregan sólo la cabecera.
-- Este detalle sólo existe en el XML del portal de respaldo o en el correo de
-- intercambio.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dte_document_lines (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dte_document_id     uuid NOT NULL REFERENCES dte_documents(id) ON DELETE CASCADE,
    line_no             smallint NOT NULL,

    supplier_code       varchar(100),             -- CdgItem/VlrCodigo · presente en el 96%
    code_type           varchar(20),              -- CdgItem/TpoCodigo · INT1, EAN13, ALFA20...
    -- EAN normalizado. Varios proveedores mandan GTIN-14 con dígito indicador
    -- de empaque: 07806500401339 es en realidad 7806500401339. Sin quitar ese
    -- dígito el código parece basura y se descarta por error.
    ean13               varchar(13),

    name                varchar(255) NOT NULL,    -- NmbItem · presente en el 100%
    description         text,                     -- DscItem · a veces trae el precio sugerido
    quantity            numeric(12,3) NOT NULL,
    unit                varchar(20),

    unit_price          numeric(12,4) NOT NULL,   -- PrcItem, neto de lista
    discount_amount     numeric(12,2) DEFAULT 0,  -- observados hasta -57%
    line_amount         numeric(12,2),            -- MontoItem

    other_tax_code      smallint,                 -- 271 bebidas 18% · 27 bajo 10% · 14 tabaco
    other_tax_rate      numeric(5,2),
    other_tax_amount    numeric(12,2) DEFAULT 0,  -- 22% de las líneas lo traen

    suggested_price     numeric(12,2),            -- PrcRef · el proveedor dice a cuánto vender

    -- El pack se deduce del precio: si el costo facturado deja un margen
    -- absurdo y dividirlo por un entero chico lo devuelve a banda comercial,
    -- ese entero es el empaque. El 35% de las líneas viene en pack.
    pack_factor         numeric(10,3) NOT NULL DEFAULT 1,
    -- costo real por unidad de venta = (neto - descuento + imp. adicional) / pack
    unit_cost_final     numeric(12,4),

    product_id          uuid REFERENCES products(id) ON DELETE SET NULL,
    match_method        varchar(12),              -- ean | codigo | nombre | manual | creado
    status              varchar(20) NOT NULL DEFAULT 'pendiente',
        -- pendiente | vinculado | creado | excepcion | ignorado

    CONSTRAINT dte_lines_unico UNIQUE (dte_document_id, line_no)
);

CREATE INDEX IF NOT EXISTS idx_dte_line_doc      ON dte_document_lines (dte_document_id);
CREATE INDEX IF NOT EXISTS idx_dte_line_producto ON dte_document_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_dte_line_ean      ON dte_document_lines (ean13) WHERE ean13 IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dte_line_estado   ON dte_document_lines (status);

-- ---------------------------------------------------------------------------
-- 3. supplier_product_codes · el corazón: lo que hace que el sistema aprenda
--
-- Mapea el código interno del proveedor al producto del POS. Se resuelve una
-- vez y queda para siempre: la cobertura medida sube al 84% y se estabiliza.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supplier_product_codes (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_id     uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    supplier_code   varchar(100) NOT NULL,
    product_id      uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,

    -- Cuántas unidades de venta trae la unidad que factura el proveedor.
    -- BAT factura la caja de cigarros; el local vende la cajetilla.
    pack_factor     numeric(10,3) NOT NULL DEFAULT 1,
    ean13           varchar(13),

    source          varchar(12),      -- ean | nombre | manual | creado
    confirmed_by    uuid REFERENCES employees(id) ON DELETE SET NULL,
    confirmed_at    timestamptz,
    created_at      timestamptz DEFAULT now(),

    CONSTRAINT supplier_product_codes_unico UNIQUE (supplier_id, supplier_code)
);

CREATE INDEX IF NOT EXISTS idx_spc_producto ON supplier_product_codes (product_id);
CREATE INDEX IF NOT EXISTS idx_spc_ean      ON supplier_product_codes (ean13) WHERE ean13 IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Columnas nuevas en tablas existentes
-- ---------------------------------------------------------------------------
ALTER TABLE purchase_orders
    ADD COLUMN IF NOT EXISTS source          varchar(10) NOT NULL DEFAULT 'manual',  -- manual | dte
    ADD COLUMN IF NOT EXISTS dte_document_id uuid REFERENCES dte_documents(id) ON DELETE SET NULL;

ALTER TABLE purchase_order_items
    ADD COLUMN IF NOT EXISTS pack_factor     numeric(10,3) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS cost_unit_final numeric(12,4);

-- Habilita la ganancia real: sin el costo congelado al momento de vender,
-- cualquier reporte de margen recalcula con el costo de hoy y miente sobre ayer.
ALTER TABLE sale_items
    ADD COLUMN IF NOT EXISTS cost_at_sale        numeric(12,4),
    ADD COLUMN IF NOT EXISTS cost_source_at_sale varchar(10);

COMMENT ON COLUMN sale_items.cost_at_sale IS 'Costo unitario al momento de vender. NULL = no se conocía. Ver cost_source_at_sale para saber si era real o estimado.';

COMMIT;
