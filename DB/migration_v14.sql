-- ============================================================================
-- migration_v14.sql · D1 · Muchas facturas pueden apuntar a un pedido
--
-- `purchase_orders.dte_document_id` se escribía en quickReceive y no se leía en
-- ningún lado: ni en el backend de caja, ni en el de consultas, ni en los dos
-- frontends. Una columna que sólo se escribe no es un dato, es una afirmación
-- sin uso — y ésta además afirma algo falso.
--
-- Dice "una factura por pedido". El caso Pezo lo desmiente con 247 documentos:
-- entrega con guía casi a diario y factura una vez al mes, así que un pedido
-- recibe muchos documentos. Cuando D2 y D4 enganchen la factura con el pedido
-- abierto, esta columna habría obligado a elegir cuál de las guías es LA del
-- pedido, que es una pregunta sin respuesta.
--
-- El enlace sobrevive donde corresponde: `dte_documents.purchase_order_id`, del
-- lado que puede repetirse. Muchas facturas → un pedido.
-- ============================================================================
BEGIN;

ALTER TABLE purchase_orders DROP COLUMN IF EXISTS dte_document_id;

COMMENT ON COLUMN dte_documents.purchase_order_id IS
  'El pedido que este documento ayuda a cubrir. Va de este lado porque un '
  'pedido recibe varios documentos: el proveedor entrega con guía y factura '
  'despues (caso Pezo, 247 documentos).';

COMMIT;
