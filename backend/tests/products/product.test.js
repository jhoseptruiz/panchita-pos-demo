import request from "supertest";
import { app } from "../../src/server.js";
import { generateTestToken } from "../helpers/auth.helper.js";
import { AppDataSource } from "../../src/config/dataSource.js";
import { Product } from "../../src/entities/product.entity.js";

describe("Product API", () => {
    let token;
    let createdProductId;

    beforeAll(async () => {
        token = await generateTestToken();
    });

    afterAll(async () => {
        // Limpieza final por si falla el delete
        if (createdProductId) {
            const repo = AppDataSource.getRepository(Product);
            await repo.delete(createdProductId);
        }
    });

    it("should return 401 if no token provided", async () => {
        const res = await request(app).get("/api/products");
        expect(res.statusCode).toBe(401);
    });

    it("should fetch all products with valid token", async () => {
        const res = await request(app)
            .get("/api/products")
            .set("Authorization", `Bearer ${token}`);

        expect(res.statusCode).toBe(200);

        // El controlador devuelve un array plano si no hay paginación
        let products = res.body;
        if (res.body.products) products = res.body.products;

        expect(Array.isArray(products)).toBe(true);

        // Verificar camelCase
        if (products.length > 0) {
            const product = products[0];
            expect(product).toHaveProperty('costPrice');
            expect(product).not.toHaveProperty('cost_price');
        }
    });

    it("should create a new product", async () => {
        const payload = {
            name: "Jest Test Product",
            category: "Otros",
            costPrice: 500,
            sellingPrice: 1000,
            stock: 10,
            soldByWeight: false
        };

        const res = await request(app)
            .post("/api/products")
            .set("Authorization", `Bearer ${token}`)
            .send(payload);

        expect(res.statusCode).toBe(201);
        expect(res.body).toHaveProperty("id");
        expect(res.body.name).toBe(payload.name);
        expect(res.body.costPrice).toBe(500);

        createdProductId = res.body.id;
        console.log("TEST: Created Product ID:", createdProductId);
    });

    it("should update the created product", async () => {
        const payload = {
            name: "Jest Test Product Updated",
            sellingPrice: 1500
        };

        const res = await request(app)
            .put(`/api/products/${createdProductId}`)
            .set("Authorization", `Bearer ${token}`)
            .send(payload);

        expect(res.statusCode).toBe(200);
        expect(res.body.name).toBe(payload.name);
        expect(res.body.sellingPrice).toBe(1500);
    });

    it("should toggle the product status (Soft Delete)", async () => {
        // 1. Desactivar
        const res = await request(app)
            .patch(`/api/products/${createdProductId}/toggle`)
            .set("Authorization", `Bearer ${token}`);

        expect(res.statusCode).toBe(200);
        expect(res.body.isActive).toBe(false);

        // 2. Verificar que no aparece en lista default (solo activos)
        const check = await request(app)
            .get("/api/products")
            .set("Authorization", `Bearer ${token}`);

        // El producto no debería estar en la lista predeterminada (que filtra isActive=true)
        const found = check.body.products ? check.body.products.find(p => p.id === createdProductId)
            : check.body.find(p => p.id === createdProductId);
        expect(found).toBeUndefined();
    });
});
