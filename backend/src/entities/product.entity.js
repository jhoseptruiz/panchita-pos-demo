import { EntitySchema } from "typeorm";

export const Product = new EntitySchema({
  name: "Product",
  tableName: "products", // Coincide con tu DB actual
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    name: {
      type: "varchar",
      nullable: false,
    },
    code: {
      type: "varchar",
      nullable: true,
      unique: true,
    },
    category: {
      type: "varchar",
      nullable: false,
    },
    costPrice: { // Mapeo: cost_price -> costPrice
      type: "decimal",
      name: "cost_price",
      precision: 10,
      scale: 2,
      // NULL = costo desconocido. No se despeja del precio: ver product.service.js
      nullable: true,
      // OJO: parseFloat(null) devuelve NaN, no null. Sin esta guarda un costo
      // ausente entra como NaN, se propaga por toda la aritmetica en silencio
      // (NaN * 5 = NaN) y termina persistido en movimientos y ordenes de compra.
      transformer: {
        to: (value) => (value === '' || value === undefined ? null : value),
        from: (value) => (value === null || value === undefined ? null : parseFloat(value))
      }
    },
    costSource: { // De donde vino el costo: estimado | factura | manual | receta | na
      type: "varchar",
      name: "cost_source",
      length: 10,
      nullable: true,
    },
    sellingPrice: { // Mapeo: selling_price -> sellingPrice
      type: "decimal",
      name: "selling_price",
      precision: 10,
      scale: 2,
      nullable: false,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    stock: {
      type: "decimal",
      precision: 10,
      scale: 3,
      default: 0,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    soldByWeight: { // Mapeo: sold_by_weight -> soldByWeight
      type: "boolean",
      name: "sold_by_weight",
      default: false,
    },
    isActive: { // Mapeo: is_active -> isActive
      type: "boolean",
      name: "is_active",
      default: true,
    },
    productType: {
      type: "varchar",
      name: "product_type",
      default: "reventa",
      length: 50,
    },
    migratedFromOpId: {
      type: "uuid",
      name: "migrated_from_op_id",
      nullable: true,
    },
    // Preferimos usar 'expiryDate' en el código, mapeado a tu columna existente
    expiryDate: {
      type: "date",
      name: "fecha_vencimiento",
      nullable: true,
    },
    safetyStock: {
      type: "decimal",
      name: "safety_stock",
      precision: 10,
      scale: 2,
      default: 5,
      transformer: { to: (value) => value, from: (value) => parseFloat(value) }
    },
    createdAt: {
      type: "timestamptz",
      name: "created_at",
      createDate: true,
    },
    updatedAt: {
      type: "timestamptz",
      name: "updated_at",
      updateDate: true,
    },
  },
  relations: {
    supplier: {
      type: "many-to-one",
      target: "Supplier", // Referencia a la entidad Supplier que creamos antes
      joinColumn: { name: "supplier_id" },
      nullable: true,
      onDelete: "SET NULL",
    },
    categoryRef: {
      type: "many-to-one",
      target: "Category",
      joinColumn: { name: "category_id" },
      nullable: true,
      onDelete: "SET NULL",
    },
    recipe: {
      type: "one-to-one",
      target: "Recipe",
      inverseSide: "product",
      nullable: true,
      cascade: true, // Allow saving recipe when saving product
    },
    variants: {
      type: "one-to-many",
      target: "ProductVariant",
      inverseSide: "product",
      cascade: true,
    },
  },
});