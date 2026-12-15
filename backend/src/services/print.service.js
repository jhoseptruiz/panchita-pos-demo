import { exec } from 'child_process';
import { createRequire } from 'module';

// Usamos createRequire para importar 'escpos'
const require = createRequire(import.meta.url);
const escpos = require('escpos');

// --- CONSTANTES ---
const PRINTER_NAME = process.env.PRINTER_NAME || 'Impresora_Caja';
const PRINTER_AGENT_URL = process.env.PRINTER_AGENT_URL || 'http://host.docker.internal:3005';

// --- UTILIDADES ---
const cleanText = (text = '') => {
    if (typeof text !== 'string') text = String(text);
    let cleanedText = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    cleanedText = cleanedText.replace(/ñ/g, 'n').replace(/Ñ/g, 'N');
    cleanedText = cleanedText.replace(/[^a-zA-Z0-9 \.,\/\-]/g, '');
    return cleanedText;
};

const formatCurrency = (value) => {
    return Math.round(Number(value)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};

// Función para enviar el buffer ESC/POS crudo (1ro Agente Windows puerto 3005, 2do CUPS fallback)
const sendCommandToPrinter = async (buffer) => {
    const bufferBase64 = buffer.toString('base64');

    // 1. Enviar directamente al Agente de Impresión de Windows (Puerto 3005)
    try {
        const response = await fetch(`${PRINTER_AGENT_URL}/print`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bufferBase64 }),
            signal: AbortSignal.timeout(4000)
        });

        if (response.ok) {
            const data = await response.json();
            console.log('✅ Impresión enviada correctamente vía Windows Print Agent:', data);
            return { success: true, message: 'Impresión enviada a la impresora de Windows.' };
        }
    } catch (agentError) {
        console.warn('Windows Print Agent no respondió en ' + PRINTER_AGENT_URL + ':', agentError.message);
    }

    // 2. Fallback: CUPS local (Linux nativo)
    return new Promise((resolve, reject) => {
        const command = `lp -d ${PRINTER_NAME} -o raw`;

        const lp = exec(command, { timeout: 3000 }, (error, stdout, stderr) => {
            if (error) {
                console.error(`Error de impresión: no se pudo conectar con el Agente de Windows (puerto 3005).`);
                return reject(new Error(`No se pudo comunicar con el Agente de Impresión en el puerto 3005. Revisa la ventana del Firewall de Windows.`));
            }
            resolve({ success: true, message: `Comando enviado a ${PRINTER_NAME}.` });
        });

        lp.stdin.write(buffer);
        lp.stdin.end();
    });
};

// --- FUNCIONES EXPORTADAS ---

export async function printReceipt(receiptData) {
    const { items = [], total_amount = 0, payment_method = 'efectivo', amountPaid = 0, change = 0, sale_id = 'N/A', isReprint = false, sale_date } = receiptData;

    return new Promise((resolve, reject) => {
        try {
            let buffer = Buffer.alloc(0);
            const virtualAdapter = {
                write: (data) => { buffer = Buffer.concat([buffer, data]); }
            };

            const printer = new escpos.Printer(virtualAdapter);

            printer.encode('latin1');

            const isInternal = ['casa', 'negocio', 'produccion'].includes(payment_method);
            const title = isInternal ? 'CONSUMO INTERNO' : 'Panaderia y Pasteleria';

            printer.font('a').align('ct').style('bu').size(1, 1).text(cleanText(title));
            if (!isInternal) printer.text('Panchita');

            const displayDate = sale_date ? new Date(sale_date).toLocaleString('es-CL') : new Date().toLocaleString('es-CL');
            printer.size(0, 0).text('Av. Demo 123, Concepción').text(displayDate);

            if (sale_id) printer.text(`Boleta #${sale_id.substring(0, 8)}`);

            printer.feed(1).style('normal').align('lt')
                .tableCustom([
                    { text: "CANT", align: "LEFT", width: 0.15, style: 'B' },
                    { text: "PRODUCTO", align: "LEFT", width: 0.60, style: 'B' },
                    { text: "TOTAL", align: "RIGHT", width: 0.25, style: 'B' }
                ])
                .drawLine();

            items.forEach(item => {
                const price = parseFloat(item.price_at_sale || item.price || 0);
                // El costo puede ser desconocido. Mostrarlo como $0 en el ticket
                // de consumo interno hacia parecer gratis lo que no lo es.
                const cost = (item.cost_price === null || item.cost_price === undefined)
                    ? null
                    : parseFloat(item.cost_price);
                const quantity = parseFloat(item.quantity || 0);
                const name = item.product_name || item.name || 'Producto';
                const isSoldByWeight = item.sold_by_weight || false;

                const price_to_use = isInternal ? cost : price;
                const subtotal = (price_to_use === null)
                    ? 's/costo'
                    : formatCurrency(price_to_use * quantity);
                const quantityText = isSoldByWeight ? `${quantity.toFixed(3)}kg` : `${quantity}x`;

                printer.tableCustom([
                    { text: quantityText, align: "LEFT", width: 0.15 },
                    { text: cleanText(name.substring(0, 25)), align: "LEFT", width: 0.60 },
                    { text: subtotal, align: "RIGHT", width: 0.25 }
                ]);
            });

            printer.drawLine().align('rt');
            printer.style('b').size(0, 1).text(`TOTAL: ${formatCurrency(total_amount)}`).size(0, 0).style('normal');

            if (payment_method === 'efectivo') {
                printer.text(`PAGO: ${formatCurrency(amountPaid)}`);
                printer.text(`VUELTO: ${formatCurrency(change)}`);
            } else {
                printer.text(`PAGADO CON: ${cleanText(payment_method.toUpperCase())}`);
            }

            printer.feed(1).align('ct').text(cleanText('Gracias por su compra!')).feed(3).cut();

            // Abrir cajón solo si es efectivo y no es reimpresión
            if (payment_method === 'efectivo' && !isReprint) {
                printer.cashdraw();
            }

            printer.close();

            sendCommandToPrinter(buffer)
                .then(resolve)
                .catch(reject);

        } catch (printError) {
            console.error('Error al construir buffer de impresión:', printError);
            reject(printError);
        }
    });
}

export async function printProductionTicket(orderData) {
    return new Promise((resolve, reject) => {
        try {
            let buffer = Buffer.alloc(0);
            const virtualAdapter = { write: (data) => { buffer = Buffer.concat([buffer, data]); } };
            const printer = new escpos.Printer(virtualAdapter);

            const deliveryDateTime = new Date(orderData.delivery_date || orderData.deliveryDate);
            const formattedDate = deliveryDateTime.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
            const formattedTime = deliveryDateTime.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

            printer.encode('latin1');
            printer.align('ct').style('bu').size(1, 1).text('ORDEN DE PRODUCCION');
            printer.size(0, 0).style('normal').feed(1).text(`Pedido #${orderData.id.substring(0, 8)}`).drawLine();

            const customerName = orderData.customer_name || orderData.customerName || 'Cliente';
            const customerPhone = orderData.customer_phone || orderData.customerPhone || 'N/A';

            printer.align('lt').style('b').size(0, 1).text(`CLIENTE: ${cleanText(customerName)}`);
            printer.size(0, 0).style('normal').text(`Contacto: ${customerPhone}`).feed(1);
            printer.style('b').size(0, 1).text(`ENTREGA: ${cleanText(formattedDate.toUpperCase())} - HORA: ${formattedTime}`).size(0, 0).style('normal').feed(1);
            printer.style('b').text(`MOTIVO: ${cleanText(orderData.motive || 'No especificado')}`).style('normal').drawLine();
            printer.align('ct').style('b').text('DETALLE DEL PEDIDO').align('lt').feed(1);

            const items = orderData.items || [];
            items.forEach(item => {
                printer.style('b').text(`- ${cleanText(item.description)}`).style('normal').text(`  (Cantidad: ${item.quantity})`).feed(1);
            });

            if (orderData.notes) {
                printer.drawLine().align('ct').style('b').text('NOTAS / SABORES').align('lt').style('normal').text(cleanText(orderData.notes)).feed(1);
            }

            const total = parseFloat(orderData.total_amount || orderData.totalAmount || 0);
            const down = parseFloat(orderData.down_payment || orderData.downPayment || 0);

            printer.drawLine().align('rt')
                .text('Total Pedido: ' + formatCurrency(total))
                .text('Abono: -' + formatCurrency(down))
                .style('b').text('SALDO: ' + formatCurrency(total - down))
                .feed(3).cut();

            printer.close();

            sendCommandToPrinter(buffer).then(resolve).catch(reject);
        } catch (err) {
            reject(err);
        }
    });
}

export async function printClosingSummary(summaryPayload) {
    return new Promise((resolve, reject) => {
        try {
            const { summary, sessionInfo, userInfo } = summaryPayload;
            let buffer = Buffer.alloc(0);
            const virtualAdapter = { write: (data) => { buffer = Buffer.concat([buffer, data]); } };
            const printer = new escpos.Printer(virtualAdapter);

            const printRow = (label, value) => {
                printer.tableCustom([{ text: cleanText(label), align: "LEFT", width: 0.60 }, { text: formatCurrency(value), align: "RIGHT", width: 0.35, style: 'B' }]);
            };

            printer.encode('latin1');
            printer.font('a').align('ct').style('bu').size(1, 1).text('Resumen Cierre de Caja');
            printer.size(0, 0).style('normal').text(`Fecha: ${new Date().toLocaleString('es-CL')}`).text(`Cajero: ${cleanText(userInfo.name)}`).drawLine();

            // K4. Cierre ciego: la cajera no tiene el esperado ni el resumen,
            // así que el ticket dice sólo lo que contó. Antes imprimía el
            // esperado en $0 y la diferencia como "-$NaN".
            if (!summary) {
                printer.align('lt');
                printRow('Monto Inicial:', sessionInfo.startAmount || sessionInfo.start_amount || 0);
                printRow('Total Físico (Contado):', sessionInfo.closingCashCount || 0);
                printer.drawLine().align('ct').text('Cierre a ciegas: el esperado').text('y la diferencia los ve el administrador.');
                printer.feed(3).cut().close();
                sendCommandToPrinter(buffer).then(resolve).catch(reject);
                return;
            }

            printer.align('lt').style('b').size(0, 1).text('Efectivo').size(0, 0).style('normal');

            printRow('Monto Inicial:', sessionInfo.startAmount || sessionInfo.start_amount || 0);
            printRow('Ventas en Efectivo:', summary.totalCashSales || 0);
            if (summary.totalCashIn > 0) printRow('Ingresos de Dinero:', summary.totalCashIn);
            if (summary.totalCashOut > 0) printRow('Retiros de Dinero:', summary.totalCashOut);

            printRow('Total Sist. (Esperado):', sessionInfo.systemBalance || sessionInfo.system_balance || 0);
            printRow('Total Físico (Contado):', sessionInfo.closingCashCount || sessionInfo.cash_count || 0);

            printer.style('b');
            // Un cierre forzado no tiene conteo ni diferencia (K6).
            const formattedDifference = sessionInfo.difference === null || sessionInfo.difference === undefined
                ? 'sin contar'
                : (sessionInfo.difference >= 0 ? '+' : '-') + formatCurrency(Math.abs(sessionInfo.difference));
            printer.tableCustom([{ text: 'Diferencia:', align: "LEFT", width: 0.60 }, { text: formattedDifference, align: "RIGHT", width: 0.35, style: 'B' }]);

            printer.style('normal').drawLine();
            printer.align('lt').style('b').size(0, 1).text('Resumen Totales').size(0, 0).style('normal');
            printRow('Ventas con Tarjeta:', summary.totalCardSales);
            printRow('Ventas con Transferencia:', summary.totalTransferSales);
            if (summary.totalProveedorASales) printRow('Ventas Cat. Proveedor A:', summary.totalProveedorASales);
            if (summary.totalProveedorBSales) printRow('Ventas Cat. Proveedor B:', summary.totalProveedorBSales);
            if (summary.totalCigarroSales) printRow('Ventas Cat. Cigarros:', summary.totalCigarroSales);

            printer.style('b').size(0, 1).align('rt').text(`VENTAS TOTALES: ${formatCurrency(summary.totalSales)}`);
            printer.feed(3).cut().close();

            sendCommandToPrinter(buffer).then(resolve).catch(reject);
        } catch (err) {
            reject(err);
        }
    });
}

export async function openDrawer() {
    // 1. Enviar directamente al Agente de Impresión de Windows
    try {
        const response = await fetch(`${PRINTER_AGENT_URL}/open-drawer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(4000)
        });
        if (response.ok) {
            return { success: true, message: 'Orden de apertura enviada a la gaveta.' };
        }
    } catch (agentError) {
        console.warn('No se pudo comunicar con el agente para abrir gaveta:', agentError.message);
    }

    // 2. Fallback local ESC/POS buffer
    return new Promise((resolve, reject) => {
        try {
            let buffer = Buffer.alloc(0);
            const virtualAdapter = { write: (data) => { buffer = Buffer.concat([buffer, data]); } };
            const printer = new escpos.Printer(virtualAdapter);

            printer.raw(Buffer.from([0x1B, 0x40])); // Init
            printer.cashdraw();
            printer.close();

            sendCommandToPrinter(buffer).then(resolve).catch(reject);
        } catch (err) {
            reject(err);
        }
    });
}

export async function printUserBarcode(userData) {
    const { firstName, lastName, role, barcode } = userData;
    return new Promise((resolve, reject) => {
        try {
            let buffer = Buffer.alloc(0);
            const virtualAdapter = { write: (data) => { buffer = Buffer.concat([buffer, data]); } };
            const printer = new escpos.Printer(virtualAdapter);

            printer.encode('latin1');
            printer.font('a').align('ct').style('bu').size(1, 1).text(cleanText('ACCESO DE USUARIO'));
            printer.feed(1);

            const fullName = `${firstName || ''} ${lastName || ''}`.trim();
            printer.size(1, 0).style('b').text(cleanText(fullName.toUpperCase())).size(0, 0).style('normal');
            printer.text(`ROL: ${cleanText((role || '').toUpperCase())}`).feed(1);

            if (barcode) {
                const cleanCode = String(barcode).trim();
                try {
                    // CODE128 en estándar ESC/POS requiere el prefijo '{B' para indicar Subset B (letras y números)
                    const escposCode128 = cleanCode.startsWith('{') ? cleanCode : `{B${cleanCode}`;
                    printer.align('ct').barcode(escposCode128, 'CODE128', { width: 2, height: 60, position: 'BLW' });
                } catch (e) {
                    console.warn('Fallback impresor barcode:', e);
                    printer.size(0, 0).style('b').text(cleanCode).style('normal');
                }
            }

            printer.feed(3).cut();
            printer.close();

            sendCommandToPrinter(buffer).then(resolve).catch(reject);
        } catch (err) {
            console.error('Error generando ticket de codigo de barras:', err);
            reject(err);
        }
    });
}