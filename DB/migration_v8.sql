-- ============================================================================
-- migration_v8.sql  ·  Reparar las bajas automáticas por stock 0
--
-- inventory.service.js desactivaba el producto al llegar a stock 0. Combinado
-- con el filtro isActive del motor de reposición, eso sacaba al producto de las
-- recomendaciones de compra justo cuando más falta hacía.
--
-- El comportamiento ya es configurable (deactivate_on_zero_stock, en false),
-- pero quedan los productos apagados por esa razón en el pasado.
--
-- Cómo se distinguen de una baja deliberada: toggleProductStatus registra un
-- PRODUCT_DEACTIVATED en action_logs; la desactivación automática no registraba
-- nada. Un inactivo sin ese evento fue apagado por la regla de stock.
--
-- Es una reparación de UNA vez. instalar.sh corre v7+ siempre, y repetida
-- encendía todo lo que está inactivo por otras razones: los pendientes que
-- nacen de factura (V0) quedaban a la venta sin precio. Si la base ya tiene
-- products.pendiente (v15), v8 ya corrió antes en ella y no se repite.
-- ============================================================================
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'products' AND column_name = 'pendiente') THEN
    RAISE NOTICE 'v8 ya se aplicó en esta base (existe products.pendiente): no se repite';
    RETURN;
  END IF;

  WITH eventos AS (
      SELECT btrim(substring(details FROM '''(.*)''')) AS nombre,
             action_type,
             row_number() OVER (
                 PARTITION BY btrim(substring(details FROM '''(.*)'''))
                 ORDER BY created_at DESC) AS rn
        FROM action_logs
       WHERE action_type IN ('PRODUCT_DEACTIVATED', 'PRODUCT_ACTIVATED')
  ), baja_deliberada AS (
      SELECT nombre FROM eventos WHERE rn = 1 AND action_type = 'PRODUCT_DEACTIVATED'
  )
  UPDATE products p
     SET is_active = true
   WHERE NOT p.is_active
     AND NOT EXISTS (SELECT 1 FROM baja_deliberada b WHERE b.nombre = btrim(p.name));
END $$;

COMMIT;
