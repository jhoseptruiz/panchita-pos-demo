// Qué códigos de proveedor NO identifican un producto.
//
// El vínculo aprendido se guarda contra (proveedor, código), así que un código
// que no identifica nada es el peor insumo posible: se confirma la fusión una
// vez, se guarda, y a partir de ahí TODOS los productos que lleguen con ese
// código se enganchan al mismo, en silencio y para siempre. Es justo lo que
// tiene que no pasar para que "lo arreglo una vez y se traspasa" sea cierto.
//
// Pasa de verdad, y de dos formas distintas:
//
//   Levaduras Collico manda el literal "Valor Codigo" en todas sus líneas —un
//   encabezado de plantilla que se coló al XML— y bajo él vienen MERENGUE,
//   CHANTY MIX, FAST-MIX y PREM PAN DE QUESO. El código real viaja al principio
//   del NOMBRE (91140041, 91140044…).
//
//   Don Jere reusa el código 270 para "MANZANA GAMELA" y "PLATANO X CAJA", y el
//   1000 para "CONDIMENTO OREGANO" y "Oferta $1.000". Ahí no hay plantilla
//   rota: el proveedor simplemente recicla números.
//
// CÓMO SE DETECTA. Las señales obvias fallan, medidas sobre 1.439 códigos:
//
//   "tiene espacio"      34 códigos, casi todos legítimos ("3589 0", "3632 0")
//   "no tiene dígitos"    7 códigos, 6 legítimos (AJ, HUE, PAT, SAA, SAH, GR NOR)
//   "comparten palabra"  se cae con plurales y palabras pegadas: TOMATES/TOMATE,
//                        SOPACOSTILLA/SOPA COSTILLA, DORI QUESO/DORITOSQUESO.
//                        5 falsos positivos de 8.
//
// La que funciona sale de la definición: un código que identifica algo,
// identifica UNA cosa. Se mira el parecido MÍNIMO entre los nombres que
// llegaron bajo ese código — mínimo y no promedio, porque basta un par que no
// tenga nada que ver para que el código deje de servir como identidad.
//
// El umbral no está elegido a dedo: hay un hueco medido en los datos.
//
//   0,000  MANZANA GAMELA          | PLATANO X CAJA            ← reciclado
//   0,019  CONDIMENTO OREGANO      | Oferta $1.000             ← reciclado
//   0,086  MERENGUE | CHANTY MIX | FAST-MIX | PAN DE QUESO     ← plantilla rota
//   0,169  Bolsa Azucar La Patrona | Caja Carton Huevo         ← reciclado
//   0,217  BOLSA SAL FINA          | SAL MESA LOB
//   0,226  PAPA MALLA X 5 KILO     | PAPA NUEVA X SACO
//   ─────────────────────────────────────────────── 0,25
//   0,304  FRUGELE XL              | GOMITA FRUG XL 30U        ← el mismo
//   0,333  BOLSA 50X65             | BOLS BAS C/ASA 50/65      ← el mismo
//   0,346  LECHUGA MARINA          | LECHUGA MARINA X UNIDAD   ← el mismo
//
// Equivocarse hacia acá es barato: descartar un código bueno sólo hace caer la
// línea en la clave por nombre, que es la que ya se usa para el 11% que factura
// sin código — cuesta confirmar dos veces en vez de una. Conservar uno malo
// mezcla productos y no avisa.

/** Debajo de esto, dos nombres no son el mismo producto. Ver el hueco arriba. */
export const UMBRAL_MISMO_PRODUCTO = 0.25;

/**
 * Los pares (RUT, código) que no sirven como identidad, sacados del corpus.
 *
 * Requiere pg_trgm (migration_v12).
 *
 * @returns {Promise<Set<string>>} claves `${issuer_rut}|${supplier_code}`
 */
export const codigosQueNoIdentifican = async (manager, umbral = UMBRAL_MISMO_PRODUCTO) => {
    const filas = await manager.query(
        `WITH nombres AS (
             SELECT d.issuer_rut AS rut, l.supplier_code AS cod, l.name
               FROM dte_document_lines l
               JOIN dte_documents d ON d.id = l.dte_document_id
              WHERE l.supplier_code IS NOT NULL AND l.supplier_code <> ''
                AND l.line_class = 'producto'
              GROUP BY 1, 2, 3)
         SELECT a.rut, a.cod
           FROM nombres a
           JOIN nombres b ON a.rut = b.rut AND a.cod = b.cod AND a.name <> b.name
          GROUP BY a.rut, a.cod
         HAVING MIN(similarity(a.name, b.name)) < $1`,
        [umbral]);

    return new Set(filas.map((f) => `${f.rut}|${f.cod}`));
};

/**
 * Lo mismo, pero mirando también las líneas que están por entrar.
 *
 * La ingesta buscaba el vínculo por código sin preguntar si el código servía, y
 * quickReceive lo aprendía por nombre cuando no servía: el vínculo aprendido no
 * se encontraba nunca y cada factura de Collico o de Don Jere (270, 1000) creaba
 * otro pendiente. Peor, el día que un proveedor recicla un código, la primera
 * factura con el nombre nuevo se reconocía como el producto viejo: en el
 * simulacro, el FAST-MIX y la premezcla de pan de queso le sumaron stock y costo
 * al merengue. Por eso cuenta lo que trae el lote: el código deja de servir con
 * la misma factura que lo recicla, no con la siguiente.
 *
 * @param {Array<{rut, cod, name}>} lote  líneas de producto con código
 * @returns {Promise<Set<string>>} claves `${rut}|${cod}` de los códigos del lote que no identifican
 */
export const codigosAmbiguosDelLote = async (manager, lote, umbral = UMBRAL_MISMO_PRODUCTO) => {
    if (!lote.length) return new Set();
    const filas = await manager.query(
        `WITH lote AS (
             SELECT DISTINCT * FROM unnest($1::text[], $2::text[], $3::text[]) AS t(rut, cod, name)),
         nombres AS (
             SELECT d.issuer_rut AS rut, l.supplier_code AS cod, l.name
               FROM dte_document_lines l
               JOIN dte_documents d ON d.id = l.dte_document_id
              WHERE l.line_class = 'producto'
                AND (d.issuer_rut, l.supplier_code) IN (SELECT rut, cod FROM lote)
             UNION
             SELECT rut, cod, name FROM lote)
         SELECT a.rut, a.cod
           FROM nombres a
           JOIN nombres b ON a.rut = b.rut AND a.cod = b.cod AND a.name <> b.name
          GROUP BY a.rut, a.cod
         HAVING MIN(similarity(a.name, b.name)) < $4`,
        [lote.map((l) => l.rut), lote.map((l) => l.cod), lote.map((l) => l.name), umbral]);
    return new Set(filas.map((f) => `${f.rut}|${f.cod}`));
};

/**
 * Cuando un código deja de servir, lo aprendido con él no se pierde: el vínculo
 * (proveedor, código) se reparte en uno por cada nombre con que ese código
 * llegó a ese producto, y el de código se borra. Así el merengue se sigue
 * reconociendo por su nombre, y el FAST-MIX —que nunca fue merengue— nace
 * pendiente en vez de sumarle stock.
 *
 * @returns {Promise<number>} vínculos por nombre creados
 */
export const repartirVinculosPorNombre = async (manager, claves) => {
    let creados = 0;
    for (const clave of claves) {
        const [rut, cod] = [clave.slice(0, clave.indexOf("|")), clave.slice(clave.indexOf("|") + 1)];
        const vinculos = await manager.query(
            `SELECT spc.id, spc.supplier_id, spc.product_id, spc.pack_factor, spc.source, spc.confirmed_by
               FROM supplier_product_codes spc JOIN suppliers s ON s.id = spc.supplier_id
              WHERE s.rut = $1 AND spc.supplier_code = $2`, [rut, cod]);
        for (const v of vinculos) {
            const nombres = await manager.query(
                `SELECT DISTINCT lower(trim(l.name)) AS nombre
                   FROM dte_document_lines l JOIN dte_documents d ON d.id = l.dte_document_id
                  WHERE d.issuer_rut = $1 AND l.supplier_code = $2 AND l.product_id = $3
                    AND l.line_class = 'producto' AND trim(l.name) <> ''`, [rut, cod, v.product_id]);
            for (const { nombre } of nombres) {
                const r = await manager.query(
                    `INSERT INTO supplier_product_codes
                         (supplier_id, supplier_code, product_id, pack_factor, source, confirmed_by, confirmed_at)
                     VALUES ($1, $2, $3, $4, $5, $6, now())
                     ON CONFLICT (supplier_id, supplier_code) DO NOTHING RETURNING id`,
                    [v.supplier_id, `nombre:${nombre}`, v.product_id, v.pack_factor, v.source, v.confirmed_by]);
                if (r.length) creados++;
            }
            await manager.query(`DELETE FROM supplier_product_codes WHERE id = $1`, [v.id]);
        }
    }
    return creados;
};
