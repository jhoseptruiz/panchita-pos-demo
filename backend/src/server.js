import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { initializeDB, AppDataSource } from "./config/dataSource.js";
import { iniciarRecepcionesPedidas } from "./services/recepcionesPedidas.service.js";
import { initializeSettings } from "./services/settings.service.js";
import { refreshConfig } from "./services/config.service.js";
import { verifyToken } from "./middleware/auth.js";

// --- Importación de Rutas ---
import supplierRoutes from "./routes/supplier.routes.js";
import productRoutes from "./routes/product.routes.js";
import authRoutes from "./routes/auth.routes.js";
import employeeRoutes from "./routes/employee.routes.js";
import customerOrderRoutes from "./routes/customerOrder.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import productionRoutes from './routes/production.routes.js';
import cashSessionRoutes from "./routes/cashSession.routes.js";
import saleRoutes from "./routes/sale.routes.js";
import inventoryRoutes from "./routes/inventory.routes.js";
import reportRoutes from "./routes/report.routes.js";
import purchaseOrderRoutes from "./routes/purchaseOrder.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import categoryRoutes from "./routes/category.routes.js";
import printRoutes from "./routes/print.routes.js";
import productVariantRoutes from "./routes/productVariant.routes.js";
import compositionRuleRoutes from "./routes/compositionRule.routes.js";
import dteRoutes from "./routes/dte.routes.js";
import avisosRoutes from "./routes/avisos.routes.js";
import logRoutes from "./routes/log.routes.js";
import cambiosRoutes from "./routes/cambios.routes.js";

// Configuración
dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
app.use(cors());
app.use(express.json());

// 1. Rutas Públicas (Login)
// Se definen primero para que el middleware de seguridad no las bloquee
app.use("/api/auth", authRoutes);
// Para el healthcheck del compose y el vigilante de la caja: sólo dice si el
// servidor responde y llega a la base.
app.get("/api/salud", async (req, res) => {
  try {
    await AppDataSource.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// 2. Middleware de Seguridad para el resto de la API
// CORRECCIÓN: Usamos "/api" en lugar de "/api/*" para evitar el PathError
app.use("/api", (req, res, next) => {
  // Sin sesión: auth y employees (la pantalla de login), y la tarjeta de
  // usuario, que se imprime desde el login con credenciales de admin en el
  // cuerpo. El resto de /print pide sesión.
  if (req.path.startsWith('/auth') || req.path.startsWith('/employees') || req.path === '/print/user-barcode') return next();

  // Para todo lo demás, verificamos el token
  verifyToken(req, res, next);
});

// 3. Registro de Módulos Protegidos
app.use("/api/suppliers", supplierRoutes);
app.use("/api/products", productRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/customer-orders", customerOrderRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/cash-sessions", cashSessionRoutes);
app.use("/api/sales", saleRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/purchase-orders", purchaseOrderRoutes);
app.use("/api/dte", dteRoutes);
app.use("/api/avisos", avisosRoutes);
app.use("/api/logs", logRoutes);
app.use("/api/cambios", cambiosRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/categories", categoryRoutes);
app.use('/api/print', printRoutes);
app.use('/api/production', productionRoutes);
app.use("/api/product-variants", productVariantRoutes);
app.use("/api/composition-rules", compositionRuleRoutes);

// Manejo de Errores Centralizado
app.use((err, req, res, next) => {
  console.error("🔥 Error del Servidor:", err.stack);
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    message: err.message || "Error interno del servidor"
  });
});

// Exportamos app para Testing
export { app };

// Inicialización del Servidor
const startServer = async () => {
  try {
    if (process.env.NODE_ENV !== 'test') {
      // Sin clave propia no se arranca: antes caía en una clave fija del código,
      // con la que cualquiera podía firmarse una sesión de admin.
      if (!process.env.JWT_SECRET) throw new Error('Falta JWT_SECRET en el entorno.');
      await initializeDB();
      await initializeSettings();
      // La configuración de negocio (IVA, márgenes por categoría) se cachea en
      // memoria: price.service la lee de forma síncrona en cada cálculo.
      await refreshConfig();

      // Lo que las cajeras confirmaron al recibir desde el teléfono (Consultas).
      iniciarRecepcionesPedidas();

      app.listen(PORT, () => {
        console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
        console.log("📦 Backend POS-Panchita (TypeORM) :: Listo");
        console.log("🖨️  Módulo de Impresión (CUPS) :: Activo");
      });
    }
  } catch (error) {
    console.error("❌ Error fatal al iniciar:", error);
    process.exit(1);
  }
};

startServer();