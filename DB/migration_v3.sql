-- =====================================================================
-- SCRIPT DE MIGRACIÓN V3: GESTIÓN DE GASTOS
-- Añade tablas para gastos operativos y de personal.
-- Es seguro ejecutar este script en una base de datos con datos existentes.
-- =====================================================================

BEGIN; -- Inicia una transacción para asegurar que todos los cambios se apliquen juntos.

-- MIGRACIÓN 1: AMPLIAR LA TABLA DE EMPLEADOS
-- ---------------------------------------------------------------------
-- Se añaden columnas para información de contacto y salarial.
-- El comando 'IF NOT EXISTS' previene errores si la columna ya existe.

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS hire_date DATE;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS base_salary DECIMAL(10, 2) DEFAULT 0;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS address TEXT;


-- MIGRACIÓN 2: CREAR TABLA PARA REGISTRO DE PAGOS (NÓMINA)
-- ---------------------------------------------------------------------
-- Esta tabla guardará un historial de todos los pagos a empleados (sueldos, bonos, etc.).

CREATE TABLE IF NOT EXISTS public.payroll_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    pay_date DATE NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    payment_type VARCHAR(50) NOT NULL CHECK (payment_type IN ('sueldo', 'bono', 'anticipo', 'finiquito', 'otro')),
    notes TEXT,
    created_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_employee_pay_date ON public.payroll_logs(employee_id, pay_date);

-- MIGRACIÓN 3: CREAR TABLA PARA GASTOS OPERATIVOS
-- ---------------------------------------------------------------------
-- Esta tabla registrará gastos como luz, agua, arriendo, insumos, etc.

CREATE TABLE IF NOT EXISTS public.utility_expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    description TEXT NOT NULL,
    amount DECIMAL(10, 2) NOT NULL CHECK (amount > 0),
    category VARCHAR(100) NOT NULL CHECK (category IN ('servicios_basicos', 'arriendo', 'impuestos', 'marketing', 'mantencion', 'insumos_oficina', 'otro')),
    expense_date DATE NOT NULL,
    payment_date DATE,
    status VARCHAR(50) DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'pagado')),
    payment_method VARCHAR(50) CHECK (payment_method IN ('efectivo', 'transferencia', 'tarjeta_empresa')),
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_utility_expenses_date_category ON public.utility_expenses(expense_date, category);

BEGIN;

-- Se añade la columna para definir la frecuencia de pago de cada empleado.
-- El CHECK constraint asegura que solo se puedan usar los valores definidos.
ALTER TABLE public.employees 
ADD COLUMN IF NOT EXISTS payment_frequency VARCHAR(50) 
DEFAULT 'diario' 
NOT NULL 
CHECK (payment_frequency IN ('diario', 'semanal', 'mensual'));

COMMIT; -- Finaliza la transacción, aplicando todos los cambios.

-- =====================================================================
-- MIGRACIÓN V3 COMPLETADA
-- =====================================================================
