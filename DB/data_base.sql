-- =================================================================================
-- ARCHIVO: schema_unificado.sql
-- DESCRIPCIÓN: Define la estructura completa y actualizada de la base de datos,
--              incluyendo todas las migraciones y correcciones.
-- =================================================================================

-- =================================================================================
-- SECCIÓN DE LIMPIEZA TOTAL
-- =================================================================================

DROP TABLE IF EXISTS product_option_items;
DROP TABLE IF EXISTS product_option_groups;
DROP TABLE IF EXISTS cash_sessions;
DROP TABLE IF EXISTS action_logs;
DROP TABLE IF EXISTS purchase_order_items;
DROP TABLE IF EXISTS sale_items;
DROP TABLE IF EXISTS customer_order_items;
DROP TABLE IF EXISTS purchase_orders;
DROP TABLE IF EXISTS sales;
DROP TABLE IF EXISTS customer_orders;
DROP TABLE IF EXISTS order_products;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS suppliers;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS employees;
DROP FUNCTION IF EXISTS trigger_set_timestamp();

-- =================================================================================
-- Habilitar extensiones
-- =================================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =================================================================================
-- 1. TABLAS PRINCIPALES DEL NEGOCIO
-- =================================================================================

CREATE TABLE suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    contact_person VARCHAR(255),
    phone VARCHAR(50),
    email VARCHAR(255) UNIQUE,
    address TEXT,
    rut VARCHAR(20) UNIQUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150),
    email VARCHAR(255) UNIQUE,
    phone VARCHAR(50),
    rut VARCHAR(20) UNIQUE,
    address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150),
    rut VARCHAR(20) UNIQUE NOT NULL,
    barcode VARCHAR(255) UNIQUE,
    role VARCHAR(50) NOT NULL CHECK (role IN ('admin', 'cajero')),
    password_hash VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- =================================================================================
-- 2. TABLAS DE PRODUCTOS E INVENTARIO
-- =================================================================================

CREATE TABLE products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    code VARCHAR(100) UNIQUE,
    category VARCHAR(100) NOT NULL,
    cost_price DECIMAL(10, 2) NOT NULL,
    selling_price DECIMAL(10, 2) NOT NULL,
    stock DECIMAL(10, 3) NOT NULL DEFAULT 0 CHECK (stock >= 0),
    sold_by_weight BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
    fecha_vencimiento DATE DEFAULT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Estructura final y explícita de 'order_products'
CREATE TABLE order_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    category VARCHAR(100) NOT NULL,
    description TEXT,
    price_normal DECIMAL(10, 2),
    price_cocktail DECIMAL(10, 2),
    price_round DECIMAL(10, 2),
    price_square DECIMAL(10, 2),
    price_cream_round DECIMAL(10, 2),
    price_cream_square DECIMAL(10, 2),
    price_fondant_round DECIMAL(10, 2),
    price_fondant_square DECIMAL(10, 2),
    sold_by_weight BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    display_order INT DEFAULT 0
);


-- =================================================================================
-- 3. TABLAS DE TRANSACCIONES Y PEDIDOS
-- =================================================================================

CREATE TABLE sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    total_amount DECIMAL(10, 2) NOT NULL CHECK (total_amount >= 0),
    net_amount DECIMAL(10, 2) NOT NULL CHECK (net_amount >= 0),
    vat_amount DECIMAL(10, 2) GENERATED ALWAYS AS (total_amount - net_amount) STORED,
    sale_date TIMESTAMPTZ DEFAULT NOW(),
    customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    -- Regla de validación actualizada para incluir 'transferencia'
    payment_method VARCHAR(50) CHECK (payment_method IN ('efectivo', 'tarjeta', 'negocio', 'produccion', 'casa', 'transferencia'))
);

CREATE TABLE sale_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity DECIMAL(10, 3) NOT NULL CHECK (quantity > 0),
    price_at_sale DECIMAL(10, 2) NOT NULL,
    subtotal DECIMAL(10, 2) GENERATED ALWAYS AS (quantity * price_at_sale) STORED
);

CREATE TABLE purchase_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Se permite que 'supplier_id' sea NULO y se establece en NULO al eliminar el proveedor
    supplier_id UUID REFERENCES suppliers(id) ON DELETE SET NULL,
    order_date TIMESTAMPTZ DEFAULT NOW(),
    expected_delivery_date DATE,
    -- Nuevo estado 'pagado_parcial' añadido
    status VARCHAR(50) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'ordenado', 'recibido_parcial', 'recibido_completo', 'cancelado', 'pagado_parcial')),
    total_cost DECIMAL(12, 2),
    notes TEXT,
    created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
    -- Columna para registrar el monto pagado
    amount_paid DECIMAL(12, 2) NOT NULL DEFAULT 0
);

CREATE TABLE purchase_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    -- Tipos de datos cambiados a DECIMAL para permitir cantidades fraccionadas
    quantity_ordered DECIMAL(10, 3) NOT NULL CHECK (quantity_ordered > 0),
    quantity_received DECIMAL(10, 3) DEFAULT 0,
    cost_price_at_purchase DECIMAL(10, 2) NOT NULL
);

CREATE TABLE customer_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_name VARCHAR(255) NOT NULL,
    customer_phone VARCHAR(50),
    order_date TIMESTAMPTZ DEFAULT NOW(),
    delivery_date TIMESTAMPTZ NOT NULL,
    total_amount DECIMAL(10, 2) NOT NULL,
    down_payment DECIMAL(10, 2) DEFAULT 0,
    status VARCHAR(50) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'en_preparacion', 'listo_para_entrega', 'completado', 'cancelado')),
    notes TEXT, -- Usado para "Sabores"
    motive TEXT, -- Usado para el motivo del pedido
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    -- Nuevas columnas para métodos de pago
    down_payment_method VARCHAR(50),
    final_payment_method VARCHAR(50)
);

CREATE TABLE customer_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price DECIMAL(10, 2) NOT NULL,
    subtotal DECIMAL(10, 2) GENERATED ALWAYS AS (quantity * unit_price) STORED
);

-- =================================================================================
-- 4. TABLAS DE GESTIÓN Y AUDITORÍA
-- =================================================================================

CREATE TABLE action_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    employee_name VARCHAR(255),
    action_type VARCHAR(100) NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- --- TABLA DE SESIONES DE CAJA ACTUALIZADA ---
CREATE TABLE cash_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    start_amount DECIMAL(10, 2) NOT NULL,
    current_balance DECIMAL(10, 2) NOT NULL,
    start_time TIMESTAMPTZ DEFAULT NOW(),
    end_time TIMESTAMPTZ,
    employee_id UUID NOT NULL REFERENCES employees(id),
    is_active BOOLEAN NOT NULL DEFAULT true,
    closing_cash_count DECIMAL(10, 2),
    difference DECIMAL(10, 2),
    -- Columna para almacenar el resumen de cierre en formato JSONB
    closing_summary JSONB
);

-- =================================================================================
-- 5. ÍNDICES Y TRIGGERS
-- =================================================================================

CREATE OR REPLACE FUNCTION trigger_set_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_products_timestamp
BEFORE UPDATE ON products
FOR EACH ROW
EXECUTE FUNCTION trigger_set_timestamp();

CREATE INDEX idx_products_name ON products(name);
CREATE INDEX idx_sales_sale_date ON sales(sale_date);
CREATE INDEX idx_employees_rut ON employees(rut);
CREATE INDEX idx_employees_barcode ON employees(barcode);
CREATE INDEX idx_active_cash_session ON cash_sessions(is_active) WHERE is_active = true;

-- =================================================================================
-- 6. INSERCIÓN DE DATOS INICIALES (DE 'cambio_pedidos_personas.sql')
-- =================================================================================

INSERT INTO order_products (name, category, price_round, price_square, display_order) VALUES
('15 Personas', 'Torta Normal', 18000, 20000, 10),
('18 Personas', 'Torta Normal', 20000, 22000, 20),
('22 Personas', 'Torta Normal', 22000, 24000, 30),
('25 Personas', 'Torta Normal', 25000, 27000, 40),
('30 Personas', 'Torta Normal', 30000, 33000, 50),
('40 Personas', 'Torta Normal', 40000, 44000, 60),
('50 Personas', 'Torta Normal', 50000, 55000, 70),
('60 Personas', 'Torta Normal', 60000, 66000, 80);

INSERT INTO order_products (name, category, price_cream_round, price_cream_square, price_fondant_round, price_fondant_square, display_order) VALUES
('70 Personas', 'Torta Novios', 72000, 82000, 142000, 152000, 10),
('80 Personas', 'Torta Novios', 82000, 92000, 162000, 172000, 20),
('100 Personas', 'Torta Novios', 102000, 112000, 182000, 192000, 30),
('120 Personas', 'Torta Novios', 122000, 132000, 242000, 252000, 40),
('150 Personas', 'Torta Novios', 152000, 162000, 322000, 332000, 50),
('180 Personas', 'Torta Novios', 182000, 192000, 322000, 332000, 60),
('200 Personas', 'Torta Novios', 202000, 212000, 362000, 372000, 70);

INSERT INTO order_products (name, category, price_normal, display_order) VALUES
('Selva negra', 'Sabores Especiales', 3000, 10),
('Cualquier sabor más chocolate', 'Sabores Especiales', 3000, 20),
('Crema moka más nuez', 'Sabores Especiales', 3000, 30),
('Crema piña más piña', 'Sabores Especiales', 3000, 40),
('Crema Piña más Chocolate', 'Sabores Especiales', 3000, 50),
('Crema Moka más Chocolate', 'Sabores Especiales', 3000, 60),
('Crema pastelera manjar más chocolate o nuez', 'Sabores Especiales', 2500, 70),
('Crema chocolate más chocolate', 'Sabores Especiales', 4000, 80),
('Torta Amor (hoja manjar frambuesa y pastelera)', 'Sabores Especiales', 100, 90),
('Torta de yogurt variedad de sabores', 'Sabores Especiales', 3000, 100),
('Torta Reina Victoria más chocolate manjar nuez', 'Sabores Especiales', 4000, 110),
('Torta de Truffa B/ chocolate crema chocolate más chocolate cubierta con ganach', 'Sabores Especiales', 6000, 120),
('Torta con semilla de Amapola Con manjar o mermela y semillas', 'Sabores Especiales', 6000, 130);

INSERT INTO order_products (name, category, price_normal, price_cocktail, display_order) VALUES
('Calzones Rotos', 'Dulces', 250, 200, 10),
('Berlín', 'Dulces', 700, 300, 20),
('Pajaritos', 'Dulces', 700, 300, 30),
('Sopaipillas', 'Salados', 250, 200, 10),
('Churrasco', 'Churrascos Pizzas', 500, null, 10),
('Pizza', 'Churrascos Pizzas', 2000, 700, 20),
('Napolitana', 'Churrascos Pizzas', null, 500, 30),
('Pollo Marrón', 'Empanadas', 500, null, 10),
('Queso', 'Empanadas', 500, null, 20),
('Pino', 'Empanadas', 500, null, 30),
('Mechada Queso', 'Empanadas', 500, null, 40),
('Queso Camarón', 'Empanadas', 500, null, 50);

INSERT INTO order_products (name, category, description, price_normal, sold_by_weight, display_order) VALUES
('Masa empanadas fritas', 'Masas', '(1 kilo 22 unidades)', 2500, true, 10),
('Masa empanadas fritas - cóctel', 'Masas', '(1 kilo 50 unidades)', 2500, true, 20),
('Masa empanadas horno', 'Masas', '(1 kilo 10-12 unidades)', 2800, true, 30),
('Masa empanadas horno - cóctel', 'Masas', '(1 kilo 45-50 unidades)', 2800, true, 40);

INSERT INTO order_products (name, category, description, price_normal, price_cocktail, display_order) VALUES
('Masa de sopaipillas', 'Masas', 'x unidad', 200, 100, 50);

INSERT INTO order_products (name, category, price_normal, display_order) VALUES
('Kuchen de Yogur', 'Pastelería', 12000, 10),
('Kuchen de Frutas', 'Pastelería', 12000, 20),
('Tartaletas y Pie de Limón', 'Pastelería', 12000, 30),
('Pasteles de Selva Negra', 'Pastelería', 2500, 40),
('Pasteles de Bizcochos (variedades)', 'Pastelería', 2200, 50),
('Pasteles de Hojas', 'Pastelería', 3000, 60);

-- Insertar las Cremas (con precio 0, ya que no tienen costo adicional)
INSERT INTO order_products (name, category, price_normal, display_order, is_active) VALUES
('Crema Naranja', 'Sabor Torta (Crema)', 0, 10, true),
('Crema Manjar', 'Sabor Torta (Crema)', 0, 20, true),
('Crema Moka', 'Sabor Torta (Crema)', 0, 30, true),
('Crema Damasco', 'Sabor Torta (Crema)', 0, 40, true),
('Crema Mora', 'Sabor Torta (Crema)', 0, 50, true),
('Crema Frutilla', 'Sabor Torta (Crema)', 0, 60, true),
('Crema Frambuesa', 'Sabor Torta (Crema)', 0, 70, true),
('Crema Chocolate', 'Sabor Torta (Crema)', 0, 80, true),
('Crema Durazno', 'Sabor Torta (Crema)', 0, 90, true);

-- Insertar los Rellenos (con precio 0)
INSERT INTO order_products (name, category, price_normal, display_order, is_active) VALUES
('Manjar', 'Sabor Torta (Relleno)', 0, 10, true),
('Mermelada', 'Sabor Torta (Relleno)', 0, 20, true);

-- =================================================================================
-- 7. SCRIPTS DE CORRECCIÓN Y ACTUALIZACIÓN DE DATOS EXISTENTES
-- (Estos scripts se ejecutarían después de la creación de la estructura)
-- =================================================================================

-- CORRECCIÓN DE CÓDIGOS DE BARRA VACÍOS ('fix_empty_codes.sql')
UPDATE products
SET
    code = NULL
WHERE
    code = '';

-- CORRECCIÓN DE PRODUCTOS CON COSTO CERO ('fix_costs.sql')
UPDATE products
SET
    cost_price = selling_price / (
        (CASE
            WHEN category = 'Frutas y Verduras' THEN 1.50 -- Margen del 50%
            ELSE 1.40 -- Margen del 40% para el resto
        END)
        * 1.19 -- IVA del 19%
    )
WHERE
    (cost_price IS NULL OR cost_price = 0) AND selling_price > 0;

-- SCRIPT PARA RELLENAR LOS RESÚMENES DE CIERRES DE CAJA ANTIGUOS ('hitorial_reportes.sql')
-- NOTA: Este bloque DO se ejecuta una sola vez para poblar datos históricos.
DO $$
DECLARE
    session_record RECORD;
    summary_json JSONB;
BEGIN
    -- Iteramos sobre cada sesión cerrada que no tenga ya un resumen
    FOR session_record IN
        SELECT * FROM cash_sessions
        WHERE is_active = false AND closing_summary IS NULL
        ORDER BY end_time
    LOOP
        RAISE NOTICE 'Procesando sesión ID: % (Finalizada el %)', session_record.id, session_record.end_time;

        -- Calculamos el resumen para el período de la sesión
        WITH sales_in_period AS (
            SELECT * FROM sales
            WHERE sale_date >= session_record.start_time AND sale_date <= session_record.end_time
        )
        SELECT jsonb_build_object(
            'totalSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period),
            'totalCardSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'tarjeta'),
            'totalTransferSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'transferencia'),
            'totalCashSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'efectivo' AND id NOT IN (SELECT si.sale_id FROM sale_items si JOIN products p ON si.product_id = p.id WHERE p.name = 'ABONO PEDIDO')),
            'totalProveedorASales', (SELECT COALESCE(SUM(si.subtotal), 0) FROM sale_items si JOIN products p ON si.product_id = p.id WHERE si.sale_id IN (SELECT id FROM sales_in_period) AND p.category = 'Proveedor A'),
            'totalProveedorBSales', (SELECT COALESCE(SUM(si.subtotal), 0) FROM sale_items si JOIN products p ON si.product_id = p.id WHERE si.sale_id IN (SELECT id FROM sales_in_period) AND p.category = 'Proveedor B'),
            'totalCigarroSales', (SELECT COALESCE(SUM(si.subtotal), 0) FROM sale_items si JOIN products p ON si.product_id = p.id WHERE si.sale_id IN (SELECT id FROM sales_in_period) AND p.category = 'Cigarros')
        ) INTO summary_json;

        -- Actualizamos la fila de la sesión con el resumen calculado
        UPDATE cash_sessions
        SET closing_summary = summary_json
        WHERE id = session_record.id;

        RAISE NOTICE ' -> Resumen guardado para la sesión ID: %', session_record.id;

    END LOOP;
END $$;