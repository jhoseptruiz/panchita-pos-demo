-- DB/migration_v6.sql
-- MIGRACIÓN V6 UNIFICADA - POS PANCHITA
-- Consolidadas todas las fases V6 en un solo archivo transaccional

BEGIN;

-- 1. ESTRUCTURA Y COLUMNAS DE PRODUCTOS Y CATEGORÍAS
ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type VARCHAR(50) DEFAULT 'reventa';
ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS migrated_from_op_id UUID;

ALTER TABLE categories ADD COLUMN IF NOT EXISTS behavior VARCHAR(50) DEFAULT 'standalone';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;

-- 2. TABLA Y ESTRUCTURA DE MOVIMIENTOS DE STOCK
CREATE TABLE IF NOT EXISTS stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    quantity_change DECIMAL(10, 3) NOT NULL,
    reason VARCHAR(50) NOT NULL,
    reference_id UUID,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    notes TEXT,
    old_stock DECIMAL(10, 3),
    new_stock DECIMAL(10, 3),
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_reason ON stock_movements(reason);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at);

-- 3. REGISTRO DE CATEGORÍAS BASE Y STANDALONE
INSERT INTO categories (name, behavior, is_active) VALUES
    ('Torta Normal', 'base', true),
    ('Torta Novios', 'base', true),
    ('Sabores Especiales', 'ingredient', true),
    ('Sabor Torta (Crema)', 'ingredient', true),
    ('Sabor Torta (Relleno)', 'ingredient', true),
    ('Dulces', 'base', true),
    ('Salados', 'base', true),
    ('Churrascos Pizzas', 'base', true),
    ('Empanadas', 'base', true),
    ('Masas', 'ingredient', true),
    ('Pastelería', 'standalone', true),
    ('Medicamentos', 'standalone', true),
    ('Helados', 'standalone', true)
ON CONFLICT (name) DO UPDATE SET behavior = EXCLUDED.behavior, is_active = true;

-- 4. VINCULACIÓN Y BACKFILL DE CATEGORY_ID EN PRODUCTOS
INSERT INTO categories (name, behavior, is_active)
SELECT DISTINCT p.category, 'standalone', true
FROM products p
WHERE p.category IS NOT NULL
  AND p.category != ''
  AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.name = p.category)
ON CONFLICT (name) DO NOTHING;

UPDATE products p
SET category_id = c.id
FROM categories c
WHERE p.category = c.name
  AND (p.category_id IS NULL OR p.category_id != c.id);

UPDATE products SET product_type = 'elaborado'
WHERE id IN (SELECT product_id FROM recipes);

UPDATE products SET product_type = 'raw_material'
WHERE category IN ('Insumos', 'Materias Primas', 'Ingredientes')
  AND product_type = 'reventa';

-- 5. TABLA PRODUCT_VARIANTS Y COMPOSITION_RULES
CREATE TABLE IF NOT EXISTS product_variants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    variant_name VARCHAR(255) NOT NULL,
    price DECIMAL(10, 2) NOT NULL,
    cost_price DECIMAL(10, 2) DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    display_order INT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);

CREATE TABLE IF NOT EXISTS composition_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    base_category_id UUID NOT NULL REFERENCES categories(id),
    allowed_category_id UUID NOT NULL REFERENCES categories(id),
    min_items INT DEFAULT 0,
    max_items INT DEFAULT 1,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT uq_composition_rule UNIQUE (base_category_id, allowed_category_id)
);

-- 6. ETL DE ORDER_PRODUCTS A PRODUCTS Y VARIANTS (Si order_products existe)
DO $$
DECLARE
    op RECORD;
    new_product_id UUID;
    cat_id UUID;
    cat_normal UUID;
    cat_novios UUID;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'order_products') THEN
        SELECT id INTO cat_normal FROM categories WHERE name = 'Torta Normal';
        SELECT id INTO cat_novios FROM categories WHERE name = 'Torta Novios';

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Normal' AND price_round IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Redondo', 'Torta Normal', cat_normal, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Normal' AND price_round IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_round, op.display_order);
            END LOOP;
        END IF;

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Normal' AND price_square IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Cuadrado', 'Torta Normal', cat_normal, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Normal' AND price_square IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_square, op.display_order);
            END LOOP;
        END IF;

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Novios' AND price_cream_round IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Redondo (Crema)', 'Torta Novios', cat_novios, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Novios' AND price_cream_round IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_cream_round, op.display_order);
            END LOOP;
        END IF;

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Novios' AND price_cream_square IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Cuadrado (Crema)', 'Torta Novios', cat_novios, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Novios' AND price_cream_square IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_cream_square, op.display_order);
            END LOOP;
        END IF;

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Novios' AND price_fondant_round IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Redondo (Fondant)', 'Torta Novios', cat_novios, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Novios' AND price_fondant_round IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_fondant_round, op.display_order);
            END LOOP;
        END IF;

        IF EXISTS (SELECT 1 FROM order_products WHERE category = 'Torta Novios' AND price_fondant_square IS NOT NULL) THEN
            INSERT INTO products (name, category, category_id, product_type, cost_price, selling_price, stock, sold_by_weight, is_active)
            VALUES ('Bizcocho Cuadrado (Fondant)', 'Torta Novios', cat_novios, 'elaborado', 0, 0, 0, false, true) RETURNING id INTO new_product_id;
            
            FOR op IN SELECT * FROM order_products WHERE category = 'Torta Novios' AND price_fondant_square IS NOT NULL ORDER BY display_order LOOP
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, op.name, op.price_fondant_square, op.display_order);
            END LOOP;
        END IF;

        FOR op IN SELECT * FROM order_products WHERE category NOT IN ('Torta Normal', 'Torta Novios') AND is_active = true ORDER BY category, display_order LOOP
            SELECT id INTO cat_id FROM categories WHERE name = op.category;

            INSERT INTO products (
                name, category, category_id, product_type, cost_price, selling_price,
                stock, sold_by_weight, is_active, migrated_from_op_id
            ) VALUES (
                op.name, op.category, cat_id, 'elaborado', 0, COALESCE(op.price_normal, 0),
                0, op.sold_by_weight, op.is_active, op.id
            )
            RETURNING id INTO new_product_id;

            IF op.price_normal IS NOT NULL AND (op.price_cocktail IS NOT NULL) THEN
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, 'Normal', op.price_normal, 1);
                
                INSERT INTO product_variants (product_id, variant_name, price, display_order)
                VALUES (new_product_id, 'Cóctel', op.price_cocktail, 2);
            END IF;
        END LOOP;
    END IF;
END $$;

-- 7. REGLAS DE COMPOSICIÓN
INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 1, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Normal' AND ac.name = 'Sabor Torta (Crema)'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 1, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Normal' AND ac.name = 'Sabor Torta (Relleno)'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 0, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Normal' AND ac.name = 'Sabores Especiales'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 1, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Novios' AND ac.name = 'Sabor Torta (Crema)'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 1, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Novios' AND ac.name = 'Sabor Torta (Relleno)'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

INSERT INTO composition_rules (base_category_id, allowed_category_id, min_items, max_items)
SELECT bc.id, ac.id, 0, 1 FROM categories bc, categories ac WHERE bc.name = 'Torta Novios' AND ac.name = 'Sabores Especiales'
ON CONFLICT ON CONSTRAINT uq_composition_rule DO NOTHING;

-- 8. ESQUEMA DE PEDIDOS CUSTOMER_ORDER_ITEMS
ALTER TABLE customer_order_items
  ADD COLUMN IF NOT EXISTS group_id UUID,
  ADD COLUMN IF NOT EXISTS product_variant_id UUID REFERENCES product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS role VARCHAR(50),
  ADD COLUMN IF NOT EXISTS product_name_snapshot VARCHAR(255),
  ADD COLUMN IF NOT EXISTS variant_name_snapshot VARCHAR(255),
  ADD COLUMN IF NOT EXISTS category_behavior_snapshot VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_customer_order_items_group_id ON customer_order_items(group_id);
CREATE INDEX IF NOT EXISTS idx_customer_order_items_variant_id ON customer_order_items(product_variant_id);

-- 9. RECATEGORIZACIÓN DE PRODUCTOS
UPDATE products
SET category = 'Medicamentos',
    category_id = (SELECT id FROM categories WHERE name = 'Medicamentos')
WHERE category = 'Otros'
  AND (
    name ILIKE '%comprimido%' OR
    name ILIKE '%capsula%' OR
    name ILIKE '%supositorio%' OR
    name ILIKE '%jeringa%' OR
    name ILIKE '%curita%' OR
    name ILIKE '%tapsin%' OR
    name ILIKE '%paracetamol%' OR
    name ILIKE '%ibuprofeno%' OR
    name ILIKE '%diclofenaco%' OR
    name ILIKE '%ketorprofeno%' OR
    name ILIKE '%lansoprazol%' OR
    name ILIKE '%loratadina%' OR
    name ILIKE '%metamizol%' OR
    name ILIKE '%migranol%' OR
    name ILIKE '%naproxeno%' OR
    name ILIKE '%piroxicam%' OR
    name ILIKE '%aspirina%' OR
    name ILIKE '%mefenamico%' OR
    name ILIKE '%antiacido%' OR
    name ILIKE '%cefalmin%' OR
    name ILIKE '%clorfenamina%' OR
    name ILIKE '%colmax%' OR
    name ILIKE '%embarazo%' OR
    name ILIKE '%simicondon%' OR
    name ILIKE '%buton adulto%' OR
    name ILIKE '%carbon comprimido%' OR
    name ILIKE '%acetilsalicilico%'
  );

UPDATE products
SET category = 'Confitería',
    category_id = (SELECT id FROM categories WHERE name = 'Confitería')
WHERE category = 'Otros'
  AND (
    name ILIKE '%cubanitos%' OR
    name ILIKE '%gomitas%' OR
    name ILIKE '%tableton%' OR
    name ILIKE '%sustancia%' OR
    name ILIKE '%mustang%' OR
    name ILIKE '%oblea china%' OR
    name ILIKE '%charlot%'
  );

UPDATE products
SET category = 'Bebidas',
    category_id = (SELECT id FROM categories WHERE name = 'Bebidas')
WHERE category = 'Otros'
  AND (
    name ILIKE '%nectar%' OR
    name ILIKE '%piri cola%'
  );

UPDATE products
SET category = 'Helados',
    category_id = (SELECT id FROM categories WHERE name = 'Helados')
WHERE (category = 'Otros' OR category = 'Abarrotes' OR category = 'Pastelería')
  AND (
    name ILIKE '%cassata%' OR
    name ILIKE '%casata%' OR
    name ILIKE '%casatin%' OR
    name ILIKE '%copa helado%' OR
    name ILIKE '%helado%' OR
    name ILIKE '%tiramisu%'
  );

UPDATE products
SET category = 'Abarrotes',
    category_id = (SELECT id FROM categories WHERE name = 'Abarrotes')
WHERE category = 'Otros'
  AND name != 'VENTA RÁPIDA';

-- 10. LIMPIEZA FINAL Y SINCRONIZACIÓN
DROP TABLE IF EXISTS order_products CASCADE;
DROP TABLE IF EXISTS editable_prices CASCADE;

UPDATE products p
SET category_id = c.id
FROM categories c
WHERE p.category = c.name
  AND (p.category_id IS NULL OR p.category_id != c.id);

-- 11. NORMALIZACIÓN GENERAL DE RUTS EN BASE DE DATOS (BODY-DV CANÓNICO)
UPDATE employees SET rut = '11111111-1' WHERE rut = '1-1';

UPDATE employees
SET rut = UPPER(REGEXP_REPLACE(rut, '[^0-9kK]', '', 'g'))
WHERE rut IS NOT NULL AND rut != '';

UPDATE employees
SET rut = SUBSTRING(rut FROM 1 FOR LENGTH(rut) - 1) || '-' || SUBSTRING(rut FROM LENGTH(rut))
WHERE rut IS NOT NULL AND rut LIKE '%-%' = false AND LENGTH(rut) >= 2;

UPDATE customers
SET rut = UPPER(REGEXP_REPLACE(rut, '[^0-9kK]', '', 'g'))
WHERE rut IS NOT NULL AND rut != '';

UPDATE customers
SET rut = SUBSTRING(rut FROM 1 FOR LENGTH(rut) - 1) || '-' || SUBSTRING(rut FROM LENGTH(rut))
WHERE rut IS NOT NULL AND rut LIKE '%-%' = false AND LENGTH(rut) >= 2;

UPDATE suppliers
SET rut = UPPER(REGEXP_REPLACE(rut, '[^0-9kK]', '', 'g'))
WHERE rut IS NOT NULL AND rut != '';

UPDATE suppliers
SET rut = SUBSTRING(rut FROM 1 FOR LENGTH(rut) - 1) || '-' || SUBSTRING(rut FROM LENGTH(rut))
WHERE rut IS NOT NULL AND rut LIKE '%-%' = false AND LENGTH(rut) >= 2;

COMMIT;
