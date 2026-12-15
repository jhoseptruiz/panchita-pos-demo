// Un paso que puede fallar sin arrastrar a los demás.
//
// La ingesta guarda todos los documentos del día en una transacción, y la
// recepción todas las líneas de una factura en otra. En Postgres, un error a
// mitad de transacción la deja inservible: un solo documento con una fecha
// imposible o una línea con un número que no cabe tiraba la descarga entera
// (y la de mañana, que vuelve a bajar el mismo documento). Con un punto de
// guardado, el paso que falla se deshace solo y la transacción sigue.

/**
 * @returns {Promise<{ok: true, valor: any} | {ok: false, error: Error}>}
 */
export const aislado = async (manager, fn) => {
    await manager.query("SAVEPOINT paso_aislado");
    try {
        const valor = await fn();
        await manager.query("RELEASE SAVEPOINT paso_aislado");
        return { ok: true, valor };
    } catch (error) {
        await manager.query("ROLLBACK TO SAVEPOINT paso_aislado");
        await manager.query("RELEASE SAVEPOINT paso_aislado");
        return { ok: false, error };
    }
};

/** ¿Este manager está dentro de una transacción? (fuera de una, SAVEPOINT falla) */
export const enTransaccion = (manager) => !!manager?.queryRunner?.isTransactionActive;
