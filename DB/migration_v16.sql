-- ============================================================================
-- migration_v16.sql · El conector del SII en el servidor del local
--
-- Lo del viernes 23 del "Plan — Salida a producción: caja y facturas" (Notion).
-- Idempotente: se puede correr dos veces seguidas sobre la misma base.
--
--   1. sii_sesiones     las sesiones abiertas en el SII, para cerrarlas aunque
--                       el proceso muera (S1)
--   2. revisiones       lo que el admin ya miró en el aviso de la caja (Rev)
--   3. índice de sale_items por producto
-- ============================================================================
BEGIN;

-- 1. Sesiones del SII ---------------------------------------------------------
-- El SII limita las sesiones abiertas y no las cierra solas: varias huérfanas
-- dejan a la dueña fuera de la cuenta con la que declara (ya pasó con un OOM).
-- Cada sesión se anota al abrirla y se borra al cerrarla, así la próxima
-- corrida cierra la que quedó colgada. Va en la base y no en un archivo: el
-- contenedor de `docker compose run --rm` se borra con el proceso.
CREATE TABLE IF NOT EXISTS sii_sesiones (
    id          serial PRIMARY KEY,
    cookies     jsonb       NOT NULL,
    abierta_en  timestamptz NOT NULL DEFAULT now(),
    proceso     text
);
COMMENT ON TABLE sii_sesiones IS
  'Sesiones abiertas en el SII. Una fila que sobrevive a su proceso es una '
  'sesión huérfana: la cierra la próxima corrida antes de entrar (S1).';

-- 2. Revisiones del admin ------------------------------------------------------
-- El aviso de arriba de la caja le lista al admin lo que no se decide solo:
-- diferencias de caja sobre $2.000 (K4), turnos sin contar (K6), precios que
-- se repiten bajo el costo (regla 8) y lo que no llegó, para reclamarlo (Rec2).
-- Marcar algo como revisado lo saca de la lista; no cambia el dato de origen.
CREATE TABLE IF NOT EXISTS revisiones (
    tipo          varchar(20) NOT NULL
                  CHECK (tipo IN ('diferencia', 'sin_contar', 'bajo_costo', 'faltante', 'incidencia')),
    ref_id        uuid        NOT NULL,
    revisado_at   timestamptz NOT NULL DEFAULT now(),
    revisado_por  uuid        REFERENCES employees(id) ON DELETE SET NULL,
    PRIMARY KEY (tipo, ref_id)
);
COMMENT ON TABLE revisiones IS
  'Lo que el admin ya revisó en el aviso de la caja (Rev). ref_id apunta a '
  'cash_sessions (diferencia, sin_contar), products (bajo_costo) o '
  'dte_document_lines (faltante).';

-- 3. sale_items por producto ---------------------------------------------------
-- No había índice: el aprendizaje lee las últimas ventas de un producto después
-- de cada venta, y el aviso del admin las cuenta para cada pendiente. Sin él,
-- cada consulta barre las ~50.000 líneas de venta.
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items (product_id);

COMMIT;
