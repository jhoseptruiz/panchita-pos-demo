-- ============================================================================
-- migration_v10.sql · El RUT es la identidad del proveedor
--
-- El POS traía 47 proveedores cargados a mano sin RUT, y la ingesta de DTE creó
-- 62 más con RUT sin reutilizar ninguno: un pedido a "Coca Cola" y su factura de
-- "Coca Cola Embonor S.A." apuntaban a filas distintas y no había forma de
-- aparearlos. Sin esto, unir el pedido con su recepción es imposible.
--
-- Los NULL no chocan entre sí en un índice único de Postgres, así que los
-- proveedores que todavía no tienen RUT conviven sin problema hasta que
-- aparezca su primera factura.
-- ============================================================================
BEGIN;

ALTER TABLE suppliers DROP CONSTRAINT IF EXISTS suppliers_rut_unico;
ALTER TABLE suppliers ADD  CONSTRAINT suppliers_rut_unico UNIQUE (rut);

COMMENT ON COLUMN suppliers.rut IS
  'Identidad del proveedor. Único: la ingesta de DTE busca por acá antes de crear.';

COMMIT;
