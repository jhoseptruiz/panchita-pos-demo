import { AppDataSource } from "./src/config/dataSource.js";

async function sync() {
    try {
        await AppDataSource.initialize();
        await AppDataSource.synchronize(); // This creates the tables!
        console.log("Database synchronized successfully!");
        process.exit(0);
    } catch (err) {
        console.error("Error synchronizing database:", err);
        process.exit(1);
    }
}

sync();
