import { EntitySchema } from "typeorm";

export const SaleItem = new EntitySchema({
  name: "SaleItem",
  tableName: "sale_items",
  columns: {
    id: {
      primary: true,
      type: "uuid",
      generated: "uuid",
    },
    quantity: {
      type: "decimal",
      precision: 10,
      scale: 3,
      nullable: false,
    },
    priceAtSale: {
      type: "decimal",
      name: "price_at_sale",
      precision: 10,
      scale: 2,
      nullable: false,
    },
    subtotal: {
      type: "decimal",
      precision: 10,
      scale: 2,
      readonly: true,
    },
    costAtSale: { // Costo unitario CONGELADO al momento de vender.
                  // Sin esto, un reporte de margen recalcula con el costo de hoy
                  // y miente sobre lo que pasó ayer.
      type: "decimal",
      name: "cost_at_sale",
      precision: 12,
      scale: 4,
      nullable: true,
      transformer: {
        to: (v) => (v === '' || v === undefined ? null : v),
        from: (v) => (v === null || v === undefined ? null : parseFloat(v))
      }
    },
    costSourceAtSale: { // De donde venia ese costo: los reportes excluyen 'estimado'
      type: "varchar",
      name: "cost_source_at_sale",
      length: 10,
      nullable: true,
    },
    productNameCache: { // Guarda el nombre del producto al momento de la venta
      type: "varchar",
      name: "product_name_cache",
      length: 255,
      nullable: true,
    },
    scannedCode: { // Lo que se escaneó. En una Venta Rápida es lo único que dice
                   // qué se vendió, y de ahí aprende la caja (migration_v15).
      type: "varchar",
      name: "scanned_code",
      length: 14,
      nullable: true,
    }
  },
  relations: {
    sale: {
      type: "many-to-one",
      target: "Sale",
      joinColumn: { name: "sale_id" },
      onDelete: "CASCADE",
    },
    product: {
      type: "many-to-one",
      target: "Product",
      joinColumn: { name: "product_id" },
      nullable: false,
    }
  }
});