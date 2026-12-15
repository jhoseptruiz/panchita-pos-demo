import request from "supertest";
import { app } from "../../src/server.js";
import { generateTestToken } from "../helpers/auth.helper.js";
import { AppDataSource } from "../../src/config/dataSource.js";
import { Supplier } from "../../src/entities/supplier.entity.js";

describe("Supplier API", () => {
    let token;
    let createdSupplierId;

    beforeAll(async () => {
        token = await generateTestToken();
    });

    afterAll(async () => {
        if (createdSupplierId) {
            const repo = AppDataSource.getRepository(Supplier);
            await repo.delete(createdSupplierId);
        }
    });

    it("should fetch all suppliers", async () => {
        const res = await request(app)
            .get("/api/suppliers")
            .set("Authorization", `Bearer ${token}`);

        expect(res.statusCode).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);

        if (res.body.length > 0) {
            expect(res.body[0]).toHaveProperty('contactPerson'); // camelCase check
        }
    });

    it("should create a new supplier", async () => {
        const payload = {
            name: "Jest Test Supplier",
            contactPerson: "Test Contact",
            phone: "123456789",
            email: "test@supplier.com"
        };

        const res = await request(app)
            .post("/api/suppliers")
            .set("Authorization", `Bearer ${token}`)
            .send(payload);

        expect(res.statusCode).toBe(201); // Assuming 201 Created or 200
        expect(res.body.name).toBe(payload.name);
        expect(res.body.contactPerson).toBe(payload.contactPerson);

        createdSupplierId = res.body.id;
    });

    it("should delete the supplier", async () => {
        const res = await request(app)
            .delete(`/api/suppliers/${createdSupplierId}`)
            .set("Authorization", `Bearer ${token}`);

        expect(res.statusCode).toBe(200);
        createdSupplierId = null;
    });
});
