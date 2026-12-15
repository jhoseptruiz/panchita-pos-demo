import { EntitySchema } from "typeorm";

export const ActionLog = new EntitySchema({
  name: "ActionLog",
  tableName: "action_logs",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    employeeName: {
      type: "varchar",
      name: "employee_name",
      nullable: true,
    },
    actionType: {
      type: "varchar",
      name: "action_type",
      length: 100,
      nullable: false,
    },
    details: {
      type: "text",
      nullable: true,
    },
    createdAt: {
      type: "timestamptz",
      name: "created_at",
      createDate: true,
    },
  },
  relations: {
    employee: {
      type: "many-to-one",
      target: "Employee",
      joinColumn: { name: "employee_id" },
      nullable: true,
      onDelete: "SET NULL",
    },
  },
});