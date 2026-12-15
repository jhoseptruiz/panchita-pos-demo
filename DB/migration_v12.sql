-- ============================================================================
-- migration_v12.sql · pg_trgm, para poder comparar nombres
--
-- El apareo por nombre del módulo de DTE compara por tokens, que alcanza para
-- proponer un vínculo. Pero hay dos preguntas que los tokens no contestan:
--
--   ¿Este SKU del proveedor se parece a algo que ya tengo en el catálogo?
--     (scripts/fusion-productos.mjs, para proponer las fusiones)
--
--   ¿Los nombres que llegan bajo un mismo código de proveedor son el mismo
--   producto, o el proveedor recicla el código?
--     (codigosProveedor.service.js — sin esto, confirmar una fusión sobre un
--      código reciclado engancha todos sus productos al mismo, en silencio)
--
-- Las dos necesitan parecido a nivel de caracteres, porque los tokens se caen
-- con los plurales y las palabras pegadas: TOMATES/TOMATE, SOPACOSTILLA/SOPA
-- COSTILLA, DORI QUESO/DORITOSQUESO.
--
-- La extensión ya estaba instalada a mano en la base de desarrollo. Queda acá
-- para que una base reconstruida con reset_db.sh no se quede sin ella y los
-- scripts fallen con "function similarity(...) does not exist".
-- ============================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

COMMIT;
