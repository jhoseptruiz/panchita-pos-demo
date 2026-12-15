-- Inicia una transacción para asegurar que el cambio se aplique de forma segura.
BEGIN;

-- Añade una nueva columna a la tabla 'sale_items' para guardar el nombre personalizado.
-- La columna puede ser nula porque solo se usará para ventas rápidas o items especiales.
ALTER TABLE public.sale_items
ADD COLUMN IF NOT EXISTS product_name_cache VARCHAR(255);

-- Opcional: Modificamos la función para obtener items de venta para que use el nombre cacheado si existe.
-- Esto hará que los reportes muestren el nombre personalizado de inmediato.
CREATE OR REPLACE FUNCTION get_sale_items_with_name(sale_uuid UUID)
RETURNS TABLE(
    id UUID,
    sale_id UUID,
    product_id UUID,
    quantity DECIMAL,
    price_at_sale DECIMAL,
    subtotal DECIMAL,
    product_name_cache VARCHAR,
    created_at TIMESTAMPTZ,
    product_name TEXT
) AS $$
BEGIN
    RETURN QUERY
    SELECT 
        si.id,
        si.sale_id,
        si.product_id,
        si.quantity,
        si.price_at_sale,
        si.subtotal,
        si.product_name_cache,
        si.created_at,
        -- Lógica condicional: Usa el nombre cacheado si existe, si no, busca el nombre del producto.
        COALESCE(si.product_name_cache, p.name) AS final_product_name
    FROM public.sale_items si
    LEFT JOIN public.products p ON si.product_id = p.id
    WHERE si.sale_id = sale_uuid;
END;
$$ LANGUAGE plpgsql;


-- Finaliza la transacción, aplicando los cambios.
COMMIT;
