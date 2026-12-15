import { EntitySchema } from "typeorm";

export const CashSession = new EntitySchema({
  name: "CashSession",
  tableName: "cash_sessions",
  columns: {
    id: { primary: true, type: "uuid", generated: "uuid" },
    startAmount: { type: "decimal", name: "start_amount", precision: 10, scale: 2, nullable: false },
    currentBalance: { type: "decimal", name: "current_balance", precision: 10, scale: 2, nullable: false },
    startTime: { type: "timestamptz", name: "start_time", createDate: true },
    endTime: { type: "timestamptz", name: "end_time", nullable: true },
    isActive: { type: "boolean", name: "is_active", default: true },
    closingCashCount: { type: "decimal", name: "closing_cash_count", precision: 10, scale: 2, nullable: true },
    difference: { type: "decimal", precision: 10, scale: 2, nullable: true },
    closingSummary: { type: "jsonb", name: "closing_summary", nullable: true }
  },
  relations: {
    employee: {
      type: "many-to-one",
      target: "Employee",
      joinColumn: { name: "employee_id" },
      nullable: false,
    }
  }
});