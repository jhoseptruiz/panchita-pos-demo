-- Migración V5 (Febrero 2026)
-- Consolida mejoras de: Control de Pagos a Proveedores, Estados Simplificados (OC), Recetas, Setup base y Logística.

BEGIN;

-- =========================================================================
-- PARTE 1: Control de Pagos y Simplificación de Purchase Orders
-- =========================================================================

-- 1. Agregar nuevos campos para control de pagos
ALTER TABLE purchase_orders 
ADD COLUMN IF NOT EXISTS total_paid DECIMAL(10,2) DEFAULT 0,
ADD COLUMN IF NOT EXISTS payment_date TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50),
ADD COLUMN IF NOT EXISTS payment_notes TEXT,
ADD COLUMN IF NOT EXISTS is_valued BOOLEAN DEFAULT FALSE;

-- 2. Eliminar el constraint antiguo de estados
ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_status_check;

-- 3. Migrar datos existentes hacia los nuevos estados unificados
UPDATE purchase_orders SET status = 'recibido' 
WHERE status IN ('recibido_parcial', 'recibido_fisico');

UPDATE purchase_orders SET status = 'valorizado', is_valued = TRUE
WHERE status = 'recibido_completo';

UPDATE purchase_orders SET status = 'ordenado'
WHERE status = 'pendiente';

-- 4. Agregar el nuevo constraint con la lista corta de valores de estado
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_status_check 
CHECK (status IN (
    'ordenado',
    'recibido',
    'valorizado',
    'pagado_parcial',
    'pagado',
    'cancelado'
));

-- 5. Inicializar el total_paid para registros heredados
UPDATE purchase_orders SET total_paid = 0 WHERE total_paid IS NULL;

-- 6. Crear índices para rendimiento
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_payment_date ON purchase_orders(payment_date);


-- =========================================================================
-- PARTE 2: Recetas, Configuraciones Básicas y Reglas de Logística (Smart Replenishment)
-- =========================================================================

-- 7. Tabla de Configuración (Settings)
CREATE TABLE IF NOT EXISTS settings (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT,
    description VARCHAR(255)
);

-- Valores predeterminados seguros (idempotentes)
INSERT INTO settings (key, value, description) VALUES 
('tax_rate', '19', 'Porcentaje de IVA'),
('printer_name', 'Impresora_Caja', 'Nombre de la impresora térmica'),
('shop_name', 'POS Panchita', 'Nombre del negocio'),
('shop_address', 'Dirección del Local', 'Dirección comercial')
ON CONFLICT (key) DO NOTHING;

-- 8. Tabla de Categorías
CREATE TABLE IF NOT EXISTS categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) UNIQUE NOT NULL
);

-- 9. Tablas de Motor de Recetas
CREATE TABLE IF NOT EXISTS recipes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    description text,
    yield decimal(10,2) DEFAULT 1,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now(),
    CONSTRAINT uq_recipe_product UNIQUE (product_id)
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    ingredient_product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity decimal(10,3) NOT NULL
);

-- 10. Parámetros logísticos dinámicos en Proveedores y Productos (Idempotente vía bloque DO)
DO $$
BEGIN
    -- Proveedores
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='suppliers' AND column_name='lead_time') THEN
        ALTER TABLE suppliers ADD COLUMN lead_time numeric(5,1) DEFAULT 2;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='suppliers' AND column_name='order_cycle') THEN
        ALTER TABLE suppliers ADD COLUMN order_cycle numeric(5,1) DEFAULT 7;
    END IF;

    -- Productos
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='products' AND column_name='safety_stock') THEN
        ALTER TABLE products ADD COLUMN safety_stock numeric(10,2) DEFAULT 5;
    END IF;
END $$;

COMMIT;
