-- ============================================================================
-- migration_v21.sql · Consultas v2, bloque 6 (precio y stock en una sola operación)
--
-- "Plan — Consultas v2" en Notion. Las cajeras van a contar stock y cambiar
-- precios desde el teléfono (bloque 7) mientras la caja sigue vendiendo. Para
-- que las dos apps no tengan cada una su copia de las reglas, el cambio de
-- precio y de stock vive en la base, en funciones que usan las dos:
--
--   1. fijar_stock                  el stock queda en lo contado, con su movimiento
--   2. fijar_precio                 el precio, costo_ref y el aviso de etiqueta
--   3. marcar_etiqueta              la etiqueta de la góndola ya está puesta
--   4. buscar_producto_por_codigo   qué producto es un código, como lo resuelve la caja
--
-- Y lo del bloque 7 (las cajeras desde el teléfono):
--
--   5. v_producto_sector            el sector (categoría) de cada producto
--   6. conteos, conteo_lineas       el conteo de stock por sector
--   7. unaccent                     buscar «azucar» y encontrar «Azúcar»
--
-- Las cuatro son SECURITY DEFINER: corren con los permisos de su dueño
-- (postgres). Consultas no puede escribir en products: la única forma que tiene
-- de cambiar un precio o un stock es ésta. La caja las adopta en su propia
-- subida (rama feat/caja-consultas); hasta entonces repiten reglas de la caja,
-- y si la caja cambia una de esas reglas, se cambia también acá.
--
-- Sólo agrega, salvo una cosa: cambios_precio.costo_nuevo pasa a aceptar nulo
-- (un precio puesto a mano en un producto sin costo de factura no tiene costo).
-- Idempotente. Necesita la v19.
-- ============================================================================
BEGIN;

-- Un precio cambiado a mano en un producto sin costo conocido.
ALTER TABLE cambios_precio ALTER COLUMN costo_nuevo DROP NOT NULL;

-- 1. Stock -------------------------------------------------------------------------
-- Deja el stock en lo que se contó (no suma ni resta: si la caja vendió algo
-- mientras tanto, lo contado manda) y anota el movimiento con el antes y el
-- después. FOR UPDATE: si la caja está vendiendo ese producto en ese momento,
-- uno espera al otro y ninguno pisa al otro a medias.
--
--   conteo   desde Consultas. Deja movimiento aunque no cambie nada: así se
--            sabe que el producto se contó (Negocio: «nunca contados»).
--   ajuste   desde la ficha de la caja. Sólo si cambia, como hoy.
CREATE OR REPLACE FUNCTION fijar_stock(
    p_producto   uuid,
    p_nuevo      numeric,
    p_motivo     text,
    p_vence      date DEFAULT NULL,
    p_empleado   uuid DEFAULT NULL,
    p_referencia uuid DEFAULT NULL
) RETURNS TABLE (stock_anterior numeric, stock_nuevo numeric, movimiento uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_antes numeric;
    v_peso  boolean;
    v_mov   uuid;
BEGIN
    IF p_motivo NOT IN ('conteo', 'ajuste') THEN
        RAISE EXCEPTION 'fijar_stock: motivo % no válido', p_motivo USING ERRCODE = '22023';
    END IF;
    IF p_nuevo IS NULL OR p_nuevo < 0 THEN
        RAISE EXCEPTION 'fijar_stock: el stock no puede ser negativo' USING ERRCODE = '22023';
    END IF;

    SELECT p.stock, p.sold_by_weight INTO v_antes, v_peso
      FROM products p WHERE p.id = p_producto FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'fijar_stock: no existe el producto %', p_producto USING ERRCODE = 'P0002';
    END IF;
    IF NOT coalesce(v_peso, false) AND p_nuevo <> trunc(p_nuevo) THEN
        RAISE EXCEPTION 'fijar_stock: las unidades van sin decimales' USING ERRCODE = '22023';
    END IF;
    v_antes := coalesce(v_antes, 0);

    UPDATE products
       SET stock = p_nuevo,
           fecha_vencimiento = coalesce(p_vence, fecha_vencimiento)
     WHERE id = p_producto;

    IF p_motivo = 'conteo' OR p_nuevo <> v_antes THEN
        INSERT INTO stock_movements (product_id, quantity_change, reason, reference_id, employee_id,
                                     notes, old_stock, new_stock)
        VALUES (p_producto, p_nuevo - v_antes, p_motivo, p_referencia, p_empleado,
                CASE p_motivo WHEN 'conteo' THEN 'Conteo' ELSE 'Ajuste desde la ficha del producto' END,
                v_antes, p_nuevo)
        RETURNING id INTO v_mov;
    END IF;

    RETURN QUERY SELECT v_antes, p_nuevo, v_mov;
END $$;

-- 2. Precio ------------------------------------------------------------------------
-- La regla de la ficha de la caja (updateProduct): un precio puesto a mano
-- queda fijado contra el costo de factura de hoy (costo_ref), o contra nada si
-- el costo no es de factura, y la próxima factura lo fija sin moverlo.
--
-- Además deja el cambio en cambios_precio, para que aparezca en «Cambiar
-- etiquetas». Si quien lo cambia está frente a la góndola (p_etiquetado), la
-- etiqueta queda puesta al tiro, y con ella las que esperaban de ese producto.
--
-- Devuelve si el precio sin IVA quedó bajo el costo de factura: la página
-- avisa y pide confirmar, pero el precio se guarda igual (lo decide la persona).
CREATE OR REPLACE FUNCTION fijar_precio(
    p_producto   uuid,
    p_precio     numeric,
    p_empleado   uuid DEFAULT NULL,
    p_etiquetado boolean DEFAULT false
) RETURNS TABLE (precio_anterior numeric, precio_nuevo numeric, bajo_costo boolean, cambio uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_precio  numeric;
    v_costo   numeric;
    v_fuente  text;
    v_ref     numeric;
    v_nueva   numeric;
    v_tasa    numeric;
    v_cambio  uuid;
BEGIN
    IF p_precio IS NULL OR p_precio <= 0 THEN
        RAISE EXCEPTION 'fijar_precio: el precio tiene que ser mayor que cero' USING ERRCODE = '22023';
    END IF;

    SELECT p.selling_price, p.cost_price, p.cost_source, p.costo_ref
      INTO v_precio, v_costo, v_fuente, v_ref
      FROM products p WHERE p.id = p_producto FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'fijar_precio: no existe el producto %', p_producto USING ERRCODE = 'P0002';
    END IF;
    v_precio := coalesce(v_precio, 0);

    SELECT coalesce((SELECT value::numeric FROM settings WHERE key = 'tax_rate'), 19) / 100 INTO v_tasa;

    -- El mismo precio: no hay nada que cambiar ni etiqueta que poner, salvo
    -- que se esté confirmando la etiqueta frente a la góndola.
    IF p_precio = v_precio THEN
        IF p_etiquetado THEN
            UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
             WHERE product_id = p_producto AND etiquetado_at IS NULL;
        END IF;
        RETURN QUERY SELECT v_precio, p_precio,
            coalesce(v_fuente = 'factura' AND v_costo > 0 AND p_precio / (1 + v_tasa) < v_costo, false), NULL::uuid;
        RETURN;
    END IF;

    v_nueva := CASE WHEN v_fuente = 'factura' AND v_costo > 0 THEN v_costo END;
    UPDATE products SET selling_price = p_precio, costo_ref = v_nueva WHERE id = p_producto;

    IF p_etiquetado THEN
        UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
         WHERE product_id = p_producto AND etiquetado_at IS NULL;
    END IF;
    INSERT INTO cambios_precio (product_id, precio_anterior, precio_nuevo, costo_anterior, costo_nuevo,
                                etiquetado_at, etiquetado_por)
    VALUES (p_producto, v_precio, p_precio, v_ref, v_nueva,
            CASE WHEN p_etiquetado THEN now() END, CASE WHEN p_etiquetado THEN p_empleado END)
    RETURNING id INTO v_cambio;

    RETURN QUERY SELECT v_precio, p_precio,
        coalesce(v_fuente = 'factura' AND v_costo > 0 AND p_precio / (1 + v_tasa) < v_costo, false), v_cambio;
END $$;

-- 3. Etiqueta puesta ----------------------------------------------------------------------
-- Lo mismo que hace hoy el aviso de la caja (marcarEtiqueta): todas las que
-- esperaban de ese producto. Devuelve cuántas.
CREATE OR REPLACE FUNCTION marcar_etiqueta(p_producto uuid, p_empleado uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_n integer;
BEGIN
    UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
     WHERE product_id = p_producto AND etiquetado_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END $$;

-- 4. Qué producto es un código ---------------------------------------------------------------
-- En el orden de scanCode de la caja:
--
--   activo     un producto activo con ese código, como llegó o con/sin el 0
--              inicial (EAN-13 contra UPC-A: cada lector lo manda distinto).
--   alias      un producto activo que la factura conoce con ese EAN, sólo con
--              pack 1 y si es uno solo (si dos dicen tenerlo, no se adivina).
--   pendiente  nació de factura (o está inactivo) con ese código: todavía sin
--              precio, se activa en la caja.
--
-- Sin fila: no se conoce. Lo que la caja hace después (lo cobrado como venta
-- rápida) es de la caja.
CREATE OR REPLACE FUNCTION buscar_producto_por_codigo(p_codigo text)
RETURNS TABLE (producto uuid, tipo text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_codigo    text := btrim(coalesce(p_codigo, ''));
    v_variantes text[];
    v_id        uuid;
    v_alias     uuid[];
BEGIN
    IF v_codigo = '' THEN RETURN; END IF;
    v_variantes := array_remove(ARRAY[
        v_codigo,
        CASE WHEN length(v_codigo) = 13 AND left(v_codigo, 1) = '0' THEN substr(v_codigo, 2) END,
        CASE WHEN length(v_codigo) = 12 THEN '0' || v_codigo END
    ], NULL);

    -- En el orden de las variantes: el código tal como llegó gana.
    SELECT p.id INTO v_id
      FROM products p
      JOIN unnest(v_variantes) WITH ORDINALITY AS v(codigo, orden) ON v.codigo = p.code
     WHERE p.is_active
     ORDER BY v.orden, p.created_at
     LIMIT 1;
    IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, 'activo'::text;
        RETURN;
    END IF;

    SELECT array_agg(DISTINCT p.id) INTO v_alias
      FROM supplier_product_codes spc
      JOIN products p ON p.id = spc.product_id
     WHERE spc.ean13 = v_codigo AND spc.pack_factor = 1 AND p.is_active;
    IF cardinality(v_alias) = 1 THEN
        RETURN QUERY SELECT v_alias[1], 'alias'::text;
        RETURN;
    END IF;

    SELECT p.id INTO v_id
      FROM products p
     WHERE p.code = ANY (v_variantes) AND NOT p.is_active AND p.name <> 'VENTA RÁPIDA'
     ORDER BY p.created_at DESC
     LIMIT 1;
    IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, 'pendiente'::text;
    END IF;
END $$;

-- Permisos: nadie más que Consultas (y postgres, que es la caja) las llama.
REVOKE ALL ON FUNCTION fijar_stock(uuid, numeric, text, date, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION fijar_precio(uuid, numeric, uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION marcar_etiqueta(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION buscar_producto_por_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fijar_stock(uuid, numeric, text, date, uuid, uuid) TO consultas;
GRANT EXECUTE ON FUNCTION fijar_precio(uuid, numeric, uuid, boolean) TO consultas;
GRANT EXECUTE ON FUNCTION marcar_etiqueta(uuid, uuid) TO consultas;
GRANT EXECUTE ON FUNCTION buscar_producto_por_codigo(text) TO consultas;

-- Lo que Consultas lee para mostrar las etiquetas por cambiar y el escaneo.
GRANT SELECT ON cambios_precio, supplier_product_codes TO consultas;

-- 5. El sector de cada producto ------------------------------------------------------------
-- Se cuenta por sector, que es la categoría. La mayoría la tiene en
-- category_id, pero 27 productos (copia del 29/10) guardaron el id de la
-- categoría como texto en category: se resuelven los dos.
CREATE OR REPLACE VIEW v_producto_sector AS
SELECT p.id AS product_id,
       coalesce(c1.name, c2.name, nullif(btrim(p.category), ''), 'Sin categoría') AS sector
  FROM products p
  LEFT JOIN categories c1 ON c1.id = p.category_id
  LEFT JOIN categories c2 ON c2.id::text = p.category;

-- 6. Conteos -------------------------------------------------------------------------------
-- Un conteo es un sector contado de una vez, aunque lo cuenten varias
-- cajeras o en varios días: hay a lo más uno abierto por sector. Cada
-- producto contado es una línea, y se aplica al stock al guardarla (con
-- fijar_stock), porque la caja sigue vendiendo mientras tanto. Al terminar,
-- lo que no se contó queda como estaba.
--
-- El id de un conteo y el de cada línea los pone el teléfono: si la señal se
-- corta y se reintenta, no se cuenta dos veces.
CREATE TABLE IF NOT EXISTS conteos (
    id             uuid        PRIMARY KEY,
    sector         text        NOT NULL,
    empezado_por   uuid        REFERENCES employees(id) ON DELETE SET NULL,
    empezado_at    timestamptz NOT NULL DEFAULT now(),
    terminado_por  uuid        REFERENCES employees(id) ON DELETE SET NULL,
    terminado_at   timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS conteos_uno_abierto_por_sector ON conteos (sector) WHERE terminado_at IS NULL;

CREATE TABLE IF NOT EXISTS conteo_lineas (
    id             uuid          PRIMARY KEY,
    conteo_id      uuid          NOT NULL REFERENCES conteos(id) ON DELETE CASCADE,
    product_id     uuid          NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    sistema        numeric(10,3) NOT NULL,
    contado        numeric(10,3) NOT NULL CHECK (contado >= 0),
    vence          date,
    movimiento_id  uuid          REFERENCES stock_movements(id) ON DELETE SET NULL,
    contado_por    uuid          REFERENCES employees(id) ON DELETE SET NULL,
    contado_at     timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conteo_lineas_conteo ON conteo_lineas (conteo_id, product_id, contado_at);

-- 7. Búsqueda sin tildes --------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS unaccent;

GRANT SELECT ON v_producto_sector TO consultas;
GRANT SELECT, INSERT ON conteos, conteo_lineas TO consultas;
GRANT UPDATE (terminado_por, terminado_at) ON conteos TO consultas;

COMMIT;
