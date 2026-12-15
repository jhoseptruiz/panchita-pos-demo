-- ============================================================================
-- migration_v18.sql · Incidencias: lo que la automatización no decide sola
--
-- Las facturas llegan solas y se reciben solas, pero no todo lo que llega se
-- puede resolver sin una persona: un documento que no se puede leer, una línea
-- que no se pudo procesar, un costo que no se parece en nada al de siempre (un
-- pack que cambió, un código que el proveedor reusó, una confirmación
-- equivocada) o una descarga del SII que falló. Antes, cada una de esas cosas
-- o detenía la cadena entera o pasaba en silencio. Ahora la cadena sigue y la
-- incidencia queda en el aviso "Por revisar" del admin.
--
-- clave: lo que identifica el mismo problema cuando se repite (el mismo
-- documento que falla todos los días es una incidencia, no treinta).
-- nota_credito: una NC que no anula la factura entera (devolución o corrección
-- de precio). No se aplica sola porque no dice cuál de las dos es.
-- Idempotente: se puede correr dos veces seguidas sobre la misma base.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS incidencias (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tipo        varchar(20) NOT NULL,
    clave       text        NOT NULL,
    detalle     text        NOT NULL,
    datos       jsonb,
    veces       integer     NOT NULL DEFAULT 1,
    creado_at   timestamptz NOT NULL DEFAULT now(),
    ultimo_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tipo, clave)
);
CREATE INDEX IF NOT EXISTS incidencias_ultimo_at ON incidencias (ultimo_at);
ALTER TABLE incidencias DROP CONSTRAINT IF EXISTS incidencias_tipo_check;
ALTER TABLE incidencias ADD CONSTRAINT incidencias_tipo_check
  CHECK (tipo IN ('documento_error', 'linea_error', 'costo_raro', 'corrida_error', 'nota_credito'));

-- El admin las marca como revisadas igual que lo demás del aviso.
ALTER TABLE revisiones DROP CONSTRAINT IF EXISTS revisiones_tipo_check;
ALTER TABLE revisiones ADD CONSTRAINT revisiones_tipo_check
  CHECK (tipo IN ('diferencia', 'sin_contar', 'bajo_costo', 'faltante', 'incidencia'));

COMMIT;
