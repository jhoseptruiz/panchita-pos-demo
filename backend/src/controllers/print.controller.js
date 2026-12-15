import * as printService from '../services/print.service.js';
import * as saleService from '../services/sale.service.js';
import * as authService from '../services/auth.service.js';
import * as employeeService from '../services/employee.service.js';

export const printReceiptHandler = async (req, res, next) => {
    try {
        await printService.printReceipt(req.body);
        res.status(200).json({ success: true, message: 'Boleta enviada a la impresora.' });
    } catch (error) {
        next(error);
    }
};

export const printProductionTicketHandler = async (req, res, next) => {
    try {
        if (!req.body.order) {
            const err = new Error("No se proporcionaron datos de la orden.");
            err.statusCode = 400;
            throw err;
        }
        await printService.printProductionTicket(req.body.order);
        res.status(200).json({ success: true, message: 'Ticket de producción enviado.' });
    } catch (error) {
        next(error);
    }
};

export const printClosingSummaryHandler = async (req, res, next) => {
    try {
        // summary viene en null en el cierre ciego (K4): la cajera no tiene el
        // esperado, y printClosingSummary imprime sólo lo que contó. Exigirlo
        // dejaba a toda cajera sin comprobante y con un error al cerrar.
        if (!req.body.sessionInfo || !req.body.userInfo) {
            const err = new Error("Faltan datos para el resumen.");
            err.statusCode = 400;
            throw err;
        }
        await printService.printClosingSummary(req.body);
        res.status(200).json({ success: true, message: 'Resumen de cierre enviado.' });
    } catch (error) {
        next(error);
    }
};

export const reprintReceiptHandler = async (req, res, next) => {
    try {
        const { saleId } = req.body;

        // 1. Fetch sale
        const sale = await saleService.fetchSaleById(saleId);

        // 2. Map data for printer
        const receiptData = {
            items: sale.items.map(item => ({
                quantity: parseFloat(item.quantity),
                price_at_sale: parseFloat(item.priceAtSale || 0),
                product_name: item.productNameCache || item.product?.name || 'Producto',
                sold_by_weight: item.product?.soldByWeight || false,
                // Costo real del producto. Cuando exista sale_items.cost_at_sale
                // hay que usar ese, que es el costo al momento de vender.
                cost_price: item.product?.costPrice ?? null
            })),
            total_amount: parseFloat(sale.totalAmount || 0),
            payment_method: sale.paymentMethod || 'efectivo',
            amountPaid: parseFloat(sale.amountPaid || sale.totalAmount || 0),
            change: parseFloat(sale.change || 0),
            sale_id: `R-${sale.id.substring(0, 7)}`,
            isReprint: true,
            sale_date: sale.saleDate,
        };

        // 3. Print
        await printService.printReceipt(receiptData);
        res.json({ success: true, message: "Boleta reimpresa correctamente" });
    } catch (error) {
        next(error);
    }
};

export const printUserBarcodeHandler = async (req, res, next) => {
    try {
        const { employeeId, adminRut, adminPassword, adminBarcode } = req.body;
        let { firstName, lastName, role, barcode } = req.body;
        // La lista de usuarios ya no trae el código: se busca acá por id, y el
        // rol sale de la base, no de lo que diga quien pide la impresión.
        if (employeeId) {
            const empleado = await employeeService.findEmployeeById(employeeId);
            if (!empleado) return res.status(404).json({ message: 'Usuario no encontrado.' });
            ({ firstName, lastName, role, barcode } = empleado);
        }

        // Se imprime desde el login, sin sesión, y con la tarjeta se entra: pide
        // siempre las credenciales de un admin. Antes sólo si la tarjeta era de
        // un admin, y cualquiera frente a la caja imprimía la de una cajera.
        await authService.validateAdminCredentials({ adminRut, adminPassword, adminBarcode });

        await printService.printUserBarcode({ firstName, lastName, role, barcode });
        res.status(200).json({ success: true, message: 'Código de barras de usuario enviado a la impresora.' });
    } catch (error) {
        if (error.message.includes('Credenciales de administrador')) {
            return res.status(401).json({ message: error.message });
        }
        next(error);
    }
};