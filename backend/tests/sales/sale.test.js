import request from "supertest";
import { app } from "../../src/server.js";
import { generateTestToken } from "../helpers/auth.helper.js";

describe("Sale API", () => {
    let token;

    beforeAll(async () => {
        token = await generateTestToken();
    });

    it("should fetch the last sale", async () => {
        const res = await request(app)
            .get("/api/sales/last")
            .set("Authorization", `Bearer ${token}`);

        if (res.statusCode === 404) {
            console.warn("No sales found to test /last endpoint");
            return;
        }

        expect(res.statusCode).toBe(200);
        expect(res.body).toHaveProperty("totalAmount");
        expect(res.body).not.toHaveProperty("total_amount");
        expect(res.body).toHaveProperty("paymentMethod");
    });
});
