# Scripts de Base de Datos

Esta carpeta contiene scripts SQL y utilidades para gestionar la base de datos del sistema POS Panchita.

## Estructura

### Migraciones SQL (Archivos .sql)
Scripts para aplicar cambios en el esquema de la base de datos:

- `data_base.sql` - Schema inicial completo
- `migration_v2_local.sql` - Migración versión 2
- `migration_v3.sql` - Migración versión 3
- `migration_v4.sql` - Migración versión 4
- `migration_v5.sql` - Consolidado de estado de pagos, recetas y parámetros logísticos

### Scripts de Utilidad

- `DANGER_sync_db.js` - ⚠️ **PELIGROSO** - Sincroniza schema automáticamente (solo desarrollo)

---

## Cómo Aplicar Migraciones

### En Desarrollo
```bash
# Desde la raíz del proyecto
psql postgresql://postgres:panchita@localhost:5432/pos_panchita -f DB/nombre_archivo.sql
```

### En Producción
```bash
# SIEMPRE hacer backup primero
pg_dump -U postgres pos_panchita > backup_$(date +%Y%m%d).sql

# Aplicar migración
psql -U postgres -d pos_panchita -f DB/nombre_archivo.sql
```

---

## ⚠️ Advertencias Importantes

### DANGER_sync_db.js
Este script usa `synchronize: true` de TypeORM que **puede destruir datos** al recrear tablas automáticamente.

**NUNCA ejecutar en producción.**

Solo usar en desarrollo local cuando:
- Estás creando el schema desde cero
- Sabes exactamente qué cambios hará
- Tienes backup de tus datos

---

## Orden de Ejecución (Setup Inicial)

1. `data_base.sql` - Schema base
2. `migration_v2_local.sql`
3. `migration_v3.sql`
4. `migration_v4.sql`
5. `migration_v5.sql`

---

## Historial de Migraciones

| Fecha | Archivo | Descripción |
|-------|---------|-------------|
| 2026-02-23 | `migration_v5.sql` | Agrega seguimiento de pagos, simplifica estados OC, soporte de recetas y lógica de replenishment (stocks). |
| - | `migration_v4.sql` | Migración v4 |
| - | `migration_v3.sql` | Migración v3 |
| - | `migration_v2_local.sql` | Migración v2 |
| - | `data_base.sql` | Schema inicial |
