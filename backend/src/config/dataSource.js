import { DataSource } from "typeorm";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const AppDataSource = new DataSource({
  type: "postgres",
  url: process.env.DATABASE_URL,
  synchronize: false, // ¡CRÍTICO! No tocar el esquema de BD automáticamente
  // SQL_LOG=0 apaga el log sin tener que mentir sobre NODE_ENV. Los scripts
  // de verificacion escupen cientos de sentencias por corrida: 52.000
  // caracteres de ruido contra 1.900 de resultado.
  logging: process.env.NODE_ENV === "development" && process.env.SQL_LOG !== "0",
  entities: [
    path.join(__dirname, "../entities/**/*.entity.js"),
  ],
  subscribers: [],
  migrations: [],
});

export const initializeDB = async () => {
  try {
    await AppDataSource.initialize();
    console.log("✅ Conexión a Base de Datos establecida con TypeORM");
  } catch (error) {
    console.error("❌ Error conectando a la Base de Datos:", error);
    process.exit(1);
  }
};