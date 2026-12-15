// Qué códigos escaneados puede aprender la caja.
//
// Sólo un GTIN de verdad identifica un producto en cualquier local: 8, 12, 13 o
// 14 dígitos con el dígito verificador correcto. Un código interno del
// proveedor, uno mal leído por la pistola o uno tipeado a mano no sirven para
// crear un producto, aunque se pueda vender igual.
//
// Los que empiezan con 2 quedan fuera aunque cuadren: son de circulación
// restringida (cortes pesados del proveedor, "V CHOCLILLO" con cantidad 1,171)
// y chocan con los códigos que imprime la balanza del local.

/** Dígito verificador GS1: desde la derecha, pesos 3 y 1 alternados. */
const digitoVerificador = (cuerpo) => {
    let suma = 0;
    for (let i = 0; i < cuerpo.length; i++) {
        const digito = Number(cuerpo[cuerpo.length - 1 - i]);
        suma += digito * (i % 2 === 0 ? 3 : 1);
    }
    return (10 - (suma % 10)) % 10;
};

/** ¿Es un GTIN-8/12/13/14 con el dígito verificador correcto? */
export const esGtinValido = (codigo) => {
    const c = String(codigo ?? "");
    if (!/^\d+$/.test(c) || ![8, 12, 13, 14].includes(c.length)) return false;
    return digitoVerificador(c.slice(0, -1)) === Number(c[c.length - 1]);
};

/**
 * El EAN-13 de la unidad dentro del código de una caja (GTIN-14 con indicador
 * de empaque 1 a 8): 17441005011951 es la caja de las pilas 7441005011951. Se
 * descarta lo que no es un GTIN de verdad (ASF manda "10000000000285").
 */
export const eanDeLaCaja = (codigo) => {
    const c = String(codigo ?? "");
    if (!/^[1-8]\d{13}$/.test(c) || !esGtinValido(c)) return null;
    const interno = c.slice(1, 13);
    if (/^0{4}/.test(interno)) return null;
    return interno + digitoVerificador(interno);
};

/** ¿Puede la caja convertir este código en producto? (regla 1 del plan) */
export const esCodigoAprendible = (codigo) =>
    esGtinValido(codigo) && !String(codigo).startsWith("2");

/**
 * Lo que se acepta guardar como código escaneado. Es más amplio que lo que se
 * aprende: un código raro se vende y queda anotado, pero no crea nada.
 */
export const esCodigoEscaneado = (codigo) => /^[0-9A-Za-z-]{3,14}$/.test(String(codigo ?? ""));
