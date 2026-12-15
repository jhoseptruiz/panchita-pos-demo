-- =====================================================================
-- SCRIPT DE MIGRACIÓN COMPLETO PARA ACTUALIZAR LA BASE DE DATOS ANTIGUA
-- =====================================================================



-- MIGRACIÓN 1: AJUSTAR TIPOS DE DATOS Y COLUMNAS FALTANTES
-- ---------------------------------------------------------------------


BEGIN;
    ALTER TABLE public.customer_order_items DROP COLUMN IF EXISTS subtotal;
    ALTER TABLE public.customer_order_items ALTER COLUMN quantity TYPE DECIMAL(10, 3);
    ALTER TABLE public.customer_order_items ADD COLUMN subtotal DECIMAL(10, 2) GENERATED ALWAYS AS (quantity * unit_price) STORED;
COMMIT;



ALTER TABLE public.purchase_orders ADD COLUMN IF NOT EXISTS actual_cost DECIMAL(12, 2);



ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS credit_balance DECIMAL(12, 2) NOT NULL DEFAULT 0;



ALTER TABLE public.customer_orders ADD COLUMN IF NOT EXISTS final_sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL;



-- MIGRACIÓN 2: CREAR Y POBLAR LA TABLA DE CATEGORÍAS
-- ---------------------------------------------------------------------


CREATE TABLE IF NOT EXISTS public.product_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) UNIQUE NOT NULL
);

INSERT INTO public.product_categories (name)
SELECT DISTINCT category FROM public.products
WHERE category IS NOT NULL AND category != ''
ON CONFLICT (name) DO NOTHING;



-- MIGRACIÓN 3: CORREGIR DATOS HISTÓRICOS DE CIERRES DE CAJA
-- ---------------------------------------------------------------------

DO $$
DECLARE
    session_record RECORD;
    corrected_summary JSONB;
BEGIN
    FOR session_record IN
        SELECT * FROM cash_sessions
        WHERE is_active = false AND end_time IS NOT NULL
        ORDER BY end_time
    LOOP
        RAISE NOTICE ' -> Procesando sesión histórica ID: %', session_record.id;

        WITH sales_in_period AS (
            SELECT s.id, s.total_amount, s.payment_method
            FROM public.sales s
            WHERE s.sale_date BETWEEN session_record.start_time AND session_record.end_time
        ),
        sale_items_in_period AS (
            SELECT si.subtotal, p.category
            FROM public.sale_items si
            JOIN public.products p ON si.product_id = p.id
            WHERE si.sale_id IN (SELECT id FROM sales_in_period)
        )
        SELECT jsonb_build_object(
            'totalSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period),
            'totalCardSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'tarjeta'),
            'totalTransferSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'transferencia'),
            'totalCashSales', (SELECT COALESCE(SUM(total_amount), 0) FROM sales_in_period WHERE payment_method = 'efectivo'),
            'totalProveedorASales', (SELECT COALESCE(SUM(subtotal), 0) FROM sale_items_in_period WHERE category = 'Proveedor A'),
            'totalProveedorBSales', (SELECT COALESCE(SUM(subtotal), 0) FROM sale_items_in_period WHERE category = 'Proveedor B'),
            'totalCigarroSales', (SELECT COALESCE(SUM(subtotal), 0) FROM sale_items_in_period WHERE category = 'Cigarros')
        ) INTO corrected_summary;

        UPDATE public.cash_sessions
        SET closing_summary = corrected_summary
        WHERE id = session_record.id;

    END LOOP;
END $$;
