--
-- PostgreSQL database dump
--

\restrict RU4keBJV4EgLbhUcqc1HtoPrhbl1zX53w0CGn5NAkFF17LR1owVBpnIVenOL4EN

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: unaccent; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;


--
-- Name: EXTENSION unaccent; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION unaccent IS 'text search dictionary that removes accents';


--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: avisar_cambio(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.avisar_cambio() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM filas) THEN
        PERFORM pg_notify('cambios', TG_TABLE_NAME);
    END IF;
    RETURN NULL;
END $$;


--
-- Name: FUNCTION avisar_cambio(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.avisar_cambio() IS 'D1: pg_notify(''cambios'', tabla) una vez por sentencia que tocó filas. Lo escuchan Consultas y la caja.';


--
-- Name: avisar_pedido_consultas(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.avisar_pedido_consultas() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.origen = 'consultas' THEN
        PERFORM pg_notify('pedidos', NEW.id::text);
    END IF;
    RETURN NEW;
END $$;


--
-- Name: avisar_recepcion_pedida(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.avisar_recepcion_pedida() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM pg_notify('recepciones', NEW.id::text);
    RETURN NEW;
END $$;


--
-- Name: buscar_producto_por_codigo(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.buscar_producto_por_codigo(p_codigo text) RETURNS TABLE(producto uuid, tipo text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_codigo    text := btrim(coalesce(p_codigo, ''));
    v_variantes text[];
    v_id        uuid;
    v_alias     uuid[];
BEGIN
    IF v_codigo = '' THEN RETURN; END IF;
    v_variantes := array_remove(ARRAY[
        v_codigo,
        CASE WHEN length(v_codigo) = 13 AND left(v_codigo, 1) = '0' THEN substr(v_codigo, 2) END,
        CASE WHEN length(v_codigo) = 12 THEN '0' || v_codigo END
    ], NULL);

    -- En el orden de las variantes: el código tal como llegó gana.
    SELECT p.id INTO v_id
      FROM products p
      JOIN unnest(v_variantes) WITH ORDINALITY AS v(codigo, orden) ON v.codigo = p.code
     WHERE p.is_active
     ORDER BY v.orden, p.created_at
     LIMIT 1;
    IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, 'activo'::text;
        RETURN;
    END IF;

    SELECT array_agg(DISTINCT p.id) INTO v_alias
      FROM supplier_product_codes spc
      JOIN products p ON p.id = spc.product_id
     WHERE spc.ean13 = v_codigo AND spc.pack_factor = 1 AND p.is_active;
    IF cardinality(v_alias) = 1 THEN
        RETURN QUERY SELECT v_alias[1], 'alias'::text;
        RETURN;
    END IF;

    SELECT p.id INTO v_id
      FROM products p
     WHERE p.code = ANY (v_variantes) AND NOT p.is_active AND p.name <> 'VENTA RÁPIDA'
     ORDER BY p.created_at DESC
     LIMIT 1;
    IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, 'pendiente'::text;
    END IF;
END $$;


--
-- Name: clasificar_proveedor(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clasificar_proveedor(p_supplier uuid, p_tipo text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE n int;
BEGIN
    IF p_tipo IS NULL OR p_tipo NOT IN ('mercaderia', 'mes', 'inversion', 'personal') THEN
        RAISE EXCEPTION 'Tipo de proveedor no válido: %', p_tipo USING ERRCODE = '22023';
    END IF;
    UPDATE suppliers
       SET tipo_compra = CASE WHEN p_tipo = 'mercaderia' THEN 'gondola' ELSE 'gasto' END,
           gasto_tipo  = CASE WHEN p_tipo = 'mercaderia' THEN NULL ELSE p_tipo END
     WHERE id = p_supplier AND tipo_compra IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n > 0;
END $$;


--
-- Name: FUNCTION clasificar_proveedor(p_supplier uuid, p_tipo text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.clasificar_proveedor(p_supplier uuid, p_tipo text) IS 'G2: la dueña clasifica un proveedor sin tipo desde Consultas: mercaderia, mes, inversion o personal.';


--
-- Name: fijar_precio(uuid, numeric, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fijar_precio(p_producto uuid, p_precio numeric, p_empleado uuid DEFAULT NULL::uuid, p_etiquetado boolean DEFAULT false) RETURNS TABLE(precio_anterior numeric, precio_nuevo numeric, bajo_costo boolean, cambio uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_precio  numeric;
    v_costo   numeric;
    v_fuente  text;
    v_ref     numeric;
    v_nueva   numeric;
    v_tasa    numeric;
    v_cambio  uuid;
BEGIN
    IF p_precio IS NULL OR p_precio <= 0 THEN
        RAISE EXCEPTION 'fijar_precio: el precio tiene que ser mayor que cero' USING ERRCODE = '22023';
    END IF;

    SELECT p.selling_price, p.cost_price, p.cost_source, p.costo_ref
      INTO v_precio, v_costo, v_fuente, v_ref
      FROM products p WHERE p.id = p_producto FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'fijar_precio: no existe el producto %', p_producto USING ERRCODE = 'P0002';
    END IF;
    v_precio := coalesce(v_precio, 0);

    SELECT coalesce((SELECT value::numeric FROM settings WHERE key = 'tax_rate'), 19) / 100 INTO v_tasa;

    -- El mismo precio: no hay nada que cambiar ni etiqueta que poner, salvo
    -- que se esté confirmando la etiqueta frente a la góndola.
    IF p_precio = v_precio THEN
        IF p_etiquetado THEN
            UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
             WHERE product_id = p_producto AND etiquetado_at IS NULL;
        END IF;
        RETURN QUERY SELECT v_precio, p_precio,
            coalesce(v_fuente = 'factura' AND v_costo > 0 AND p_precio / (1 + v_tasa) < v_costo, false), NULL::uuid;
        RETURN;
    END IF;

    v_nueva := CASE WHEN v_fuente = 'factura' AND v_costo > 0 THEN v_costo END;
    UPDATE products SET selling_price = p_precio, costo_ref = v_nueva WHERE id = p_producto;

    IF p_etiquetado THEN
        UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
         WHERE product_id = p_producto AND etiquetado_at IS NULL;
    END IF;
    INSERT INTO cambios_precio (product_id, precio_anterior, precio_nuevo, costo_anterior, costo_nuevo,
                                etiquetado_at, etiquetado_por)
    VALUES (p_producto, v_precio, p_precio, v_ref, v_nueva,
            CASE WHEN p_etiquetado THEN now() END, CASE WHEN p_etiquetado THEN p_empleado END)
    RETURNING id INTO v_cambio;

    RETURN QUERY SELECT v_precio, p_precio,
        coalesce(v_fuente = 'factura' AND v_costo > 0 AND p_precio / (1 + v_tasa) < v_costo, false), v_cambio;
END $$;


--
-- Name: fijar_stock(uuid, numeric, text, date, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fijar_stock(p_producto uuid, p_nuevo numeric, p_motivo text, p_vence date DEFAULT NULL::date, p_empleado uuid DEFAULT NULL::uuid, p_referencia uuid DEFAULT NULL::uuid) RETURNS TABLE(stock_anterior numeric, stock_nuevo numeric, movimiento uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_antes numeric;
    v_peso  boolean;
    v_mov   uuid;
BEGIN
    IF p_motivo NOT IN ('conteo', 'ajuste') THEN
        RAISE EXCEPTION 'fijar_stock: motivo % no válido', p_motivo USING ERRCODE = '22023';
    END IF;
    IF p_nuevo IS NULL OR p_nuevo < 0 THEN
        RAISE EXCEPTION 'fijar_stock: el stock no puede ser negativo' USING ERRCODE = '22023';
    END IF;

    SELECT p.stock, p.sold_by_weight INTO v_antes, v_peso
      FROM products p WHERE p.id = p_producto FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'fijar_stock: no existe el producto %', p_producto USING ERRCODE = 'P0002';
    END IF;
    IF NOT coalesce(v_peso, false) AND p_nuevo <> trunc(p_nuevo) THEN
        RAISE EXCEPTION 'fijar_stock: las unidades van sin decimales' USING ERRCODE = '22023';
    END IF;
    v_antes := coalesce(v_antes, 0);

    UPDATE products
       SET stock = p_nuevo,
           fecha_vencimiento = coalesce(p_vence, fecha_vencimiento)
     WHERE id = p_producto;

    IF p_motivo = 'conteo' OR p_nuevo <> v_antes THEN
        INSERT INTO stock_movements (product_id, quantity_change, reason, reference_id, employee_id,
                                     notes, old_stock, new_stock)
        VALUES (p_producto, p_nuevo - v_antes, p_motivo, p_referencia, p_empleado,
                CASE p_motivo WHEN 'conteo' THEN 'Conteo' ELSE 'Ajuste desde la ficha del producto' END,
                v_antes, p_nuevo)
        RETURNING id INTO v_mov;
    END IF;

    RETURN QUERY SELECT v_antes, p_nuevo, v_mov;
END $$;


--
-- Name: get_sale_items_with_name(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_sale_items_with_name(sale_uuid uuid) RETURNS TABLE(id uuid, sale_id uuid, product_id uuid, quantity numeric, price_at_sale numeric, subtotal numeric, product_name_cache character varying, created_at timestamp with time zone, product_name text)
    LANGUAGE plpgsql
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        si.id,
        si.sale_id,
        si.product_id,
        si.quantity,
        si.price_at_sale,
        si.subtotal,
        si.product_name_cache,
        si.created_at,
        -- Lógica condicional: Usa el nombre cacheado si existe, si no, busca el nombre del producto.
        COALESCE(si.product_name_cache, p.name) AS final_product_name
    FROM public.sale_items si
    LEFT JOIN public.products p ON si.product_id = p.id
    WHERE si.sale_id = sale_uuid;
END;
$$;


--
-- Name: marcar_etiqueta(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.marcar_etiqueta(p_producto uuid, p_empleado uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_n integer;
BEGIN
    UPDATE cambios_precio SET etiquetado_at = now(), etiquetado_por = p_empleado
     WHERE product_id = p_producto AND etiquetado_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END $$;


--
-- Name: notify_table_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_table_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    payload_json text;
BEGIN
    -- Construct a simple JSON payload containing only essential metadata
    -- to keep the payload size well below the 8000 byte limit of NOTIFY.
    
    -- We assume standard tables with an 'id' primary key for this generic trigger.
    IF TG_OP = 'DELETE' THEN
        payload_json = json_build_object(
            'table', TG_TABLE_NAME,
            'action', TG_OP,
            'id', OLD.id
        )::text;
    ELSE
        payload_json = json_build_object(
            'table', TG_TABLE_NAME,
            'action', TG_OP,
            'id', NEW.id
        )::text;
    END IF;

    -- Broadcast the notification to the 'db_notifications' channel
    PERFORM pg_notify('db_notifications', payload_json);

    -- Return the updated row (important for BEFORE/AFTER triggers)
    RETURN NEW;
END;
$$;


--
-- Name: proveedor_por_clasificar(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.proveedor_por_clasificar(p_supplier uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT EXISTS (SELECT 1 FROM v_proveedores_por_clasificar WHERE id = p_supplier)
$$;


--
-- Name: trigger_set_timestamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.trigger_set_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: action_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.action_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid,
    employee_name character varying(255),
    action_type character varying(100) NOT NULL,
    details text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: cambios_precio; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cambios_precio (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    precio_anterior numeric(10,2) NOT NULL,
    precio_nuevo numeric(10,2) NOT NULL,
    costo_anterior numeric(12,4),
    costo_nuevo numeric(12,4),
    dte_document_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    etiquetado_at timestamp with time zone,
    etiquetado_por uuid
);


--
-- Name: cash_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    start_amount numeric(10,2) NOT NULL,
    current_balance numeric(10,2) NOT NULL,
    start_time timestamp with time zone DEFAULT now(),
    end_time timestamp with time zone,
    employee_id uuid NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    closing_cash_count numeric(10,2),
    difference numeric(10,2),
    closing_summary jsonb
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    behavior character varying(50) DEFAULT 'standalone'::character varying,
    is_active boolean DEFAULT true,
    margin_pct numeric(5,2),
    price_mode character varying(10) DEFAULT 'auto'::character varying NOT NULL
);


--
-- Name: COLUMN categories.margin_pct; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.categories.margin_pct IS 'Margen en % sobre el costo neto. NULL = usa default_margin_pct de settings.';


--
-- Name: COLUMN categories.price_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.categories.price_mode IS 'auto = precio calculado con el margen | manual = respeta el precio sugerido del proveedor.';


--
-- Name: codigos_aprendidos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.codigos_aprendidos (
    code character varying(14) NOT NULL,
    product_id uuid,
    evento character varying(10) NOT NULL,
    soltado_de uuid,
    precio numeric(10,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT codigos_aprendidos_evento_check CHECK (((evento)::text = ANY ((ARRAY['activado'::character varying, 'creado'::character varying, 'soltado'::character varying])::text[])))
);


--
-- Name: codigos_off; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.codigos_off (
    codigo text NOT NULL,
    encontrado boolean NOT NULL,
    nombre text,
    marca text,
    cantidad text,
    consultado_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE codigos_off; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.codigos_off IS 'G7: lo que respondió Open Food Facts por código de barras (nombre, marca, tamaño). ODbL: se cita la fuente.';


--
-- Name: composition_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.composition_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    base_category_id uuid NOT NULL,
    allowed_category_id uuid NOT NULL,
    min_items integer DEFAULT 0,
    max_items integer DEFAULT 1,
    is_active boolean DEFAULT true
);


--
-- Name: consultas_sesiones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consultas_sesiones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash bytea NOT NULL,
    employee_id uuid NOT NULL,
    creada_at timestamp with time zone DEFAULT now() NOT NULL,
    vista_at timestamp with time zone DEFAULT now() NOT NULL,
    expira_at timestamp with time zone NOT NULL,
    revocada_at timestamp with time zone,
    debe_cambiar_clave boolean DEFAULT false NOT NULL,
    agente text
);


--
-- Name: TABLE consultas_sesiones; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.consultas_sesiones IS 'Sesiones de Consultas (la app del teléfono). token_hash = SHA-256 del valor de la cookie. La dueña: 30 días que se renuevan al usarla; una cajera: 14 h.';


--
-- Name: conteo_lineas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conteo_lineas (
    id uuid NOT NULL,
    conteo_id uuid NOT NULL,
    product_id uuid NOT NULL,
    sistema numeric(10,3) NOT NULL,
    contado numeric(10,3) NOT NULL,
    vence date,
    movimiento_id uuid,
    contado_por uuid,
    contado_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conteo_lineas_contado_check CHECK ((contado >= (0)::numeric))
);


--
-- Name: conteos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conteos (
    id uuid NOT NULL,
    sector text NOT NULL,
    empezado_por uuid,
    empezado_at timestamp with time zone DEFAULT now() NOT NULL,
    terminado_por uuid,
    terminado_at timestamp with time zone
);


--
-- Name: customer_order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    description text NOT NULL,
    quantity numeric(10,3) NOT NULL,
    unit_price numeric(10,2) NOT NULL,
    subtotal numeric(10,2) GENERATED ALWAYS AS ((quantity * unit_price)) STORED,
    group_id uuid,
    product_variant_id uuid,
    role character varying(50),
    product_name_snapshot character varying(255),
    variant_name_snapshot character varying(255),
    category_behavior_snapshot character varying(50),
    CONSTRAINT customer_order_items_quantity_check CHECK ((quantity > (0)::numeric))
);


--
-- Name: customer_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_name character varying(255) NOT NULL,
    customer_phone character varying(50),
    order_date timestamp with time zone DEFAULT now(),
    delivery_date timestamp with time zone NOT NULL,
    total_amount numeric(10,2) NOT NULL,
    down_payment numeric(10,2) DEFAULT 0,
    status character varying(50) DEFAULT 'pendiente'::character varying NOT NULL,
    notes text,
    motive text,
    employee_id uuid,
    down_payment_method character varying(50),
    final_payment_method character varying(50),
    final_sale_id uuid,
    listo_at timestamp with time zone,
    listo_por uuid,
    origen text DEFAULT 'caja'::text NOT NULL,
    ticket_impreso_at timestamp with time zone,
    abono_efectivo numeric(10,2) DEFAULT 0 NOT NULL,
    CONSTRAINT customer_orders_origen_valido CHECK ((origen = ANY (ARRAY['caja'::text, 'consultas'::text]))),
    CONSTRAINT customer_orders_status_check CHECK (((status)::text = ANY ((ARRAY['pendiente'::character varying, 'en_preparacion'::character varying, 'listo_para_entrega'::character varying, 'completado'::character varying, 'cancelado'::character varying])::text[])))
);


--
-- Name: COLUMN customer_orders.abono_efectivo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.customer_orders.abono_efectivo IS 'Parte del abono que entró en efectivo a la caja (lo que se devuelve si el pedido se elimina).';


--
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    first_name character varying(150) NOT NULL,
    last_name character varying(150),
    email character varying(255),
    phone character varying(50),
    rut character varying(20),
    address text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: dte_document_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dte_document_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dte_document_id uuid NOT NULL,
    line_no smallint NOT NULL,
    supplier_code character varying(100),
    code_type character varying(20),
    ean13 character varying(13),
    name character varying(255) NOT NULL,
    description text,
    quantity numeric(12,3) NOT NULL,
    unit character varying(20),
    unit_price numeric(12,4) NOT NULL,
    discount_amount numeric(12,2) DEFAULT 0,
    line_amount numeric(12,2),
    other_tax_code smallint,
    other_tax_rate numeric(5,2),
    other_tax_amount numeric(12,2) DEFAULT 0,
    suggested_price numeric(12,2),
    pack_factor numeric(10,3) DEFAULT 1 NOT NULL,
    unit_cost_final numeric(12,4),
    product_id uuid,
    match_method character varying(12),
    status character varying(20) DEFAULT 'pendiente'::character varying NOT NULL,
    line_class character varying(16) DEFAULT 'producto'::character varying NOT NULL,
    quantity_received numeric(12,3),
    CONSTRAINT dte_lines_clase_valida CHECK (((line_class)::text = ANY ((ARRAY['producto'::character varying, 'cargo'::character varying, 'ajuste'::character varying, 'sin_nombre'::character varying, 'gasto'::character varying])::text[])))
);


--
-- Name: COLUMN dte_document_lines.line_class; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.dte_document_lines.line_class IS 'Qué es la línea: producto | cargo (flete) | ajuste (redondeo) | sin_nombre. Sólo producto entra a stock. Patrones en backend/src/utils/dteLinea.util.js.';


--
-- Name: COLUMN dte_document_lines.quantity_received; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.dte_document_lines.quantity_received IS 'Lo que la cajera confirmó que llegó. NULL = llegó todo. Si es menos que quantity, la diferencia se le reclama al proveedor.';


--
-- Name: dte_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dte_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    doc_type smallint NOT NULL,
    folio bigint NOT NULL,
    issuer_rut character varying(12) NOT NULL,
    issuer_name character varying(255),
    supplier_id uuid,
    issue_date date NOT NULL,
    ingested_at timestamp with time zone DEFAULT now(),
    exempt_amount numeric(12,2) DEFAULT 0,
    net_amount numeric(12,2) DEFAULT 0,
    tax_amount numeric(12,2) DEFAULT 0,
    other_tax_amount numeric(12,2) DEFAULT 0,
    total_amount numeric(12,2) DEFAULT 0,
    kind character varying(12) DEFAULT 'mercaderia'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pendiente'::character varying NOT NULL,
    ref_doc_type smallint,
    ref_folio bigint,
    ref_code smallint,
    consolidated_by_id uuid,
    purchase_order_id uuid,
    source_file character varying(255),
    raw_xml text
);


--
-- Name: TABLE dte_documents; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.dte_documents IS 'Documentos tributarios electrónicos recibidos del SII. Único por (RUT emisor, tipo, folio) para que reingerir el mismo XML no duplique nada.';


--
-- Name: COLUMN dte_documents.purchase_order_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.dte_documents.purchase_order_id IS 'El pedido que este documento ayuda a cubrir. Va de este lado porque un pedido recibe varios documentos: el proveedor entrega con guía y factura despues (caso Pezo, 247 documentos).';


--
-- Name: employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    first_name character varying(150) NOT NULL,
    last_name character varying(150),
    rut character varying(20) NOT NULL,
    barcode character varying(255),
    role character varying(50) NOT NULL,
    password_hash character varying(255) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    hire_date date,
    base_salary numeric(10,2) DEFAULT 0,
    phone character varying(50),
    address text,
    payment_frequency character varying(50) DEFAULT 'diario'::character varying NOT NULL,
    CONSTRAINT employees_payment_frequency_check CHECK (((payment_frequency)::text = ANY ((ARRAY['diario'::character varying, 'semanal'::character varying, 'mensual'::character varying])::text[]))),
    CONSTRAINT employees_role_check CHECK (((role)::text = ANY ((ARRAY['admin'::character varying, 'cajero'::character varying])::text[])))
);


--
-- Name: gastos_sin_factura; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gastos_sin_factura (
    id uuid NOT NULL,
    fecha date NOT NULL,
    concepto text NOT NULL,
    detalle text,
    monto integer NOT NULL,
    creado_por uuid,
    creado_at timestamp with time zone DEFAULT now() NOT NULL,
    anulado_at timestamp with time zone,
    anulado_por uuid,
    CONSTRAINT gastos_sin_factura_check CHECK (((concepto <> 'otro'::text) OR (detalle IS NOT NULL))),
    CONSTRAINT gastos_sin_factura_concepto_check CHECK ((concepto = ANY (ARRAY['panadero'::text, 'casa'::text, 'otro'::text]))),
    CONSTRAINT gastos_sin_factura_monto_check CHECK ((monto > 0))
);


--
-- Name: incidencias; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.incidencias (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tipo character varying(20) NOT NULL,
    clave text NOT NULL,
    detalle text NOT NULL,
    datos jsonb,
    veces integer DEFAULT 1 NOT NULL,
    creado_at timestamp with time zone DEFAULT now() NOT NULL,
    ultimo_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT incidencias_tipo_check CHECK (((tipo)::text = ANY ((ARRAY['documento_error'::character varying, 'linea_error'::character varying, 'costo_raro'::character varying, 'corrida_error'::character varying, 'nota_credito'::character varying])::text[])))
);


--
-- Name: login_intentos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_intentos (
    id bigint NOT NULL,
    rut character varying(12),
    ip inet,
    ok boolean NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: login_intentos_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.login_intentos_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: login_intentos_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.login_intentos_id_seq OWNED BY public.login_intentos.id;


--
-- Name: migraciones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migraciones (
    version text NOT NULL,
    aplicada_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE migraciones; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.migraciones IS 'Qué migraciones tiene esta base. v19 a v23: la fecha es cuando la v24 las encontró.';


--
-- Name: pago_turno; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pago_turno (
    desde date NOT NULL,
    monto integer NOT NULL,
    creado_por uuid,
    creado_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pago_turno_monto_check CHECK ((monto > 0))
);


--
-- Name: payroll_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    pay_date date NOT NULL,
    amount numeric(10,2) NOT NULL,
    payment_type character varying(50) NOT NULL,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT payroll_logs_payment_type_check CHECK (((payment_type)::text = ANY ((ARRAY['sueldo'::character varying, 'bono'::character varying, 'anticipo'::character varying, 'finiquito'::character varying, 'otro'::character varying])::text[])))
);


--
-- Name: product_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL
);


--
-- Name: product_variants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    variant_name character varying(255) NOT NULL,
    price numeric(10,2) NOT NULL,
    cost_price numeric(10,2),
    is_active boolean DEFAULT true,
    display_order integer DEFAULT 0
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(255) NOT NULL,
    code character varying(100),
    category character varying(100) NOT NULL,
    cost_price numeric(10,2),
    selling_price numeric(10,2) NOT NULL,
    stock numeric(10,3) DEFAULT 0 NOT NULL,
    sold_by_weight boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    supplier_id uuid,
    fecha_vencimiento date,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    safety_stock numeric(10,2) DEFAULT 5,
    product_type character varying(50) DEFAULT 'reventa'::character varying,
    category_id uuid,
    migrated_from_op_id uuid,
    cost_source character varying(10),
    origen character varying(8) DEFAULT 'manual'::character varying NOT NULL,
    pendiente boolean DEFAULT false NOT NULL,
    costo_ref numeric(12,4),
    CONSTRAINT products_origen_valido CHECK (((origen)::text = ANY ((ARRAY['manual'::character varying, 'dte'::character varying, 'caja'::character varying])::text[]))),
    CONSTRAINT products_pendiente_inactivo CHECK ((NOT (pendiente AND is_active))),
    CONSTRAINT products_stock_check CHECK ((stock >= (0)::numeric))
);


--
-- Name: COLUMN products.cost_source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.products.cost_source IS 'Procedencia de cost_price: estimado (despejado del precio con la fórmula) | factura (vino de un DTE) | manual (lo escribió una persona) | receta (calculado desde insumos) | na (centinela Venta Rápida). NULL = costo desconocido.';


--
-- Name: COLUMN products.origen; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.products.origen IS 'manual = lo cargó una persona · dte = lo creó una recepción de factura. La fusión sólo propone contra los manual: unir una factura con un producto que creó otra factura no une nada.';


--
-- Name: COLUMN products.pendiente; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.products.pendiente IS 'Nació de factura y espera a la caja: sin precio hasta 3 ventas al mismo precio. Siempre con is_active = false.';


--
-- Name: COLUMN products.costo_ref; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.products.costo_ref IS 'Costo unitario con que se fijó el precio de venta actual. NULL = no se sabe: la próxima factura lo fija sin mover el precio.';


--
-- Name: purchase_order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity_ordered numeric(10,3) NOT NULL,
    quantity_received numeric(10,3) DEFAULT 0,
    cost_price_at_purchase numeric(10,2) NOT NULL,
    pack_factor numeric(10,3) DEFAULT 1 NOT NULL,
    cost_unit_final numeric(12,4),
    CONSTRAINT purchase_order_items_quantity_ordered_check CHECK ((quantity_ordered > (0)::numeric))
);


--
-- Name: purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    supplier_id uuid,
    order_date timestamp with time zone DEFAULT now(),
    expected_delivery_date date,
    status character varying(50) DEFAULT 'pendiente'::character varying NOT NULL,
    total_cost numeric(12,2),
    notes text,
    created_by uuid,
    amount_paid numeric(12,2) DEFAULT 0 NOT NULL,
    actual_cost numeric(12,2),
    total_paid numeric(10,2) DEFAULT 0,
    payment_date timestamp with time zone,
    payment_method character varying(50),
    payment_notes text,
    is_valued boolean DEFAULT false,
    source character varying(10) DEFAULT 'manual'::character varying NOT NULL,
    CONSTRAINT purchase_orders_status_check CHECK (((status)::text = ANY ((ARRAY['ordenado'::character varying, 'recibido'::character varying, 'valorizado'::character varying, 'pagado_parcial'::character varying, 'pagado'::character varying, 'cancelado'::character varying])::text[])))
);


--
-- Name: rcv_compras; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rcv_compras (
    rut character varying(12) NOT NULL,
    doc_type smallint NOT NULL,
    folio bigint NOT NULL,
    emision date NOT NULL,
    periodo character(6) NOT NULL,
    proveedor text,
    neto numeric(14,2) DEFAULT 0 NOT NULL,
    exento numeric(14,2) DEFAULT 0 NOT NULL,
    iva_recuperable numeric(14,2) DEFAULT 0 NOT NULL,
    total numeric(14,2) DEFAULT 0 NOT NULL,
    costo numeric(14,2) DEFAULT 0 NOT NULL,
    visto_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE rcv_compras; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.rcv_compras IS 'Filas del Registro de Compras del SII, una por documento (33, 34, 56, 61). La escribe la conciliación de la corrida diaria (dteReconcile.service.js).';


--
-- Name: recepciones_pedidas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recepciones_pedidas (
    id uuid NOT NULL,
    dte_document_id uuid NOT NULL,
    overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    pedido_por uuid,
    pedido_at timestamp with time zone DEFAULT now() NOT NULL,
    estado text DEFAULT 'pedida'::text NOT NULL,
    tomada_at timestamp with time zone,
    aplicada_at timestamp with time zone,
    resultado jsonb,
    error text,
    CONSTRAINT recepciones_pedidas_estado_check CHECK ((estado = ANY (ARRAY['pedida'::text, 'aplicando'::text, 'aplicada'::text, 'fallo'::text])))
);


--
-- Name: rechazos_codigo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rechazos_codigo (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(14) NOT NULL,
    product_id uuid NOT NULL,
    employee_id uuid,
    sale_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: recipe_ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_ingredients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipe_id uuid NOT NULL,
    ingredient_product_id uuid NOT NULL,
    quantity numeric(10,3) NOT NULL
);


--
-- Name: recipes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    description text,
    yield numeric(10,2) DEFAULT 1,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: revisiones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.revisiones (
    tipo character varying(20) NOT NULL,
    ref_id uuid NOT NULL,
    revisado_at timestamp with time zone DEFAULT now() NOT NULL,
    revisado_por uuid,
    CONSTRAINT revisiones_tipo_check CHECK (((tipo)::text = ANY ((ARRAY['diferencia'::character varying, 'sin_contar'::character varying, 'bajo_costo'::character varying, 'faltante'::character varying, 'incidencia'::character varying])::text[])))
);


--
-- Name: TABLE revisiones; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.revisiones IS 'Lo que el admin ya revisó en el aviso de la caja (Rev). ref_id apunta a cash_sessions (diferencia, sin_contar), products (bajo_costo) o dte_document_lines (faltante).';


--
-- Name: sale_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sale_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity numeric(10,3) NOT NULL,
    price_at_sale numeric(10,2) NOT NULL,
    subtotal numeric(10,2) GENERATED ALWAYS AS ((quantity * price_at_sale)) STORED,
    product_name_cache character varying(255),
    cost_at_sale numeric(12,4),
    cost_source_at_sale character varying(10),
    scanned_code character varying(14),
    CONSTRAINT sale_items_quantity_check CHECK ((quantity > (0)::numeric))
);


--
-- Name: COLUMN sale_items.cost_at_sale; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sale_items.cost_at_sale IS 'Costo unitario al momento de vender. NULL = no se conocía. Ver cost_source_at_sale para saber si era real o estimado.';


--
-- Name: COLUMN sale_items.scanned_code; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sale_items.scanned_code IS 'El código que se escaneó. En una Venta Rápida es lo único que dice qué se vendió, y de ahí aprende la caja.';


--
-- Name: sales; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    total_amount numeric(10,2) NOT NULL,
    net_amount numeric(10,2) NOT NULL,
    vat_amount numeric(10,2) GENERATED ALWAYS AS ((total_amount - net_amount)) STORED,
    sale_date timestamp with time zone DEFAULT now(),
    customer_id uuid,
    employee_id uuid,
    payment_method character varying(50),
    huella text,
    CONSTRAINT sales_net_amount_check CHECK ((net_amount >= (0)::numeric)),
    CONSTRAINT sales_payment_method_check CHECK (((payment_method)::text = ANY ((ARRAY['efectivo'::character varying, 'tarjeta'::character varying, 'negocio'::character varying, 'produccion'::character varying, 'casa'::character varying, 'transferencia'::character varying])::text[]))),
    CONSTRAINT sales_total_amount_check CHECK ((total_amount >= (0)::numeric))
);


--
-- Name: COLUMN sales.huella; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.sales.huella IS 'B1: sha256 del carro que mandó la pantalla con su id. Un reintento con el mismo id y otra huella es 409.';


--
-- Name: settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings (
    key character varying(50) NOT NULL,
    value text,
    description character varying(255)
);


--
-- Name: sii_sesiones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sii_sesiones (
    id integer NOT NULL,
    cookies jsonb NOT NULL,
    abierta_en timestamp with time zone DEFAULT now() NOT NULL,
    proceso text
);


--
-- Name: TABLE sii_sesiones; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.sii_sesiones IS 'Sesiones abiertas en el SII. Una fila que sobrevive a su proceso es una sesión huérfana: la cierra la próxima corrida antes de entrar (S1).';


--
-- Name: sii_sesiones_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sii_sesiones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sii_sesiones_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sii_sesiones_id_seq OWNED BY public.sii_sesiones.id;


--
-- Name: stock_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    quantity_change numeric(10,3) NOT NULL,
    reason character varying(50) NOT NULL,
    reference_id uuid,
    employee_id uuid,
    notes text,
    old_stock numeric(10,3),
    new_stock numeric(10,3),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: supplier_product_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supplier_product_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    supplier_id uuid NOT NULL,
    supplier_code character varying(100) NOT NULL,
    product_id uuid NOT NULL,
    pack_factor numeric(10,3) DEFAULT 1 NOT NULL,
    ean13 character varying(13),
    source character varying(12),
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: suppliers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.suppliers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(255) NOT NULL,
    contact_person character varying(255),
    phone character varying(50),
    email character varying(255),
    address text,
    rut character varying(20),
    created_at timestamp with time zone DEFAULT now(),
    credit_balance numeric(12,2) DEFAULT 0 NOT NULL,
    lead_time numeric(5,1) DEFAULT 2,
    order_cycle numeric(5,1) DEFAULT 7,
    tipo_compra character varying(10),
    gasto_tipo character varying(10),
    CONSTRAINT suppliers_gasto_tipo_valido CHECK (((gasto_tipo IS NULL) OR (((tipo_compra)::text = 'gasto'::text) AND ((gasto_tipo)::text = ANY ((ARRAY['mes'::character varying, 'inversion'::character varying, 'personal'::character varying])::text[]))))),
    CONSTRAINT suppliers_tipo_compra_valido CHECK (((tipo_compra)::text = ANY ((ARRAY['gondola'::character varying, 'granel'::character varying, 'insumo'::character varying, 'gasto'::character varying])::text[])))
);


--
-- Name: COLUMN suppliers.rut; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.suppliers.rut IS 'Identidad del proveedor. Único: la ingesta de DTE busca por acá antes de crear.';


--
-- Name: COLUMN suppliers.gasto_tipo; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.suppliers.gasto_tipo IS 'Sólo para gasto: del mes (luz, gas), inversión (obras, equipos: restarlas del mes mostraría pérdidas que no son) o personal (almuerzo).';


--
-- Name: turnos_ajustes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.turnos_ajustes (
    employee_id uuid NOT NULL,
    dia date NOT NULL,
    franja text NOT NULL,
    monto integer NOT NULL,
    nota text,
    creado_por uuid,
    creado_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT turnos_ajustes_franja_check CHECK ((franja = ANY (ARRAY['manana'::text, 'tarde'::text]))),
    CONSTRAINT turnos_ajustes_monto_check CHECK ((monto >= 0))
);


--
-- Name: TABLE turnos_ajustes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.turnos_ajustes IS 'Turnos de cajera pagados distinto del pago_turno vigente. monto 0 = no se pagó. Un turno que no está en v_turnos = uno que no pasó por la caja.';


--
-- Name: utility_expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.utility_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    description text NOT NULL,
    amount numeric(10,2) NOT NULL,
    category character varying(100) NOT NULL,
    expense_date date NOT NULL,
    payment_date date,
    status character varying(50) DEFAULT 'pendiente'::character varying,
    payment_method character varying(50),
    supplier_id uuid,
    employee_id uuid NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT utility_expenses_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT utility_expenses_category_check CHECK (((category)::text = ANY ((ARRAY['servicios_basicos'::character varying, 'arriendo'::character varying, 'impuestos'::character varying, 'marketing'::character varying, 'mantencion'::character varying, 'insumos_oficina'::character varying, 'otro'::character varying])::text[]))),
    CONSTRAINT utility_expenses_payment_method_check CHECK (((payment_method)::text = ANY ((ARRAY['efectivo'::character varying, 'transferencia'::character varying, 'tarjeta_empresa'::character varying])::text[]))),
    CONSTRAINT utility_expenses_status_check CHECK (((status)::text = ANY ((ARRAY['pendiente'::character varying, 'pagado'::character varying])::text[])))
);


--
-- Name: v_facturas_por_recibir; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_facturas_por_recibir AS
 SELECT id,
    doc_type,
    folio,
    issuer_rut,
    issuer_name,
    supplier_id,
    issue_date,
    total_amount
   FROM public.dte_documents d
  WHERE (((status)::text = 'pendiente'::text) AND ((kind)::text = 'mercaderia'::text) AND (doc_type = ANY (ARRAY[33, 34, 46, 52])) AND (NOT (EXISTS ( SELECT 1
           FROM public.suppliers sg
          WHERE ((sg.id = d.supplier_id) AND ((sg.tipo_compra)::text = 'gasto'::text))))) AND (EXISTS ( SELECT 1
           FROM public.dte_document_lines lm
          WHERE ((lm.dte_document_id = d.id) AND ((lm.line_class)::text = ANY ((ARRAY['producto'::character varying, 'sin_nombre'::character varying])::text[]))))) AND (NOT ((doc_type = 52) AND (EXISTS ( SELECT 1
           FROM public.dte_documents fc
          WHERE ((fc.id = d.consolidated_by_id) AND ((fc.status)::text = 'procesado'::text)))))) AND (NOT public.proveedor_por_clasificar(supplier_id)));


--
-- Name: v_gastos_sii; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_gastos_sii AS
 SELECT (date_trunc('month'::text, (d.issue_date)::timestamp with time zone))::date AS mes,
    d.issue_date AS fecha,
    COALESCE(s.name, d.issuer_name) AS proveedor,
    d.issuer_rut AS rut,
    d.doc_type,
    d.folio,
    ((
        CASE
            WHEN (d.doc_type = 61) THEN '-1'::integer
            ELSE 1
        END)::numeric * ((d.net_amount + d.exempt_amount) + d.other_tax_amount)) AS monto,
    s.gasto_tipo,
    false AS sin_detalle
   FROM (public.dte_documents d
     JOIN public.suppliers s ON (((s.id = d.supplier_id) AND ((s.tipo_compra)::text = 'gasto'::text))))
  WHERE ((d.doc_type = ANY (ARRAY[33, 34, 56, 61])) AND ((d.status)::text <> ALL ((ARRAY['anulado'::character varying, 'ignorado'::character varying])::text[])))
UNION ALL
 SELECT (date_trunc('month'::text, (r.emision)::timestamp with time zone))::date AS mes,
    r.emision AS fecha,
    COALESCE(s.name, r.rut) AS proveedor,
    r.rut,
    r.doc_type,
    r.folio,
    ((
        CASE
            WHEN (r.doc_type = 61) THEN '-1'::integer
            ELSE 1
        END)::numeric * r.costo) AS monto,
    s.gasto_tipo,
    true AS sin_detalle
   FROM (public.rcv_compras r
     JOIN public.suppliers s ON ((((s.rut)::text = (r.rut)::text) AND ((s.tipo_compra)::text = 'gasto'::text))))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.dte_documents d
          WHERE (((d.issuer_rut)::text = (r.rut)::text) AND (d.doc_type = r.doc_type) AND (d.folio = r.folio)))));


--
-- Name: VIEW v_gastos_sii; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON VIEW public.v_gastos_sii IS 'G3: facturas de gasto del SII por mes, como las cuenta v_negocio_mes (servicios = mes, inversión, personal).';


--
-- Name: v_indicadores; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_indicadores AS
 WITH ventas AS (
         SELECT count(*) AS lineas,
            count(*) FILTER (WHERE ((p.name)::text <> 'VENTA RÁPIDA'::text)) AS lineas_identificadas,
            COALESCE(sum(si.subtotal), (0)::numeric) AS monto,
            COALESCE(sum(si.subtotal) FILTER (WHERE ((p.name)::text <> 'VENTA RÁPIDA'::text)), (0)::numeric) AS monto_identificado
           FROM ((public.sale_items si
             JOIN public.sales s ON ((s.id = si.sale_id)))
             JOIN public.products p ON ((p.id = si.product_id)))
          WHERE (s.sale_date >= (now() - '30 days'::interval))
        ), compras AS (
         SELECT COALESCE(sum(l.line_amount), (0)::numeric) AS monto,
            COALESCE(sum(l.line_amount) FILTER (WHERE (((l.status)::text = 'creado'::text) OR (((l.status)::text = 'vinculado'::text) AND ((l.match_method)::text = ANY ((ARRAY['codigo'::character varying, 'ean'::character varying])::text[]))))), (0)::numeric) AS monto_en_producto
           FROM (public.dte_document_lines l
             JOIN public.dte_documents d ON ((d.id = l.dte_document_id)))
          WHERE ((d.doc_type = ANY (ARRAY[33, 34])) AND ((d.kind)::text = 'mercaderia'::text) AND ((d.status)::text <> 'anulado'::text) AND (d.issue_date >= (now() - '180 days'::interval)))
        )
 SELECT v.lineas,
    v.lineas_identificadas,
    round(((100.0 * (v.lineas_identificadas)::numeric) / (NULLIF(v.lineas, 0))::numeric), 1) AS pct_lineas_identificadas,
    round(((100.0 * v.monto_identificado) / NULLIF(v.monto, (0)::numeric)), 1) AS pct_monto_vendido_identificado,
    c.monto AS monto_comprado,
    c.monto_en_producto,
    round(((100.0 * c.monto_en_producto) / NULLIF(c.monto, (0)::numeric)), 1) AS pct_monto_comprado_en_producto
   FROM ventas v,
    compras c;


--
-- Name: v_turnos; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_turnos AS
 WITH s AS (
         SELECT cs.employee_id,
            (cs.start_time AT TIME ZONE 'America/Santiago'::text) AS ini,
            (COALESCE(cs.end_time, now()) AT TIME ZONE 'America/Santiago'::text) AS fin
           FROM (public.cash_sessions cs
             JOIN public.employees e ON ((e.id = cs.employee_id)))
          WHERE ((e.role)::text = 'cajero'::text)
        )
 SELECT s.employee_id,
    (s.ini)::date AS dia,
    'manana'::text AS franja
   FROM s
  WHERE ((s.ini)::time without time zone < '15:00:00'::time without time zone)
UNION
 SELECT s.employee_id,
    (s.ini)::date AS dia,
    'tarde'::text AS franja
   FROM s
  WHERE (((s.ini)::time without time zone >= '15:00:00'::time without time zone) OR ((s.fin)::time without time zone > '17:00:00'::time without time zone) OR ((s.fin)::date > (s.ini)::date));


--
-- Name: v_turnos_pagados; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_turnos_pagados AS
 SELECT COALESCE(t.employee_id, a.employee_id) AS employee_id,
    COALESCE(t.dia, a.dia) AS dia,
    COALESCE(t.franja, a.franja) AS franja,
    COALESCE(a.monto, ( SELECT p.monto
           FROM public.pago_turno p
          WHERE (p.desde <= COALESCE(t.dia, a.dia))
          ORDER BY p.desde DESC
         LIMIT 1)) AS monto,
    (a.employee_id IS NOT NULL) AS corregido,
    (t.employee_id IS NULL) AS agregado,
    a.nota
   FROM (public.v_turnos t
     FULL JOIN public.turnos_ajustes a ON (((a.employee_id = t.employee_id) AND (a.dia = t.dia) AND (a.franja = t.franja))));


--
-- Name: v_negocio_mes; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_negocio_mes AS
 WITH ventas AS (
         SELECT (date_trunc('month'::text, (sales.sale_date AT TIME ZONE 'America/Santiago'::text)))::date AS mes,
            sum(sales.net_amount) AS ventas,
            sum(sales.total_amount) AS ventas_con_iva
           FROM public.sales
          GROUP BY ((date_trunc('month'::text, (sales.sale_date AT TIME ZONE 'America/Santiago'::text)))::date)
        ), lineas_gasto AS (
         SELECT dte_document_lines.dte_document_id AS id,
            sum(dte_document_lines.line_amount) AS monto
           FROM public.dte_document_lines
          WHERE ((dte_document_lines.line_class)::text = 'gasto'::text)
          GROUP BY dte_document_lines.dte_document_id
        ), docs AS (
         SELECT (date_trunc('month'::text, (d.issue_date)::timestamp with time zone))::date AS mes,
                CASE
                    WHEN (d.doc_type = 61) THEN '-1'::integer
                    ELSE 1
                END AS signo,
            ((d.net_amount + d.exempt_amount) + d.other_tax_amount) AS costo,
            COALESCE(g_1.monto, (0)::numeric) AS gasto_en_lineas,
            COALESCE(s.tipo_compra, 'gondola'::character varying) AS tipo_compra,
            s.gasto_tipo,
            false AS sin_detalle
           FROM ((public.dte_documents d
             LEFT JOIN public.suppliers s ON ((s.id = d.supplier_id)))
             LEFT JOIN lineas_gasto g_1 ON ((g_1.id = d.id)))
          WHERE ((d.doc_type = ANY (ARRAY[33, 34, 56, 61])) AND ((d.status)::text <> ALL ((ARRAY['anulado'::character varying, 'ignorado'::character varying])::text[])))
        UNION ALL
         SELECT (date_trunc('month'::text, (r.emision)::timestamp with time zone))::date AS date_trunc,
                CASE
                    WHEN (r.doc_type = 61) THEN '-1'::integer
                    ELSE 1
                END AS "case",
            r.costo,
            0,
            COALESCE(s.tipo_compra, 'gondola'::character varying) AS "coalesce",
            s.gasto_tipo,
            true
           FROM (public.rcv_compras r
             LEFT JOIN public.suppliers s ON (((s.rut)::text = (r.rut)::text)))
          WHERE (NOT (EXISTS ( SELECT 1
                   FROM public.dte_documents d
                  WHERE (((d.issuer_rut)::text = (r.rut)::text) AND (d.doc_type = r.doc_type) AND (d.folio = r.folio)))))
        ), facturas AS (
         SELECT docs.mes,
            count(*) FILTER (WHERE (docs.sin_detalle AND ((docs.tipo_compra)::text <> 'gasto'::text))) AS sin_detalle,
            sum(((docs.signo)::numeric * docs.costo)) FILTER (WHERE (docs.sin_detalle AND ((docs.tipo_compra)::text <> 'gasto'::text))) AS compras_sin_detalle,
            sum(((docs.signo)::numeric * (docs.costo - docs.gasto_en_lineas))) FILTER (WHERE ((docs.tipo_compra)::text <> 'gasto'::text)) AS compras,
            sum(((docs.signo)::numeric * docs.gasto_en_lineas)) FILTER (WHERE ((docs.tipo_compra)::text <> 'gasto'::text)) AS almuerzo,
            sum(((docs.signo)::numeric * docs.costo)) FILTER (WHERE ((docs.gasto_tipo)::text = 'mes'::text)) AS servicios,
            sum(((docs.signo)::numeric * docs.costo)) FILTER (WHERE ((docs.gasto_tipo)::text = 'inversion'::text)) AS inversion,
            sum(((docs.signo)::numeric * docs.costo)) FILTER (WHERE ((docs.gasto_tipo)::text = 'personal'::text)) AS personal
           FROM docs
          GROUP BY docs.mes
        ), turnos AS (
         SELECT (date_trunc('month'::text, (v_turnos_pagados.dia)::timestamp with time zone))::date AS mes,
            count(*) FILTER (WHERE (v_turnos_pagados.monto > 0)) AS turnos,
            sum(v_turnos_pagados.monto) AS cajeras,
            count(*) FILTER (WHERE v_turnos_pagados.corregido) AS corregidos
           FROM public.v_turnos_pagados
          GROUP BY ((date_trunc('month'::text, (v_turnos_pagados.dia)::timestamp with time zone))::date)
        ), sin_factura AS (
         SELECT (date_trunc('month'::text, (gastos_sin_factura.fecha)::timestamp with time zone))::date AS mes,
            sum(gastos_sin_factura.monto) AS monto
           FROM public.gastos_sin_factura
          WHERE (gastos_sin_factura.anulado_at IS NULL)
          GROUP BY ((date_trunc('month'::text, (gastos_sin_factura.fecha)::timestamp with time zone))::date)
        ), meses AS (
         SELECT ventas.mes
           FROM ventas
        UNION
         SELECT facturas.mes
           FROM facturas
        UNION
         SELECT turnos.mes
           FROM turnos
        UNION
         SELECT sin_factura.mes
           FROM sin_factura
        )
 SELECT m.mes,
    round(COALESCE(v.ventas, (0)::numeric)) AS ventas,
    round(COALESCE(v.ventas_con_iva, (0)::numeric)) AS ventas_con_iva,
    round(COALESCE(f.compras, (0)::numeric)) AS compras,
    round(COALESCE(f.almuerzo, (0)::numeric)) AS almuerzo,
    round(COALESCE(f.servicios, (0)::numeric)) AS servicios,
    round(COALESCE(f.inversion, (0)::numeric)) AS inversion,
    round(COALESCE(f.personal, (0)::numeric)) AS personal,
    COALESCE(t.turnos, (0)::bigint) AS turnos,
    COALESCE(t.cajeras, (0)::bigint) AS cajeras,
    round((((((COALESCE(v.ventas, (0)::numeric) - COALESCE(f.compras, (0)::numeric)) - COALESCE(f.almuerzo, (0)::numeric)) - COALESCE(f.servicios, (0)::numeric)) - (COALESCE(t.cajeras, (0)::bigint))::numeric) - (COALESCE(g.monto, (0)::bigint))::numeric)) AS queda,
    COALESCE(f.sin_detalle, (0)::bigint) AS sin_detalle,
    round(COALESCE(f.compras_sin_detalle, (0)::numeric)) AS compras_sin_detalle,
    COALESCE(g.monto, (0)::bigint) AS sin_factura,
    COALESCE(t.corregidos, (0)::bigint) AS turnos_corregidos
   FROM ((((meses m
     LEFT JOIN ventas v USING (mes))
     LEFT JOIN facturas f USING (mes))
     LEFT JOIN turnos t USING (mes))
     LEFT JOIN sin_factura g USING (mes));


--
-- Name: v_producto_sector; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_producto_sector AS
 SELECT p.id AS product_id,
    COALESCE(c1.name, c2.name, (NULLIF(btrim((p.category)::text), ''::text))::character varying, 'Sin categoría'::character varying) AS sector
   FROM ((public.products p
     LEFT JOIN public.categories c1 ON ((c1.id = p.category_id)))
     LEFT JOIN public.categories c2 ON (((c2.id)::text = (p.category)::text)));


--
-- Name: v_proveedores_por_clasificar; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.v_proveedores_por_clasificar AS
 SELECT s.id,
    s.name AS nombre,
    s.rut,
    (count(*))::integer AS facturas,
    sum(d.total_amount) AS monto,
    min(d.issue_date) AS desde,
    (array_agg(d.id ORDER BY d.issue_date, d.folio))[1] AS primera_factura
   FROM (public.suppliers s
     JOIN public.dte_documents d ON ((d.supplier_id = s.id)))
  WHERE ((s.tipo_compra IS NULL) AND ((d.status)::text <> ALL ((ARRAY['anulado'::character varying, 'ignorado'::character varying])::text[])) AND (d.issue_date >= ( SELECT (settings.value)::date AS value
           FROM public.settings
          WHERE ((settings.key)::text = 'dte_fecha_corte'::text))))
  GROUP BY s.id, s.name, s.rut;


--
-- Name: VIEW v_proveedores_por_clasificar; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON VIEW public.v_proveedores_por_clasificar IS 'G2: proveedores sin tipo con facturas desde la instalación. Su factura no se ofrece para recibir hasta que la dueña los clasifica.';


--
-- Name: ventas_anuladas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ventas_anuladas (
    id uuid NOT NULL,
    venta jsonb NOT NULL,
    items jsonb NOT NULL,
    motivo text,
    anulada_por uuid,
    anulada_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: login_intentos id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_intentos ALTER COLUMN id SET DEFAULT nextval('public.login_intentos_id_seq'::regclass);


--
-- Name: sii_sesiones id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sii_sesiones ALTER COLUMN id SET DEFAULT nextval('public.sii_sesiones_id_seq'::regclass);


--
-- Data for Name: action_logs; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.action_logs (id, employee_id, employee_name, action_type, details, created_at) FROM stdin;
1f163ee7-5d54-454c-aac4-49eed1dd9201	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_OPEN	Caja abierta con monto inicial: $30.000	2026-12-14 19:41:17.075584+00
c6436773-8bd2-462f-bbc1-a51d055320b9	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_CLOSE	Caja cerrada. Contado: $-200	2026-12-14 19:41:17.234481+00
7706c8e3-1e59-4a3c-9a1b-a674914d138e	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_OPEN	Caja abierta con monto inicial: $30.000	2026-12-14 19:41:17.247161+00
a4aa8662-ed8e-4039-adb5-e0fd1766f3c9	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_OPEN	Caja abierta con monto inicial: $30.000	2026-12-14 19:41:27.596927+00
8a02943e-25fd-4781-a420-dbbea64455dd	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_CLOSE	Caja cerrada. Contado: $-200	2026-12-14 19:41:28.436753+00
adb04a53-73e7-457b-8d0e-6d14716e01e3	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila Rojas	CASHBOX_OPEN	Caja abierta con monto inicial: $30.000	2026-12-14 19:41:28.448642+00
\.


--
-- Data for Name: cambios_precio; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.cambios_precio (id, product_id, precio_anterior, precio_nuevo, costo_anterior, costo_nuevo, dte_document_id, created_at, etiquetado_at, etiquetado_por) FROM stdin;
\.


--
-- Data for Name: cash_sessions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.cash_sessions (id, start_amount, current_balance, start_time, end_time, employee_id, is_active, closing_cash_count, difference, closing_summary) FROM stdin;
c95f5ad1-6632-4c54-b798-6a9bc2038e21	30000.00	96710.00	2026-12-14 19:41:28.4437+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	t	\N	\N	\N
acbb5b15-5cea-488c-abc5-8088541c8145	30000.00	157969.00	2026-12-13 09:41:39.681385+00	2026-12-13 19:41:39.681385+00	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	f	157769.00	-200.00	{"otherSales": 0, "totalSales": 340946, "totalCashIn": 0, "totalCashOut": 0, "totalCardSales": 184457, "totalCashSales": 127969, "totalProveedorASales": 0, "totalOrderCash": 0, "totalProveedorBSales": 0, "totalCigarroSales": 0, "totalTransferSales": 28520}
\.


--
-- Data for Name: categories; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.categories (id, name, behavior, is_active, margin_pct, price_mode) FROM stdin;
fcd738ab-92b7-41ec-9729-686b8e997590	Torta Normal	base	t	40.00	auto
a3971ae4-1407-4134-af8c-c455d7cf82eb	Torta Novios	base	t	40.00	auto
225a39cd-051d-4ac9-84bc-d9ad4cfc2465	Sabores Especiales	ingredient	t	40.00	auto
283a49f0-f17b-47cb-85b3-3f091d861974	Sabor Torta (Crema)	ingredient	t	40.00	auto
db6e96db-eb43-43f3-b473-279dabbf0df9	Sabor Torta (Relleno)	ingredient	t	40.00	auto
8fd4b841-5cba-4b29-b0d9-3e50915fb1cf	Dulces	base	t	40.00	auto
2f23f6c0-36b4-49d7-9885-6f7f26c34403	Salados	base	t	40.00	auto
ab745916-c3e8-4cb4-9955-116f15ac13d4	Churrascos Pizzas	base	t	40.00	auto
e80a1a33-9763-48fc-ac6e-2531d15a11af	Empanadas	base	t	40.00	auto
c9963705-20ba-4f34-9dd9-77819f9c1682	Masas	ingredient	t	40.00	auto
15158ee6-0569-4b5c-b9ee-51dd84544427	Pastelería	standalone	t	40.00	auto
b51b0b6c-0fe7-4f7f-856e-e7c36b563912	Medicamentos	standalone	t	40.00	auto
0a9319c7-b012-4410-bc7c-cf1fa31e7d8e	Helados	standalone	t	40.00	auto
8e2b50d0-e600-4e6b-a492-b348b77cc642	Lácteos	standalone	t	\N	auto
fec0c757-81d2-4be3-9667-c85a181e8b49	Panadería	standalone	t	\N	auto
c59f2665-f30c-464e-b258-be32a399a808	Confitería	standalone	t	\N	auto
e6a52a33-6370-4eb0-95e8-dd7faaadf146	Abarrotes	standalone	t	\N	auto
1ff326d7-8b2b-4745-be17-6e1ff71297cd	Bebidas	standalone	t	\N	auto
\.


--
-- Data for Name: codigos_aprendidos; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.codigos_aprendidos (code, product_id, evento, soltado_de, precio, created_at, updated_at) FROM stdin;
\.


--
-- Data for Name: codigos_off; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.codigos_off (codigo, encontrado, nombre, marca, cantidad, consultado_at) FROM stdin;
\.


--
-- Data for Name: composition_rules; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.composition_rules (id, base_category_id, allowed_category_id, min_items, max_items, is_active) FROM stdin;
0e7d2692-0bd1-43f1-8997-e1dc0faefe2a	fcd738ab-92b7-41ec-9729-686b8e997590	283a49f0-f17b-47cb-85b3-3f091d861974	1	1	t
56acb0be-5aaa-4472-b661-67713b9cc633	fcd738ab-92b7-41ec-9729-686b8e997590	db6e96db-eb43-43f3-b473-279dabbf0df9	1	1	t
c3bd8406-b613-4314-bbc4-c5f41e0411f1	fcd738ab-92b7-41ec-9729-686b8e997590	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	0	1	t
a6faab27-1fa2-47fe-8bd1-ba14b5e9ce6a	a3971ae4-1407-4134-af8c-c455d7cf82eb	283a49f0-f17b-47cb-85b3-3f091d861974	1	1	t
f89dfef9-b58e-4c19-b088-c956a1e3ac2b	a3971ae4-1407-4134-af8c-c455d7cf82eb	db6e96db-eb43-43f3-b473-279dabbf0df9	1	1	t
fc961d5c-0890-412c-96f3-cca22c090290	a3971ae4-1407-4134-af8c-c455d7cf82eb	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	0	1	t
\.


--
-- Data for Name: consultas_sesiones; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.consultas_sesiones (id, token_hash, employee_id, creada_at, vista_at, expira_at, revocada_at, debe_cambiar_clave, agente) FROM stdin;
\.


--
-- Data for Name: conteo_lineas; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.conteo_lineas (id, conteo_id, product_id, sistema, contado, vence, movimiento_id, contado_por, contado_at) FROM stdin;
\.


--
-- Data for Name: conteos; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.conteos (id, sector, empezado_por, empezado_at, terminado_por, terminado_at) FROM stdin;
\.


--
-- Data for Name: customer_order_items; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.customer_order_items (id, order_id, description, quantity, unit_price, group_id, product_variant_id, role, product_name_snapshot, variant_name_snapshot, category_behavior_snapshot) FROM stdin;
\.


--
-- Data for Name: customer_orders; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.customer_orders (id, customer_name, customer_phone, order_date, delivery_date, total_amount, down_payment, status, notes, motive, employee_id, down_payment_method, final_payment_method, final_sale_id, listo_at, listo_por, origen, ticket_impreso_at, abono_efectivo) FROM stdin;
\.


--
-- Data for Name: customers; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.customers (id, first_name, last_name, email, phone, rut, address, created_at) FROM stdin;
\.


--
-- Data for Name: dte_document_lines; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.dte_document_lines (id, dte_document_id, line_no, supplier_code, code_type, ean13, name, description, quantity, unit, unit_price, discount_amount, line_amount, other_tax_code, other_tax_rate, other_tax_amount, suggested_price, pack_factor, unit_cost_final, product_id, match_method, status, line_class, quantity_received) FROM stdin;
\.


--
-- Data for Name: dte_documents; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.dte_documents (id, doc_type, folio, issuer_rut, issuer_name, supplier_id, issue_date, ingested_at, exempt_amount, net_amount, tax_amount, other_tax_amount, total_amount, kind, status, ref_doc_type, ref_folio, ref_code, consolidated_by_id, purchase_order_id, source_file, raw_xml) FROM stdin;
\.


--
-- Data for Name: employees; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.employees (id, first_name, last_name, rut, barcode, role, password_hash, is_active, created_at, hire_date, base_salary, phone, address, payment_frequency) FROM stdin;
0086bda8-8e37-434e-96ea-923ddf080dbc	Admin	Demo	11111111-1	ADM001	admin	$2b$10$CR2vi1vU/QErFc4Qqmr0seAkh/kazK6BmirZKuOD7/3zxY3MMXoLy	t	2026-12-14 19:40:24.86404+00	\N	0.00	\N	\N	diario
a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	Camila	Rojas	22222222-2	CAJ001	cajero	$2b$10$CR2vi1vU/QErFc4Qqmr0seAkh/kazK6BmirZKuOD7/3zxY3MMXoLy	t	2026-12-14 19:40:24.86404+00	\N	0.00	\N	\N	diario
\.


--
-- Data for Name: gastos_sin_factura; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.gastos_sin_factura (id, fecha, concepto, detalle, monto, creado_por, creado_at, anulado_at, anulado_por) FROM stdin;
\.


--
-- Data for Name: incidencias; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.incidencias (id, tipo, clave, detalle, datos, veces, creado_at, ultimo_at) FROM stdin;
\.


--
-- Data for Name: login_intentos; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.login_intentos (id, rut, ip, ok, at) FROM stdin;
\.


--
-- Data for Name: migraciones; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.migraciones (version, aplicada_at) FROM stdin;
v19	2026-12-14 19:39:41.357301+00
v20	2026-12-14 19:39:41.357301+00
v21	2026-12-14 19:39:41.357301+00
v22	2026-12-14 19:39:41.357301+00
v23	2026-12-14 19:39:41.357301+00
v24	2026-12-14 19:39:41.357301+00
v25	2026-12-14 19:39:41.423291+00
v26	2026-12-14 19:39:41.505373+00
\.


--
-- Data for Name: pago_turno; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.pago_turno (desde, monto, creado_por, creado_at) FROM stdin;
2000-01-01	20000	\N	2026-12-14 19:39:40.991754+00
\.


--
-- Data for Name: payroll_logs; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.payroll_logs (id, employee_id, pay_date, amount, payment_type, notes, created_by, created_at) FROM stdin;
\.


--
-- Data for Name: product_categories; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.product_categories (id, name) FROM stdin;
\.


--
-- Data for Name: product_variants; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.product_variants (id, product_id, variant_name, price, cost_price, is_active, display_order) FROM stdin;
3d0caae5-d6c6-4acc-9a63-d2dd14586b62	d7bbf9f4-ac23-4e49-b470-22b990839324	15 Personas	18000.00	\N	t	10
277682ef-9b92-4148-b21f-ca3df0c9bf32	d7bbf9f4-ac23-4e49-b470-22b990839324	18 Personas	20000.00	\N	t	20
7113939f-684a-4cce-80e6-ef6354a5622c	d7bbf9f4-ac23-4e49-b470-22b990839324	22 Personas	22000.00	\N	t	30
56d5bb73-5ab0-43ac-a4b5-82af1034895b	d7bbf9f4-ac23-4e49-b470-22b990839324	25 Personas	25000.00	\N	t	40
6bdf07c3-f657-4ad9-852b-b76d0708a431	d7bbf9f4-ac23-4e49-b470-22b990839324	30 Personas	30000.00	\N	t	50
9849290c-887a-43a5-b866-985b75114623	d7bbf9f4-ac23-4e49-b470-22b990839324	40 Personas	40000.00	\N	t	60
5187da88-f960-4925-b836-59c9f899a2a2	d7bbf9f4-ac23-4e49-b470-22b990839324	50 Personas	50000.00	\N	t	70
d589d3f8-3e49-4e7d-8fe4-59e0b5c18f5a	d7bbf9f4-ac23-4e49-b470-22b990839324	60 Personas	60000.00	\N	t	80
e7af9aa1-930d-4ef3-b787-bc21cf8214c5	57a52db7-2067-49b5-8840-c838006e7d19	15 Personas	20000.00	\N	t	10
776642a0-5ca6-4e3a-a789-a739ce658f77	57a52db7-2067-49b5-8840-c838006e7d19	18 Personas	22000.00	\N	t	20
0a94cc92-9710-4c0a-9115-93f28cf30aa5	57a52db7-2067-49b5-8840-c838006e7d19	22 Personas	24000.00	\N	t	30
9b101358-becf-49ac-ba2b-04b74954883f	57a52db7-2067-49b5-8840-c838006e7d19	25 Personas	27000.00	\N	t	40
1876c738-de8d-4aa3-9c05-61608225543e	57a52db7-2067-49b5-8840-c838006e7d19	30 Personas	33000.00	\N	t	50
8fb312a3-81f8-4a27-b431-d827a9e7a605	57a52db7-2067-49b5-8840-c838006e7d19	40 Personas	44000.00	\N	t	60
0bf1a758-7d74-40df-9395-90cc97f0e3fa	57a52db7-2067-49b5-8840-c838006e7d19	50 Personas	55000.00	\N	t	70
24846424-7c27-4c45-a00a-15db2303d9b9	57a52db7-2067-49b5-8840-c838006e7d19	60 Personas	66000.00	\N	t	80
9b24b2d7-78fe-43fa-a96f-3ff63f424236	a301ae84-d267-44d4-b799-0a3eec9c5063	70 Personas	72000.00	\N	t	10
24cd5370-9b6d-48ce-a79e-536745ccbbaf	a301ae84-d267-44d4-b799-0a3eec9c5063	80 Personas	82000.00	\N	t	20
c63d5477-84af-4bd5-9d84-4143d102b093	a301ae84-d267-44d4-b799-0a3eec9c5063	100 Personas	102000.00	\N	t	30
139363ef-6e00-458a-862b-cae6eacedb1b	a301ae84-d267-44d4-b799-0a3eec9c5063	120 Personas	122000.00	\N	t	40
7c5be57f-69bc-4de2-9722-403645ce513a	a301ae84-d267-44d4-b799-0a3eec9c5063	150 Personas	152000.00	\N	t	50
beeaf5f5-5258-453f-b11f-f9dbfb0f8ae9	a301ae84-d267-44d4-b799-0a3eec9c5063	180 Personas	182000.00	\N	t	60
5f1a8ced-d604-4a47-869c-8a86c041862b	a301ae84-d267-44d4-b799-0a3eec9c5063	200 Personas	202000.00	\N	t	70
9f5a3265-1f94-45dc-b6be-4132150d56d8	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	70 Personas	82000.00	\N	t	10
46fbc301-9d5f-43f4-9f7e-8f573ce8b532	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	80 Personas	92000.00	\N	t	20
ad703589-b86c-4d72-9ee9-59a59390ddf5	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	100 Personas	112000.00	\N	t	30
9e8d6484-221c-435d-9693-2d40030e1c34	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	120 Personas	132000.00	\N	t	40
6e868976-2fde-4d6b-8590-ef983b17026c	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	150 Personas	162000.00	\N	t	50
ab3dcd8d-de8f-4577-9700-ce16380c5c1d	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	180 Personas	192000.00	\N	t	60
35f58a16-a8b0-4f97-a949-163e9db4b28e	b9ed1c69-9652-479b-bd0b-72a1f77fddbb	200 Personas	212000.00	\N	t	70
38bf4695-b67c-4d7e-b3d3-41388ab830f6	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	70 Personas	142000.00	\N	t	10
4f93b7c1-d3b6-49ed-8f50-96b78516015e	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	80 Personas	162000.00	\N	t	20
4293c9ed-66f1-4011-aacd-a48e78047096	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	100 Personas	182000.00	\N	t	30
7f9fed5c-c1e8-4b6c-814a-76b458c6c8b4	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	120 Personas	242000.00	\N	t	40
6147d8d7-7af6-4568-bdd7-731dd4b79a1c	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	150 Personas	322000.00	\N	t	50
658f1ebe-f1e1-4514-8a13-0879364fd4f3	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	180 Personas	322000.00	\N	t	60
211e354b-7ec7-409c-a130-b12c1743a271	fcf0b58b-db75-42c9-ba28-ac18b43ac81e	200 Personas	362000.00	\N	t	70
7aa0a82d-e4fc-4fa0-b823-09f0b921f5f0	bd2a681a-715c-4126-a90a-d6d6393ed4fa	70 Personas	152000.00	\N	t	10
fa8c5d3f-3aab-418d-984d-c3c1423d53f0	bd2a681a-715c-4126-a90a-d6d6393ed4fa	80 Personas	172000.00	\N	t	20
cc580ce3-a69f-4d58-a318-a3535030d18c	bd2a681a-715c-4126-a90a-d6d6393ed4fa	100 Personas	192000.00	\N	t	30
e2049842-72be-42b4-b0a4-efea0be712bb	bd2a681a-715c-4126-a90a-d6d6393ed4fa	120 Personas	252000.00	\N	t	40
03bfbfc1-61a0-4a3e-a5d7-af87cd641711	bd2a681a-715c-4126-a90a-d6d6393ed4fa	150 Personas	332000.00	\N	t	50
9defada6-1cf5-4946-a27d-23851651d743	bd2a681a-715c-4126-a90a-d6d6393ed4fa	180 Personas	332000.00	\N	t	60
f1c14d21-9bf0-4da6-b856-79348cce7ae8	bd2a681a-715c-4126-a90a-d6d6393ed4fa	200 Personas	372000.00	\N	t	70
3ae9cc6e-dbcc-4c97-b383-86cc4d2aaaed	f9a43f7c-86dc-4128-ae3a-be7bb52bc3a0	Normal	2000.00	\N	t	1
c4ce1f01-7bf8-4f13-9ef9-abc7adb6b7e6	f9a43f7c-86dc-4128-ae3a-be7bb52bc3a0	Cóctel	700.00	\N	t	2
deeab6b7-2048-40df-9599-f2d0fff94a23	34e66eb7-7572-4792-a659-77ffa60456fe	Normal	250.00	\N	t	1
97a84ca2-da78-423a-b766-daa9c0789487	34e66eb7-7572-4792-a659-77ffa60456fe	Cóctel	200.00	\N	t	2
0cf8fcdc-c509-434f-b707-bb31694b9181	1e91d2e5-ff19-497d-b396-e7e544b77bbc	Normal	700.00	\N	t	1
a65ae3a9-7526-41a4-9c7d-0db1abf599f3	1e91d2e5-ff19-497d-b396-e7e544b77bbc	Cóctel	300.00	\N	t	2
21c59232-edfe-4250-8680-c7f1ed092716	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	Normal	700.00	\N	t	1
770a7904-ef91-47cd-82be-e50fb8c1b344	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	Cóctel	300.00	\N	t	2
1cd0ec3e-4cca-424f-bbb1-a0d764f5c569	a5bbdaa3-ccc8-48b1-b975-d0107c0d3356	Normal	200.00	\N	t	1
033a0ba9-443c-49e9-8a9e-c0d3fab0e52e	a5bbdaa3-ccc8-48b1-b975-d0107c0d3356	Cóctel	100.00	\N	t	2
686614fc-2aa7-4f87-ae77-4216179c33ee	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	Normal	250.00	\N	t	1
69fa83fb-4e5c-4871-93ac-e29005d2cb32	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	Cóctel	200.00	\N	t	2
\.


--
-- Data for Name: products; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.products (id, name, code, category, cost_price, selling_price, stock, sold_by_weight, is_active, supplier_id, fecha_vencimiento, created_at, updated_at, safety_stock, product_type, category_id, migrated_from_op_id, cost_source, origen, pendiente, costo_ref) FROM stdin;
d7bbf9f4-ac23-4e49-b470-22b990839324	Bizcocho Redondo	\N	Torta Normal	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	fcd738ab-92b7-41ec-9729-686b8e997590	\N	\N	manual	f	\N
57a52db7-2067-49b5-8840-c838006e7d19	Bizcocho Cuadrado	\N	Torta Normal	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	fcd738ab-92b7-41ec-9729-686b8e997590	\N	\N	manual	f	\N
a301ae84-d267-44d4-b799-0a3eec9c5063	Bizcocho Redondo (Crema)	\N	Torta Novios	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	a3971ae4-1407-4134-af8c-c455d7cf82eb	\N	\N	manual	f	\N
b9ed1c69-9652-479b-bd0b-72a1f77fddbb	Bizcocho Cuadrado (Crema)	\N	Torta Novios	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	a3971ae4-1407-4134-af8c-c455d7cf82eb	\N	\N	manual	f	\N
fcf0b58b-db75-42c9-ba28-ac18b43ac81e	Bizcocho Redondo (Fondant)	\N	Torta Novios	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	a3971ae4-1407-4134-af8c-c455d7cf82eb	\N	\N	manual	f	\N
bd2a681a-715c-4126-a90a-d6d6393ed4fa	Bizcocho Cuadrado (Fondant)	\N	Torta Novios	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	a3971ae4-1407-4134-af8c-c455d7cf82eb	\N	\N	manual	f	\N
68f56125-907b-42d9-8892-5fb107aa659f	Churrasco	\N	Churrascos Pizzas	\N	500.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	ab745916-c3e8-4cb4-9955-116f15ac13d4	35fe70a6-9335-4376-b2a5-c1c375c36a58	\N	manual	f	\N
f9a43f7c-86dc-4128-ae3a-be7bb52bc3a0	Pizza	\N	Churrascos Pizzas	\N	2000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	ab745916-c3e8-4cb4-9955-116f15ac13d4	b830b256-1df1-4645-921b-7c158ec78fd7	\N	manual	f	\N
e391b569-4c8b-4d11-bf9b-95975ee99994	Napolitana	\N	Churrascos Pizzas	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	ab745916-c3e8-4cb4-9955-116f15ac13d4	f99f8f02-bbe5-451d-9b3e-99eabe0134d7	\N	manual	f	\N
cc33508a-d74f-488c-997a-c7e6af098090	Masa empanadas fritas	\N	Masas	\N	2500.00	0.000	t	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	c9963705-20ba-4f34-9dd9-77819f9c1682	635af39b-1a86-4b0a-8d75-d8f772154a98	\N	manual	f	\N
cbdd0494-66d0-456f-81ca-bb20248edd7f	Masa empanadas fritas - cóctel	\N	Masas	\N	2500.00	0.000	t	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	c9963705-20ba-4f34-9dd9-77819f9c1682	f461eb3a-3e09-49ed-9e5f-778586e67739	\N	manual	f	\N
3c817bb4-d9f8-4c0c-b9f0-07f9a43b9113	Masa empanadas horno	\N	Masas	\N	2800.00	0.000	t	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	c9963705-20ba-4f34-9dd9-77819f9c1682	c57527ea-1807-44b4-842a-625d2df65c4d	\N	manual	f	\N
4a2e7825-ca97-4571-b174-4deeffaa0e00	Masa empanadas horno - cóctel	\N	Masas	\N	2800.00	0.000	t	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	c9963705-20ba-4f34-9dd9-77819f9c1682	8185f6e7-573b-4caa-a2a0-db77e55ce699	\N	manual	f	\N
a5bbdaa3-ccc8-48b1-b975-d0107c0d3356	Masa de sopaipillas	\N	Masas	\N	200.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	c9963705-20ba-4f34-9dd9-77819f9c1682	37faea2e-87bf-4ac1-a0d7-530435a336a2	\N	manual	f	\N
ba42683e-6d0d-433f-af28-91a38e3c1770	Crema Naranja	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	f4843fd9-9fb0-4649-8311-561cc0512ee4	\N	manual	f	\N
3d834fb6-0936-498b-9c28-ba430dd781be	Crema Manjar	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	776f3522-2360-4524-a9fa-131e8ff40591	\N	manual	f	\N
61b4f1ee-3178-4df8-b4bc-7c9ea8e5a474	Crema Moka	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	dcc1dccc-a3e4-4301-9bfb-42b95b4300c4	\N	manual	f	\N
39cf1df3-c655-42f0-846c-bd06a720350d	Crema Damasco	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	2db123e0-0757-4cba-a932-4be87f8681ce	\N	manual	f	\N
de9e1431-4bf7-438d-9084-a08c4fb38cda	Crema Mora	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	1df638a4-c53f-49db-95be-01d448a44067	\N	manual	f	\N
6c17dd68-ceaf-4d10-b10c-f9f34f3161bc	Crema Frutilla	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	dad23a53-bab6-4de3-abca-b871be5a08b9	\N	manual	f	\N
541435fb-00d0-4b3c-913b-afd6d0812405	Crema Frambuesa	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	63091709-7f60-41e7-be80-c3b0faafce26	\N	manual	f	\N
c5c31733-1884-4d02-bf5a-36345f79f7ad	Crema Chocolate	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	b43332d6-6c67-4523-b5fd-c11bab679e36	\N	manual	f	\N
9ca87282-ea59-474c-b753-db2ef8191ddd	Crema Durazno	\N	Sabor Torta (Crema)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	283a49f0-f17b-47cb-85b3-3f091d861974	aa7c5743-8d05-40be-b52c-631aa1eda3a1	\N	manual	f	\N
5bae85c1-cda4-4081-8010-559e47426dbe	Manjar	\N	Sabor Torta (Relleno)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	db6e96db-eb43-43f3-b473-279dabbf0df9	4ab76816-edf2-4e52-b6e3-85088cd490e8	\N	manual	f	\N
83a488a9-2e1c-4601-9fc7-6d1b0388079f	Mermelada	\N	Sabor Torta (Relleno)	\N	0.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	db6e96db-eb43-43f3-b473-279dabbf0df9	7399954f-14e4-424b-a89c-debbb97dc8dd	\N	manual	f	\N
8c861c05-cfb6-4e94-877e-7727830dd45f	Selva negra	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	828a8390-5f2a-4ed6-ab50-4c4e90839d75	\N	manual	f	\N
26b29645-eb77-4df4-aa35-c108aa197f02	Cualquier sabor más chocolate	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	c0f4cf8f-bd2e-400b-a51b-d07ad0e95c6b	\N	manual	f	\N
a353faa7-6ee6-4874-bf8e-d8f7845fe775	Crema moka más nuez	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	8790a51f-d44a-49c8-a859-d879f2ab323b	\N	manual	f	\N
ca451465-9ab3-4746-ab2e-f15c98cdad46	Crema piña más piña	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	37ddb314-ae37-4edc-89d9-9ea6e972a3a1	\N	manual	f	\N
0bb1c9cd-d23c-478e-9c8c-9ca807d68e8a	Crema Piña más Chocolate	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	d1c52444-709b-430e-9757-dc52be53ea60	\N	manual	f	\N
9dc67c16-73de-4756-988b-c34602788a2f	Crema Moka más Chocolate	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	38a4bcde-c51d-404d-a748-10cbfad3e794	\N	manual	f	\N
c3179b6d-b8c0-4370-8263-8861f5b550ff	Crema pastelera manjar más chocolate o nuez	\N	Sabores Especiales	\N	2500.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	1678b700-3943-4941-a1de-5911512c5662	\N	manual	f	\N
f43dc873-1f0b-4c78-9a87-08c437c43ebd	Pollo Marrón	\N	Empanadas	\N	500.00	20.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.252106+00	5.00	elaborado	e80a1a33-9763-48fc-ac6e-2531d15a11af	29c85e80-b903-4962-9ca9-49779e5a6726	\N	manual	f	\N
1e91d2e5-ff19-497d-b396-e7e544b77bbc	Berlín	\N	Dulces	\N	700.00	21.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:27.990768+00	5.00	elaborado	8fd4b841-5cba-4b29-b0d9-3e50915fb1cf	dd6b579e-38f2-4d83-af10-4d3ce1e8f959	\N	manual	f	\N
c47435e0-3b32-4d7c-bcb9-99622d78dd17	Queso	\N	Empanadas	\N	500.00	16.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.496296+00	5.00	elaborado	e80a1a33-9763-48fc-ac6e-2531d15a11af	3d0e079b-02a6-4466-a5ea-d82cc0a3b5f3	\N	manual	f	\N
34e66eb7-7572-4792-a659-77ffa60456fe	Calzones Rotos	\N	Dulces	\N	250.00	22.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.52311+00	5.00	elaborado	8fd4b841-5cba-4b29-b0d9-3e50915fb1cf	f436cd09-1de2-4038-8a76-7a4801773efb	\N	manual	f	\N
9b7ef36a-cc00-40bf-a03d-4300a54a84e4	Pajaritos	\N	Dulces	\N	700.00	16.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.697149+00	5.00	elaborado	8fd4b841-5cba-4b29-b0d9-3e50915fb1cf	7719c58c-8efd-4ae8-a72b-110ee7695468	\N	manual	f	\N
00c39ee6-aafd-4f2f-9866-96d31cfb5fed	Crema chocolate más chocolate	\N	Sabores Especiales	\N	4000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	6fbf9091-fd9e-4536-8480-dfe0ddb2e2b5	\N	manual	f	\N
01882374-2532-48bc-9d45-84032dfab26e	Torta Amor (hoja manjar frambuesa y pastelera)	\N	Sabores Especiales	\N	100.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	3982f2b3-1cb1-4c76-be7c-1173f0624e26	\N	manual	f	\N
ac54d2d0-6192-4074-b673-8ceae0007041	Torta de yogurt variedad de sabores	\N	Sabores Especiales	\N	3000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	61e63517-f20e-401e-8189-44a475d43a54	\N	manual	f	\N
8d08db42-df13-42f1-bc2a-6c4c859e83df	Torta Reina Victoria más chocolate manjar nuez	\N	Sabores Especiales	\N	4000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	19175f23-8422-4285-abbd-883649953052	\N	manual	f	\N
ab7aaa93-7c72-4703-9d57-213d2feb7b30	Torta de Truffa B/ chocolate crema chocolate más chocolate cubierta con ganach	\N	Sabores Especiales	\N	6000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	6c01bc74-3b21-4947-8469-fc982c2e4b2a	\N	manual	f	\N
36908971-e46a-4c3f-8a34-d57faedd38fd	Torta con semilla de Amapola Con manjar o mermela y semillas	\N	Sabores Especiales	\N	6000.00	0.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:39:40.289097+00	5.00	elaborado	225a39cd-051d-4ac9-84bc-d9ad4cfc2465	85fdffa1-df60-450b-8dd0-76d7750e3265	\N	manual	f	\N
1f304bee-1db4-40f5-86cf-812bbdd45234	VENTA RÁPIDA	\N	Otros	0.00	0.00	99999.000	f	f	\N	\N	2026-12-14 19:41:27.618396+00	2026-12-14 19:41:27.618396+00	5.00	reventa	\N	\N	na	manual	f	\N
1da15436-6505-4eac-947e-c618d915ab27	Agua mineral 1,6 L	7801620011604	Bebidas	450.00	900.00	0.000	f	t	2f5bc9d9-a6ac-4a7e-967e-5ec154e58fa5	2027-08-01	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.078085+00	10.00	reventa	1ff326d7-8b2b-4745-be17-6e1ff71297cd	\N	\N	manual	f	\N
01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	Hallulla	PAN002	Panadería	950.00	1900.00	14.453	t	t	\N	\N	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.496296+00	10.00	reventa	fec0c757-81d2-4be3-9667-c85a181e8b49	\N	\N	manual	f	\N
7ad3baf4-0c5b-4a4f-ab57-3848584c37ca	Yogur frutilla 125 g	7804520001250	Lácteos	230.00	450.00	12.000	f	t	de8fc68a-2d88-4a8f-8237-0d18aba4bce1	2026-12-16	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.635778+00	10.00	reventa	8e2b50d0-e600-4e6b-a492-b348b77cc642	\N	\N	manual	f	\N
9286479b-24f4-4205-b019-12cbebda0d3b	Coca-Cola 1,5 L	7801610001196	Bebidas	1100.00	1890.00	20.000	f	t	2f5bc9d9-a6ac-4a7e-967e-5ec154e58fa5	2027-05-30	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.635778+00	12.00	reventa	1ff326d7-8b2b-4745-be17-6e1ff71297cd	\N	\N	manual	f	\N
617c5019-9616-4ec4-a48f-a082308b20c9	Pasteles de Selva Negra	\N	Pastelería	\N	2500.00	23.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.658908+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	19ca391e-e8de-40e9-9fb9-4a263e63a000	\N	manual	f	\N
6cc50dea-8999-4ebb-a63e-34fabe0089a0	Kuchen de Yogur	\N	Pastelería	\N	12000.00	12.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.67548+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	a1dcc47a-ea95-4731-97ae-3454d46f5294	\N	manual	f	\N
83c7dc76-45d1-4ffe-8e95-0199b9519dc7	Pasteles de Hojas	\N	Pastelería	\N	3000.00	22.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.158752+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	2985c053-f260-42fd-92ec-b16bbf559ff2	\N	manual	f	\N
c808fd48-5882-4efc-9be5-f7d86d01a650	Huevos (bandeja 12)	7809600000123	Abarrotes	2400.00	3490.00	4.000	f	t	167753c2-1928-4b0d-95dd-f643a6b46589	2026-12-22	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:27.928533+00	5.00	reventa	e6a52a33-6370-4eb0-95e8-dd7faaadf146	\N	\N	manual	f	\N
05a0d6f0-5852-4499-a0ed-3d01288926da	Azúcar 1 kg	7801300000018	Abarrotes	900.00	1390.00	14.000	f	t	167753c2-1928-4b0d-95dd-f643a6b46589	2027-11-01	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.184253+00	6.00	reventa	e6a52a33-6370-4eb0-95e8-dd7faaadf146	\N	\N	manual	f	\N
a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	Pino	\N	Empanadas	\N	500.00	15.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.67548+00	5.00	elaborado	e80a1a33-9763-48fc-ac6e-2531d15a11af	7b1108c3-c952-4063-90e5-807fd3a8fde5	\N	manual	f	\N
55ba0f2e-19a9-4baf-af01-206f1d383c35	Chocolate 100 g	7802225001001	Confitería	800.00	1490.00	1.000	f	t	167753c2-1928-4b0d-95dd-f643a6b46589	2027-03-01	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.453314+00	6.00	reventa	c59f2665-f30c-464e-b258-be32a399a808	\N	\N	manual	f	\N
b6accb06-eaf7-4b88-a73d-87c2f530ea46	Jugo néctar durazno 1 L	7802820100017	Bebidas	700.00	1290.00	0.000	f	t	2f5bc9d9-a6ac-4a7e-967e-5ec154e58fa5	2027-02-10	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:27.878921+00	6.00	reventa	1ff326d7-8b2b-4745-be17-6e1ff71297cd	\N	\N	manual	f	\N
07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	Sopaipillas	\N	Salados	\N	250.00	20.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.102745+00	5.00	elaborado	2f23f6c0-36b4-49d7-9885-6f7f26c34403	ec7514b4-6176-4f32-bc2a-5223f12d95f6	\N	manual	f	\N
70249221-9188-4f05-b47c-59e20493608f	Galletas de vino 150 g	7802200130150	Confitería	450.00	850.00	21.000	f	t	167753c2-1928-4b0d-95dd-f643a6b46589	2027-04-01	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.697149+00	10.00	reventa	c59f2665-f30c-464e-b258-be32a399a808	\N	\N	manual	f	\N
01910ce5-2441-4c7c-a2da-6869b31b3827	Tartaletas y Pie de Limón	\N	Pastelería	\N	12000.00	17.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.592961+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	46e7c277-c4ae-460b-a659-b342767f032b	\N	manual	f	\N
30827e97-dade-44e2-bcde-727b83374cef	Pasteles de Bizcochos (variedades)	\N	Pastelería	\N	2200.00	24.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:27.975555+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	4a5ccf5a-791d-49dd-89a1-6b467faa7226	\N	manual	f	\N
2067958b-4811-416e-b4e9-66d7af6a9386	Queso Camarón	\N	Empanadas	\N	500.00	20.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.124496+00	5.00	elaborado	e80a1a33-9763-48fc-ac6e-2531d15a11af	b0a4ea39-aa0a-47a1-b201-ceb59a445b93	\N	manual	f	\N
b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	Mechada Queso	\N	Empanadas	\N	500.00	20.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.615392+00	5.00	elaborado	e80a1a33-9763-48fc-ac6e-2531d15a11af	cc97b075-5df9-4e4c-94b3-2bd64d2aca69	\N	manual	f	\N
80416212-3e42-454a-994c-2b36eb80a2b6	Mantequilla 250 g	7804520002509	Lácteos	1600.00	2590.00	0.000	f	t	de8fc68a-2d88-4a8f-8237-0d18aba4bce1	2027-01-20	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.697149+00	4.00	reventa	8e2b50d0-e600-4e6b-a492-b348b77cc642	\N	\N	manual	f	\N
9c306f7b-b352-4e5c-92b3-2a05db799974	Kuchen de Frutas	\N	Pastelería	\N	12000.00	20.000	f	t	\N	\N	2026-12-14 19:39:40.186936+00	2026-12-14 19:41:28.056794+00	5.00	elaborado	15158ee6-0569-4b5c-b9ee-51dd84544427	f982b686-fff2-43c9-a5fc-117235e80b13	\N	manual	f	\N
e049ad14-cd8e-4529-b6c7-dbb0a3c51c41	Leche entera 1 L	7804520000017	Lácteos	780.00	1190.00	2.000	f	t	de8fc68a-2d88-4a8f-8237-0d18aba4bce1	2026-12-18	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.252106+00	8.00	reventa	8e2b50d0-e600-4e6b-a492-b348b77cc642	\N	\N	manual	f	\N
01990113-9f5d-40b0-ae8c-b23a0596316e	Marraqueta	PAN001	Panadería	900.00	1800.00	40.858	t	t	\N	\N	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.140747+00	10.00	reventa	fec0c757-81d2-4be3-9667-c85a181e8b49	\N	\N	manual	f	\N
75806c77-fee7-43db-a449-8b58537d63c4	Pan amasado (unidad)	PAN003	Panadería	150.00	350.00	54.000	f	t	\N	\N	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.252106+00	20.00	reventa	fec0c757-81d2-4be3-9667-c85a181e8b49	\N	\N	manual	f	\N
5c3d96ff-46e2-45d3-90c3-121631149c7c	Café instantáneo 170 g	7802950001700	Abarrotes	3900.00	5990.00	0.000	f	t	167753c2-1928-4b0d-95dd-f643a6b46589	2027-09-15	2026-12-14 19:41:01.621773+00	2026-12-14 19:41:28.496296+00	3.00	reventa	e6a52a33-6370-4eb0-95e8-dd7faaadf146	\N	\N	manual	f	\N
\.


--
-- Data for Name: purchase_order_items; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.purchase_order_items (id, purchase_order_id, product_id, quantity_ordered, quantity_received, cost_price_at_purchase, pack_factor, cost_unit_final) FROM stdin;
\.


--
-- Data for Name: purchase_orders; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.purchase_orders (id, supplier_id, order_date, expected_delivery_date, status, total_cost, notes, created_by, amount_paid, actual_cost, total_paid, payment_date, payment_method, payment_notes, is_valued, source) FROM stdin;
\.


--
-- Data for Name: rcv_compras; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.rcv_compras (rut, doc_type, folio, emision, periodo, proveedor, neto, exento, iva_recuperable, total, costo, visto_at) FROM stdin;
\.


--
-- Data for Name: recepciones_pedidas; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.recepciones_pedidas (id, dte_document_id, overrides, pedido_por, pedido_at, estado, tomada_at, aplicada_at, resultado, error) FROM stdin;
\.


--
-- Data for Name: rechazos_codigo; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.rechazos_codigo (id, code, product_id, employee_id, sale_id, created_at) FROM stdin;
\.


--
-- Data for Name: recipe_ingredients; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.recipe_ingredients (id, recipe_id, ingredient_product_id, quantity) FROM stdin;
\.


--
-- Data for Name: recipes; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.recipes (id, product_id, description, yield, created_at, updated_at) FROM stdin;
\.


--
-- Data for Name: revisiones; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.revisiones (tipo, ref_id, revisado_at, revisado_por) FROM stdin;
\.


--
-- Data for Name: sale_items; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.sale_items (id, sale_id, product_id, quantity, price_at_sale, product_name_cache, cost_at_sale, cost_source_at_sale, scanned_code) FROM stdin;
4197f186-0b4a-4c2c-9452-92b2ba8189ed	af91c813-be9f-4b64-8e89-0b0998195e37	c47435e0-3b32-4d7c-bcb9-99622d78dd17	1.000	500.00	Queso	\N	\N	\N
b776cac9-ec04-4522-b2e9-070bd91d1e79	af91c813-be9f-4b64-8e89-0b0998195e37	55ba0f2e-19a9-4baf-af01-206f1d383c35	1.000	1490.00	Chocolate 100 g	800.0000	\N	\N
5b001290-162d-4007-8eed-aadb08c9d97a	af91c813-be9f-4b64-8e89-0b0998195e37	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	3.000	500.00	Mechada Queso	\N	\N	\N
234d0684-d186-4d25-a1de-135559660006	fde20c91-83c8-4d96-a9f7-a30957c6e6c9	9286479b-24f4-4205-b019-12cbebda0d3b	1.000	1890.00	Coca-Cola 1,5 L	1100.0000	\N	\N
a74c9e95-59b2-4deb-b1dc-690a9545dcbc	9b8e3d0d-00f8-418c-94d9-137e74b5704d	c808fd48-5882-4efc-9be5-f7d86d01a650	2.000	3490.00	Huevos (bandeja 12)	2400.0000	\N	\N
d430578e-949e-4d6e-ab87-19cfee5e5ca9	9b8e3d0d-00f8-418c-94d9-137e74b5704d	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	1.000	700.00	Pajaritos	\N	\N	\N
0eb37df3-9af8-4807-a3d1-1a7f6e15baa8	9b8e3d0d-00f8-418c-94d9-137e74b5704d	80416212-3e42-454a-994c-2b36eb80a2b6	3.000	2590.00	Mantequilla 250 g	1600.0000	\N	\N
8f0e5a8b-848f-4157-8629-9e1f4c92a6c2	9b8e3d0d-00f8-418c-94d9-137e74b5704d	1da15436-6505-4eac-947e-c618d915ab27	1.000	900.00	Agua mineral 1,6 L	450.0000	\N	\N
2ae5c4a8-3b21-49cc-ad00-2c1daea0f2ee	42d7d262-6a2d-4dfe-abf6-eb5563a45b38	b6accb06-eaf7-4b88-a73d-87c2f530ea46	3.000	1290.00	Jugo néctar durazno 1 L	700.0000	\N	\N
62dc495d-bb6b-4513-8649-4fbcc6e1a70d	e3df643b-400c-45d1-bf77-71e2bb0dddee	1e91d2e5-ff19-497d-b396-e7e544b77bbc	1.000	700.00	Berlín	\N	\N	\N
b2017fbb-effd-40e9-83a1-c6f73ecc5df3	e3df643b-400c-45d1-bf77-71e2bb0dddee	1da15436-6505-4eac-947e-c618d915ab27	2.000	900.00	Agua mineral 1,6 L	450.0000	\N	\N
914b1c58-bc7a-4c20-9823-ea75d39a6060	3cc37b88-b2c4-4846-b3f5-c5f0b0a6e6cb	b6accb06-eaf7-4b88-a73d-87c2f530ea46	2.000	1290.00	Jugo néctar durazno 1 L	700.0000	\N	\N
31bebea3-8be3-4c04-b7a8-20ca1e669442	1caf624a-67bb-4073-8339-6bad6961724d	f43dc873-1f0b-4c78-9a87-08c437c43ebd	3.000	500.00	Pollo Marrón	\N	\N	\N
a9431f6a-0d54-4f2e-a04a-2f69d12040ea	1caf624a-67bb-4073-8339-6bad6961724d	b6accb06-eaf7-4b88-a73d-87c2f530ea46	3.000	1290.00	Jugo néctar durazno 1 L	700.0000	\N	\N
144031da-5cda-48fa-8761-9e97f7a4b325	62ba5b93-f40a-49e6-a542-61aeca4778e4	1da15436-6505-4eac-947e-c618d915ab27	3.000	900.00	Agua mineral 1,6 L	450.0000	\N	\N
6d317274-f6f0-4b65-b905-f32868f20be9	da754633-67de-40cf-8f23-dab9fa7e2edb	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	1.000	500.00	Pino	\N	\N	\N
e724cdb9-3431-4ddf-bad2-30138aab4ef7	819c2e5e-3038-48d4-9dee-788dddc26618	01910ce5-2441-4c7c-a2da-6869b31b3827	2.000	12000.00	Tartaletas y Pie de Limón	\N	\N	\N
9e8a4946-4e60-4287-8121-f270e906f4b3	819c2e5e-3038-48d4-9dee-788dddc26618	75806c77-fee7-43db-a449-8b58537d63c4	2.000	350.00	Pan amasado (unidad)	150.0000	\N	\N
2bf517f1-c320-43f0-b107-78c7ada17fa0	819c2e5e-3038-48d4-9dee-788dddc26618	05a0d6f0-5852-4499-a0ed-3d01288926da	2.000	1390.00	Azúcar 1 kg	900.0000	\N	\N
3a9f5d56-7a05-4585-b935-7ba7f01fb264	819c2e5e-3038-48d4-9dee-788dddc26618	b6accb06-eaf7-4b88-a73d-87c2f530ea46	1.000	1290.00	Jugo néctar durazno 1 L	700.0000	\N	\N
49165cd2-2f71-41c2-8156-1e35a22eebe4	c24371bc-7aed-44af-898b-6a1e4fa32f2a	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	2.000	700.00	Pajaritos	\N	\N	\N
73376516-c50a-4158-b9d9-2b87a1bba765	c24371bc-7aed-44af-898b-6a1e4fa32f2a	b6accb06-eaf7-4b88-a73d-87c2f530ea46	3.000	1290.00	Jugo néctar durazno 1 L	700.0000	\N	\N
edf1a504-efd7-4fbf-8ee7-956993c15dd8	92e633d7-da2f-4013-9e27-1fc411ddedaf	9c306f7b-b352-4e5c-92b3-2a05db799974	3.000	12000.00	Kuchen de Frutas	\N	\N	\N
138a0c63-c5a1-4f08-a311-e6a479d48c6d	92e633d7-da2f-4013-9e27-1fc411ddedaf	05a0d6f0-5852-4499-a0ed-3d01288926da	1.000	1390.00	Azúcar 1 kg	900.0000	\N	\N
398ee3a7-fb16-42bf-af7a-03a229b4d23b	92e633d7-da2f-4013-9e27-1fc411ddedaf	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	0.442	1900.00	Hallulla	950.0000	\N	\N
cb15d718-17ba-4de9-b3d5-6536620864b7	6211a249-c73d-4e4a-8aaf-892fa10bae7f	c47435e0-3b32-4d7c-bcb9-99622d78dd17	1.000	500.00	Queso	\N	\N	\N
88bb1223-18ee-4b0a-b1f5-9680cd4e22b4	6211a249-c73d-4e4a-8aaf-892fa10bae7f	5c3d96ff-46e2-45d3-90c3-121631149c7c	3.000	5990.00	Café instantáneo 170 g	3900.0000	\N	\N
d1a682d6-e1dc-4d6c-9ca1-806d835137b0	6211a249-c73d-4e4a-8aaf-892fa10bae7f	c808fd48-5882-4efc-9be5-f7d86d01a650	1.000	3490.00	Huevos (bandeja 12)	2400.0000	\N	\N
f843b922-54b0-4fd2-854a-22f71132a3ce	e53b96ec-f287-40eb-bd59-8b537da4978e	75806c77-fee7-43db-a449-8b58537d63c4	3.000	350.00	Pan amasado (unidad)	150.0000	\N	\N
fab4edce-d76b-4feb-97ee-2597bed5d73a	e53b96ec-f287-40eb-bd59-8b537da4978e	6cc50dea-8999-4ebb-a63e-34fabe0089a0	2.000	12000.00	Kuchen de Yogur	\N	\N	\N
296f99e6-7a38-4bae-9376-68d9c54321b6	e53b96ec-f287-40eb-bd59-8b537da4978e	70249221-9188-4f05-b47c-59e20493608f	3.000	850.00	Galletas de vino 150 g	450.0000	\N	\N
fafcb412-2908-4497-ad59-6674e8db9c83	0f237a6e-9b0c-4962-9320-1b0d7e7c6bed	30827e97-dade-44e2-bcde-727b83374cef	1.000	2200.00	Pasteles de Bizcochos (variedades)	\N	\N	\N
f1e9ca34-73c1-41a0-98c0-39ae0144dd21	5a838901-2a7b-4cf4-86c5-81e53be23064	6cc50dea-8999-4ebb-a63e-34fabe0089a0	3.000	12000.00	Kuchen de Yogur	\N	\N	\N
47fc95df-4b90-4d2c-ae64-1624fedc6c12	5a838901-2a7b-4cf4-86c5-81e53be23064	2067958b-4811-416e-b4e9-66d7af6a9386	3.000	500.00	Queso Camarón	\N	\N	\N
801dfbb4-b868-42b4-8ea5-e64643424b94	5a838901-2a7b-4cf4-86c5-81e53be23064	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	2.000	700.00	Pajaritos	\N	\N	\N
374dfb77-5ef3-4950-beda-3a2adb00588f	5a838901-2a7b-4cf4-86c5-81e53be23064	1e91d2e5-ff19-497d-b396-e7e544b77bbc	3.000	700.00	Berlín	\N	\N	\N
0f2496dc-0fad-4d2e-8d33-33ceecac6624	c7050144-163a-491d-b720-4497eb888c45	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	1.102	1900.00	Hallulla	950.0000	\N	\N
f110f6de-47d2-446d-9885-6aa7bdb441be	c7050144-163a-491d-b720-4497eb888c45	6cc50dea-8999-4ebb-a63e-34fabe0089a0	1.000	12000.00	Kuchen de Yogur	\N	\N	\N
074c985b-bed3-4bb2-a0b0-42bde71428e8	c7050144-163a-491d-b720-4497eb888c45	55ba0f2e-19a9-4baf-af01-206f1d383c35	2.000	1490.00	Chocolate 100 g	800.0000	\N	\N
642e5c05-150b-41af-a18f-42ec495d30b7	c7050144-163a-491d-b720-4497eb888c45	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	2.000	250.00	Sopaipillas	\N	\N	\N
c46120f8-c5b3-4124-a549-617da1a7ea71	b9596119-2053-4221-8316-0da607cca4fd	5c3d96ff-46e2-45d3-90c3-121631149c7c	1.000	5990.00	Café instantáneo 170 g	3900.0000	\N	\N
169e1bd5-9b17-4baa-b3c5-de01f5f9d99e	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	c47435e0-3b32-4d7c-bcb9-99622d78dd17	2.000	500.00	Queso	\N	\N	\N
26e55c0e-16a0-4c81-9a05-2e47378f5a56	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	9c306f7b-b352-4e5c-92b3-2a05db799974	2.000	12000.00	Kuchen de Frutas	\N	\N	\N
45a34a60-6c77-4e7b-b422-a8549774ccc1	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	80416212-3e42-454a-994c-2b36eb80a2b6	2.000	2590.00	Mantequilla 250 g	1600.0000	\N	\N
5bddaa07-f556-4284-bfc2-3101beb7a276	de588097-79fb-4db4-9241-f04762201caf	55ba0f2e-19a9-4baf-af01-206f1d383c35	1.000	1490.00	Chocolate 100 g	800.0000	\N	\N
4f082c98-8914-4a80-90e5-8caa97ef073a	de588097-79fb-4db4-9241-f04762201caf	1da15436-6505-4eac-947e-c618d915ab27	2.000	900.00	Agua mineral 1,6 L	450.0000	\N	\N
77a3c1b6-d360-4e34-a114-a58395196f36	de588097-79fb-4db4-9241-f04762201caf	01990113-9f5d-40b0-ae8c-b23a0596316e	1.337	1800.00	Marraqueta	900.0000	\N	\N
8f215323-2414-4a4b-a227-893a7a37f345	de588097-79fb-4db4-9241-f04762201caf	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	2.000	250.00	Sopaipillas	\N	\N	\N
b56c3506-7589-42e1-843c-c19bd39738fd	387ad249-ba28-4114-8f62-473e0f04605a	2067958b-4811-416e-b4e9-66d7af6a9386	1.000	500.00	Queso Camarón	\N	\N	\N
c93fbae9-eb22-4a7a-acce-b0637a864935	387ad249-ba28-4114-8f62-473e0f04605a	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	1.000	250.00	Sopaipillas	\N	\N	\N
6778ffeb-fc6e-4ba2-9377-629556d334dc	387ad249-ba28-4114-8f62-473e0f04605a	55ba0f2e-19a9-4baf-af01-206f1d383c35	1.000	1490.00	Chocolate 100 g	800.0000	\N	\N
2440a5ea-8dec-44d7-9b71-0661b0002e05	b824f4ce-8e34-4e70-87e9-d80201779a74	2067958b-4811-416e-b4e9-66d7af6a9386	1.000	500.00	Queso Camarón	\N	\N	\N
7b4f0b8e-cac3-4c0b-9927-0d183d3c354f	b824f4ce-8e34-4e70-87e9-d80201779a74	80416212-3e42-454a-994c-2b36eb80a2b6	2.000	2590.00	Mantequilla 250 g	1600.0000	\N	\N
2ad152db-9af2-4880-81b4-02d93a2f2301	c7f0ae35-35d5-4267-93f2-faf82be9611d	01990113-9f5d-40b0-ae8c-b23a0596316e	0.305	1800.00	Marraqueta	900.0000	\N	\N
f49098f3-2a1c-44c1-922f-38670fadc64b	c7f0ae35-35d5-4267-93f2-faf82be9611d	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	0.803	1900.00	Hallulla	950.0000	\N	\N
f70f8a57-9f29-490d-8b3a-75d42baac0f6	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	c47435e0-3b32-4d7c-bcb9-99622d78dd17	3.000	500.00	Queso	\N	\N	\N
adf8440f-ee19-41cc-80ac-b7e353194ec0	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	6cc50dea-8999-4ebb-a63e-34fabe0089a0	3.000	12000.00	Kuchen de Yogur	\N	\N	\N
39348362-2d17-4331-9929-dff785620526	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	83c7dc76-45d1-4ffe-8e95-0199b9519dc7	3.000	3000.00	Pasteles de Hojas	\N	\N	\N
85774a7f-403e-466c-96ee-302b21578f4f	f3b9b2a5-18e0-42fa-8d62-7b8af2b433fb	05a0d6f0-5852-4499-a0ed-3d01288926da	3.000	1390.00	Azúcar 1 kg	900.0000	\N	\N
d93b6dc5-68b8-412b-a851-c23f84b2ef6e	af373556-4237-4ac1-941f-9e96db7502c0	55ba0f2e-19a9-4baf-af01-206f1d383c35	2.000	1490.00	Chocolate 100 g	800.0000	\N	\N
09d1810e-f3c6-4dae-b2a1-726f485cf6ad	af373556-4237-4ac1-941f-9e96db7502c0	f43dc873-1f0b-4c78-9a87-08c437c43ebd	1.000	500.00	Pollo Marrón	\N	\N	\N
0d42d3ce-0088-49b2-b635-1cd9e80b2967	af373556-4237-4ac1-941f-9e96db7502c0	5c3d96ff-46e2-45d3-90c3-121631149c7c	1.000	5990.00	Café instantáneo 170 g	3900.0000	\N	\N
fed44ca4-8db1-4143-97b8-3b50941b1564	af373556-4237-4ac1-941f-9e96db7502c0	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	1.000	500.00	Mechada Queso	\N	\N	\N
24b4b141-bc7d-4956-b01d-6a46b0394a7a	c5bdab8f-b535-4756-9ec3-10e93c5acd83	e049ad14-cd8e-4529-b6c7-dbb0a3c51c41	1.000	1190.00	Leche entera 1 L	780.0000	\N	\N
820d663c-c226-4f41-a52d-eab5dcdd4229	c5bdab8f-b535-4756-9ec3-10e93c5acd83	f43dc873-1f0b-4c78-9a87-08c437c43ebd	1.000	500.00	Pollo Marrón	\N	\N	\N
401a232e-3161-401c-bbe6-b9dcdbf5323f	c5bdab8f-b535-4756-9ec3-10e93c5acd83	75806c77-fee7-43db-a449-8b58537d63c4	1.000	350.00	Pan amasado (unidad)	150.0000	\N	\N
1b0cd880-988e-476f-be89-f5680ddfd745	c5bdab8f-b535-4756-9ec3-10e93c5acd83	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	3.000	500.00	Pino	\N	\N	\N
4f811483-af2e-4c13-8a20-b52f21e2bb50	b29e03e2-f895-49d7-908e-6ff4787986df	70249221-9188-4f05-b47c-59e20493608f	3.000	850.00	Galletas de vino 150 g	450.0000	\N	\N
e97e03d7-dbdb-46dc-aa8e-63af9baef7e3	452c5b51-b3be-4ae8-9f05-4e71f652f2d6	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	1.000	500.00	Pino	\N	\N	\N
e4a1118b-277d-4c24-9910-7d02689f8061	452c5b51-b3be-4ae8-9f05-4e71f652f2d6	55ba0f2e-19a9-4baf-af01-206f1d383c35	3.000	1490.00	Chocolate 100 g	800.0000	\N	\N
f8c7a640-3f3c-445a-8942-e8b4371cc755	27a52675-65a5-428e-b782-969302f29f8c	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	1.000	500.00	Pino	\N	\N	\N
2017581e-2e61-46d6-89ff-dfe91f1e466a	27a52675-65a5-428e-b782-969302f29f8c	70249221-9188-4f05-b47c-59e20493608f	1.000	850.00	Galletas de vino 150 g	450.0000	\N	\N
113e552e-f672-474e-b432-8aa6ade293d2	27a52675-65a5-428e-b782-969302f29f8c	5c3d96ff-46e2-45d3-90c3-121631149c7c	2.000	5990.00	Café instantáneo 170 g	3900.0000	\N	\N
4c0d96cf-6922-41d6-9ba4-43008005944d	7c757a95-7e21-402f-8bc0-21b37f595dbc	5c3d96ff-46e2-45d3-90c3-121631149c7c	1.000	5990.00	Café instantáneo 170 g	3900.0000	\N	\N
393d2c74-caf6-4261-bfc4-02fe8a8a37d2	7c757a95-7e21-402f-8bc0-21b37f595dbc	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	1.200	1900.00	Hallulla	950.0000	\N	\N
b16601e9-fa87-4a85-bae2-9ba07ffcf86d	7c757a95-7e21-402f-8bc0-21b37f595dbc	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	3.000	700.00	Pajaritos	\N	\N	\N
c0614fb6-8071-47b8-9a08-9cb08631ca69	7c757a95-7e21-402f-8bc0-21b37f595dbc	c47435e0-3b32-4d7c-bcb9-99622d78dd17	2.000	500.00	Queso	\N	\N	\N
8ca4dd58-838e-4ad7-a504-3a4796689ca0	c12621bc-81bb-4777-a44e-f12a113c99a6	9286479b-24f4-4205-b019-12cbebda0d3b	1.000	1890.00	Coca-Cola 1,5 L	1100.0000	\N	\N
c0ed67ed-01b2-4876-8882-a25319b67691	c12621bc-81bb-4777-a44e-f12a113c99a6	34e66eb7-7572-4792-a659-77ffa60456fe	3.000	250.00	Calzones Rotos	\N	\N	\N
2eeb0418-00fa-4fc9-93d5-fbd22b349f66	7144fbe8-a749-49bf-a424-719848676bb7	01910ce5-2441-4c7c-a2da-6869b31b3827	3.000	12000.00	Tartaletas y Pie de Limón	\N	\N	\N
52706101-0862-4a3f-b475-b2b1d75b2f71	d0b6b69d-d88f-4218-9128-c047b30aad68	6cc50dea-8999-4ebb-a63e-34fabe0089a0	2.000	12000.00	Kuchen de Yogur	\N	\N	\N
815f11cf-5057-4c21-8d94-0d707d119c2f	53f45225-a77d-459a-8c7c-76a1fe297024	70249221-9188-4f05-b47c-59e20493608f	1.000	850.00	Galletas de vino 150 g	450.0000	\N	\N
c18c5712-7547-4213-889f-686318849fb3	53f45225-a77d-459a-8c7c-76a1fe297024	01910ce5-2441-4c7c-a2da-6869b31b3827	3.000	12000.00	Tartaletas y Pie de Limón	\N	\N	\N
4ca25e1b-81ee-4e1e-82d3-171dd89150d3	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	1.000	500.00	Mechada Queso	\N	\N	\N
312470ec-d30d-454d-bc80-c46f01207e76	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	80416212-3e42-454a-994c-2b36eb80a2b6	1.000	2590.00	Mantequilla 250 g	1600.0000	\N	\N
224b4926-61d2-4507-8891-5e100a60ff46	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	2.000	500.00	Pino	\N	\N	\N
99bf136a-9509-45a8-b311-51009ec47588	0efaf4b3-42e6-4771-99b3-161711af9994	7ad3baf4-0c5b-4a4f-ab57-3848584c37ca	2.000	450.00	Yogur frutilla 125 g	230.0000	\N	\N
b32446d4-9495-4401-a24e-62e55826c07f	0efaf4b3-42e6-4771-99b3-161711af9994	9286479b-24f4-4205-b019-12cbebda0d3b	2.000	1890.00	Coca-Cola 1,5 L	1100.0000	\N	\N
42ceb3f8-5dba-4d59-812f-edfb0eb64f29	7a7ee2aa-8478-487f-8e28-4b07d6f2e1b1	617c5019-9616-4ec4-a48f-a082308b20c9	2.000	2500.00	Pasteles de Selva Negra	\N	\N	\N
4a7dbd48-8256-4db9-a464-a693aa1592cb	975f6bb8-ae20-48a0-8bbb-95199f8e9bad	6cc50dea-8999-4ebb-a63e-34fabe0089a0	2.000	12000.00	Kuchen de Yogur	\N	\N	\N
70c460e5-decd-4621-8a65-13cc1dd9ea82	975f6bb8-ae20-48a0-8bbb-95199f8e9bad	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	2.000	500.00	Pino	\N	\N	\N
454c7ae1-5508-45e7-8752-cfff407dca07	a6c58baf-277d-4c32-b6c6-ad7a125448f0	70249221-9188-4f05-b47c-59e20493608f	1.000	850.00	Galletas de vino 150 g	450.0000	\N	\N
c8cb22c2-d411-45ec-9859-bd63987cbb9c	a6c58baf-277d-4c32-b6c6-ad7a125448f0	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	1.000	700.00	Pajaritos	\N	\N	\N
2a7c8f0f-cabb-4b9f-8827-74ea1e9a846b	a6c58baf-277d-4c32-b6c6-ad7a125448f0	80416212-3e42-454a-994c-2b36eb80a2b6	2.000	2590.00	Mantequilla 250 g	1600.0000	\N	\N
\.


--
-- Data for Name: sales; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.sales (id, total_amount, net_amount, sale_date, customer_id, employee_id, payment_method, huella) FROM stdin;
452c5b51-b3be-4ae8-9f05-4e71f652f2d6	4970.00	4176.47	2026-12-14 19:41:28.453314+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	62d8c6d405a2a9388c211ab7e26e66c31fbe51a308d2608c7b342adf32570678
27a52675-65a5-428e-b782-969302f29f8c	13330.00	11201.68	2026-12-14 19:41:28.474171+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	transferencia	ae57851fdb02caa8e91464f29f6ce722e7556fdc7af715b420c87bb5c4b43a1c
7c757a95-7e21-402f-8bc0-21b37f595dbc	11370.00	9554.62	2026-12-14 19:41:28.496296+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	8e299425490023b1918c0f680ffde9e2ed2fe17cf36cfbf3ecbff77248b27204
c12621bc-81bb-4777-a44e-f12a113c99a6	2640.00	2218.49	2026-12-14 19:41:28.52311+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	e8950719b07ce317c9d6f771fa207f1076939f4d4c5e1bb183e12d17b1af9e62
7144fbe8-a749-49bf-a424-719848676bb7	36000.00	30252.10	2026-12-14 19:41:28.540471+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	89546e1d07130a6c0ee19f3b5a3b9d05ea0081ea2293a328d5f38aded429bcfb
d0b6b69d-d88f-4218-9128-c047b30aad68	24000.00	20168.07	2026-12-14 19:41:28.558385+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	9b08a8711559b1689131ddd42827bc638d9b35c70b1cc2309777453869fb5cf4
53f45225-a77d-459a-8c7c-76a1fe297024	36850.00	30966.39	2026-12-14 19:41:28.592961+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	3b9668425e64809b769127dd03564f3cdd1778242c1889135abe75ee368c7be3
12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	4090.00	3436.97	2026-12-14 19:41:28.615392+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	ddc2f128e5ed42afec6f1e28329bbbb015a8c8185d2d8165125f948f4b46ae28
0efaf4b3-42e6-4771-99b3-161711af9994	4680.00	3932.77	2026-12-14 19:41:28.635778+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	e868946dcb9d659c475e03b189a29504b04c3803e8b04521790174fc9863a18f
7a7ee2aa-8478-487f-8e28-4b07d6f2e1b1	5000.00	4201.68	2026-12-14 19:41:28.658908+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	f8cb236e8dd98cdc390c69a93bb494b33a8c91bbb32d76493afb4fe055c2260c
975f6bb8-ae20-48a0-8bbb-95199f8e9bad	25000.00	21008.40	2026-12-14 19:41:28.67548+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	516b53f079645390e791be4731c28be2248c5e5f98331ac991bb1f4f2790a523
a6c58baf-277d-4c32-b6c6-ad7a125448f0	6730.00	5655.46	2026-12-14 19:41:28.697149+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	9adf2f0390e3eb319012295d730a919ccbd5fc908cea389539892d5d2759b553
af91c813-be9f-4b64-8e89-0b0998195e37	3490.00	2932.77	2026-12-08 20:34:28.196987+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	12b006bc732f17f3c4f9f22ee6895fe1c74ec1e764a54a88e446a4e195231f9f
fde20c91-83c8-4d96-a9f7-a30957c6e6c9	1890.00	1588.24	2026-12-09 18:08:19.353553+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	c971a56474c6f1192c2f98278e0302a820bdfc5719f28164737c82718c68857f
9b8e3d0d-00f8-418c-94d9-137e74b5704d	16350.00	13739.50	2026-12-10 18:34:38.055554+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	transferencia	39728404d8022b4c5d0203a1f1000d37eb9683513624f3a0c68bbb50e275ca6d
42d7d262-6a2d-4dfe-abf6-eb5563a45b38	3870.00	3252.10	2026-12-11 18:31:48.750323+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	79f84518551dc9ca26e057e1c47b97a8afda9f18e1fe8b44a791d32d2d20a02b
e3df643b-400c-45d1-bf77-71e2bb0dddee	2500.00	2100.84	2026-12-12 14:56:08.697771+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	040e4dcd53c558a3101ff7a36b39b6f2b73ee3e52d2d1220ba9a3377dbd7f84d
3cc37b88-b2c4-4846-b3f5-c5f0b0a6e6cb	2580.00	2168.07	2026-12-13 21:39:31.101305+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	241d1f1f3e84fc945008e817d336b63a5106a063afe2748a36fcf2d8aa9e3297
1caf624a-67bb-4073-8339-6bad6961724d	5370.00	4512.61	2026-12-07 19:02:15.773582+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	f280c1c8dcbf84bcf2a1d2440648646289b825c5665f11bb8697690653feced1
62ba5b93-f40a-49e6-a542-61aeca4778e4	2700.00	2268.91	2026-12-08 13:06:09.34657+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	34330a2b8869336cf5da810a8b9a486029919d7716e44bc12c107d239c3268e4
da754633-67de-40cf-8f23-dab9fa7e2edb	500.00	420.17	2026-12-09 17:44:45.207652+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	2cdd552d5c93d085f018809413ed7334b61f4840a2948969e417fa1f977ae549
819c2e5e-3038-48d4-9dee-788dddc26618	28770.00	24176.47	2026-12-10 12:01:33.154051+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	48c09d621885bbf4ff9e3e4edba7e71ea1649e0a0e93675b1be9d7e9d4e6413b
c24371bc-7aed-44af-898b-6a1e4fa32f2a	5270.00	4428.57	2026-12-11 13:07:29.029187+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	8566dc06f6a90c8caedf37fd14d0fef6b9cd2543259f2b08e46af971be901684
92e633d7-da2f-4013-9e27-1fc411ddedaf	38230.00	32126.05	2026-12-12 16:58:49.926452+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	0c927619db048026a9a7da82b627a29229c3ac40e7ab7d6a8267d8a6a70c4d17
6211a249-c73d-4e4a-8aaf-892fa10bae7f	21960.00	18453.78	2026-12-13 18:01:05.314621+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	a7020c7a31084f7563cdfcde858a0b10deda4d9f521ed70d961605a5eb88d0e6
e53b96ec-f287-40eb-bd59-8b537da4978e	27600.00	23193.28	2026-12-07 15:04:31.198621+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	1a50e73d660ce30b4ee6c80fa27fd9219ee7a4bc0cf72bac495ca268c558ee8a
0f237a6e-9b0c-4962-9320-1b0d7e7c6bed	2200.00	1848.74	2026-12-08 15:19:18.498488+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	transferencia	c332f4cd92c7e2b9435543e0e4f8d0ded4c068c941bcdca45e9de097b39093f5
5a838901-2a7b-4cf4-86c5-81e53be23064	41000.00	34453.78	2026-12-09 19:21:33.339831+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	4bfa79626540b2f3879797088ad214a40fb7ba46dfa35ede6ad53c69bcdd1d6f
c7050144-163a-491d-b720-4497eb888c45	17574.00	14768.07	2026-12-10 19:31:20.086863+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	493c7dd478fffe733f00174ee60c51d215b628ec97648882207279e3002ea1a5
b9596119-2053-4221-8316-0da607cca4fd	5990.00	5033.61	2026-12-11 15:04:49.660302+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	f75f4b754830e695dd8833a1bbec2732f105175a04ef8688affe59c3d3c0d522
50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	30180.00	25361.34	2026-12-12 21:30:15.96514+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	54522364428dd0fb3e1e690e5b3221632c13d9bac052b398faaac7ea67f2ad9c
de588097-79fb-4db4-9241-f04762201caf	6197.00	5207.56	2026-12-13 18:54:39.398913+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	eb9dcdfc8c4f4d5b947338d5d95a36bf07a2dd0df002c084859f471ae1d36057
387ad249-ba28-4114-8f62-473e0f04605a	2240.00	1882.35	2026-12-07 21:33:45.22258+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	a6c9ef8f959809ec01701ba94e63a011a5d2c718f118b6a2d38e281ef07b799a
b824f4ce-8e34-4e70-87e9-d80201779a74	5680.00	4773.11	2026-12-08 14:18:17.266348+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	895665a38d48c59328fd593ac1645b4b83c3146c2625cc66203f94b9397a8402
c7f0ae35-35d5-4267-93f2-faf82be9611d	2075.00	1743.70	2026-12-09 20:40:04.470895+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	2d6fefb7367ab1a2c9f9abdf63e8039b5d113f00446603f7ba8cd1056e001d55
1372d6d3-e5d1-47bc-b572-2d1bfd342a95	46500.00	39075.63	2026-12-10 14:56:13.851922+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	124d68a5d582b316ff6be817840cc67183fe1ee291aea62b302af201eae5c619
f3b9b2a5-18e0-42fa-8d62-7b8af2b433fb	4170.00	3504.20	2026-12-11 21:27:22.102197+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	tarjeta	b593be64d24eb875c7c4689f2c37f6c429425d9763b0679188f6cd94c765b1b3
af373556-4237-4ac1-941f-9e96db7502c0	9970.00	8378.15	2026-12-12 17:45:10.003136+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	transferencia	2ff0bb5d3ea707cfbf08099cc48e59dba6851c6429da6c16e70ebf96217267b8
c5bdab8f-b535-4756-9ec3-10e93c5acd83	3540.00	2974.79	2026-12-13 21:24:24.502494+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	2781b2e9600a01c1ff6fd2f855b9a0649b3f71b1bd3f142bd543a5eed90b7800
b29e03e2-f895-49d7-908e-6ff4787986df	2550.00	2142.86	2026-12-07 19:55:48.820574+00	\N	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	efectivo	5377dc04a1a764ad5bad86c5ab1d87ca7c938779d7544d13eb006b549b64e9b2
\.


--
-- Data for Name: settings; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.settings (key, value, description) FROM stdin;
tax_rate	19	Porcentaje de IVA
printer_name	Impresora_Caja	Nombre de la impresora térmica
shop_name	POS Panchita	Nombre del negocio
shop_address	Dirección del Local	Dirección comercial
default_margin_pct	40	Margen por defecto cuando la categoría no define uno
analysis_window_days	30	Ventana de días para calcular la demanda en reposición
anomaly_factor	4	Múltiplo del promedio sobre el cual una venta se considera anomalía
anomaly_cap	3	Tope al que se recorta una venta anómala
safety_stock_cap_days	30	Tope en días del colchón de stock de seguridad
deactivate_on_zero_stock	false	Desactivar el producto al llegar a stock 0. En false para que siga apareciendo en las recomendaciones de compra
default_lead_time	2	Días de entrega por defecto de un proveedor
default_order_cycle	7	Días entre pedidos por defecto de un proveedor
\.


--
-- Data for Name: sii_sesiones; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.sii_sesiones (id, cookies, abierta_en, proceso) FROM stdin;
\.


--
-- Data for Name: stock_movements; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.stock_movements (id, product_id, quantity_change, reason, reference_id, employee_id, notes, old_stock, new_stock, created_at) FROM stdin;
8f92ff94-a80d-4cdd-b293-cc539dc4fa68	c47435e0-3b32-4d7c-bcb9-99622d78dd17	-1.000	venta	af91c813-be9f-4b64-8e89-0b0998195e37	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.606046+00
3d3dc7d5-cec5-40c5-b26c-8531cfe87446	55ba0f2e-19a9-4baf-af01-206f1d383c35	-1.000	venta	af91c813-be9f-4b64-8e89-0b0998195e37	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.606046+00
e2ea7ba7-5a54-40c3-8f4c-c3bbc1ee8e4d	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	-3.000	venta	af91c813-be9f-4b64-8e89-0b0998195e37	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.606046+00
9da6ede8-abc9-4a6d-96f8-15ac875a1bc7	9286479b-24f4-4205-b019-12cbebda0d3b	-1.000	venta	fde20c91-83c8-4d96-a9f7-a30957c6e6c9	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.672827+00
3ad6cfe2-db80-406b-aae4-d83d8101c0df	c808fd48-5882-4efc-9be5-f7d86d01a650	-2.000	venta	9b8e3d0d-00f8-418c-94d9-137e74b5704d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.69337+00
cb8b4bb1-e7d9-498a-aeb4-726420a0ca9f	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	-1.000	venta	9b8e3d0d-00f8-418c-94d9-137e74b5704d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.69337+00
a4beb49c-8702-47b6-984e-7574d86c5f9f	80416212-3e42-454a-994c-2b36eb80a2b6	-3.000	venta	9b8e3d0d-00f8-418c-94d9-137e74b5704d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.69337+00
ef6e1052-d71f-4819-8843-69cae7abd63e	1da15436-6505-4eac-947e-c618d915ab27	-1.000	venta	9b8e3d0d-00f8-418c-94d9-137e74b5704d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.69337+00
37be9970-4d3d-4f3e-9e2b-3344be45a648	b6accb06-eaf7-4b88-a73d-87c2f530ea46	-3.000	venta	42d7d262-6a2d-4dfe-abf6-eb5563a45b38	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.723195+00
5ae2de46-1f53-42e3-a0b5-07863d08b332	1e91d2e5-ff19-497d-b396-e7e544b77bbc	-1.000	venta	e3df643b-400c-45d1-bf77-71e2bb0dddee	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.746108+00
0ccd15e4-1af8-40e4-83be-4ed9bbf3b6db	1da15436-6505-4eac-947e-c618d915ab27	-2.000	venta	e3df643b-400c-45d1-bf77-71e2bb0dddee	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.746108+00
bb740685-0070-491b-9945-56fe27b1f3b0	b6accb06-eaf7-4b88-a73d-87c2f530ea46	-2.000	venta	3cc37b88-b2c4-4846-b3f5-c5f0b0a6e6cb	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.770012+00
42fc88da-fbc0-4d70-817c-09bfdfe62c3e	f43dc873-1f0b-4c78-9a87-08c437c43ebd	-3.000	venta	1caf624a-67bb-4073-8339-6bad6961724d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.788051+00
98901a81-105a-4a93-8038-aaf3f7adccd1	b6accb06-eaf7-4b88-a73d-87c2f530ea46	-3.000	venta	1caf624a-67bb-4073-8339-6bad6961724d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.788051+00
008326a6-619b-4f40-a3ed-2d0233b32f5f	1da15436-6505-4eac-947e-c618d915ab27	-3.000	venta	62ba5b93-f40a-49e6-a542-61aeca4778e4	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.812253+00
aa9945cb-ba60-4fb2-8fd9-74eb513a8026	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-1.000	venta	da754633-67de-40cf-8f23-dab9fa7e2edb	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.829356+00
70fa0b8b-9776-4e17-9de5-2f7358cdc461	01910ce5-2441-4c7c-a2da-6869b31b3827	-2.000	venta	819c2e5e-3038-48d4-9dee-788dddc26618	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.84839+00
b4ab283e-f9ca-415f-b7a8-b37df8797d18	75806c77-fee7-43db-a449-8b58537d63c4	-2.000	venta	819c2e5e-3038-48d4-9dee-788dddc26618	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.84839+00
59730bdc-b086-443e-aea5-923438b59754	05a0d6f0-5852-4499-a0ed-3d01288926da	-2.000	venta	819c2e5e-3038-48d4-9dee-788dddc26618	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.84839+00
0100f870-9a50-470c-97e1-23f860de9aed	b6accb06-eaf7-4b88-a73d-87c2f530ea46	-1.000	venta	819c2e5e-3038-48d4-9dee-788dddc26618	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.84839+00
792bd3e6-7cf0-4ce6-986e-a69be85ff3d5	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	-2.000	venta	c24371bc-7aed-44af-898b-6a1e4fa32f2a	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.878921+00
49fbc0a8-5a0c-465d-9676-dde7dddc631a	b6accb06-eaf7-4b88-a73d-87c2f530ea46	-3.000	venta	c24371bc-7aed-44af-898b-6a1e4fa32f2a	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.878921+00
78d6de53-b356-4000-b963-bef6e4454e00	9c306f7b-b352-4e5c-92b3-2a05db799974	-3.000	venta	92e633d7-da2f-4013-9e27-1fc411ddedaf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.902409+00
a5aac3ac-2c24-4924-a01f-3323f2f0101c	05a0d6f0-5852-4499-a0ed-3d01288926da	-1.000	venta	92e633d7-da2f-4013-9e27-1fc411ddedaf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.902409+00
50c480ea-425b-43e6-b27d-9103bae921ed	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	-0.442	venta	92e633d7-da2f-4013-9e27-1fc411ddedaf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.902409+00
1b5d56c2-0123-40c0-8a7c-40b807136c32	c47435e0-3b32-4d7c-bcb9-99622d78dd17	-1.000	venta	6211a249-c73d-4e4a-8aaf-892fa10bae7f	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.928533+00
b0db8090-d507-4000-97d9-eec84501f739	5c3d96ff-46e2-45d3-90c3-121631149c7c	-3.000	venta	6211a249-c73d-4e4a-8aaf-892fa10bae7f	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.928533+00
5000cf5f-bf14-4ef2-baea-336fede312cb	c808fd48-5882-4efc-9be5-f7d86d01a650	-1.000	venta	6211a249-c73d-4e4a-8aaf-892fa10bae7f	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.928533+00
1bdb2cc3-dfb8-4d4e-a909-3f5e29b2a615	75806c77-fee7-43db-a449-8b58537d63c4	-3.000	venta	e53b96ec-f287-40eb-bd59-8b537da4978e	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.955227+00
aee61c9b-e176-4400-9472-d87d3ed4c366	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-2.000	venta	e53b96ec-f287-40eb-bd59-8b537da4978e	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.955227+00
f8b7cae6-3d52-459d-b842-fa0f4f8528b1	70249221-9188-4f05-b47c-59e20493608f	-3.000	venta	e53b96ec-f287-40eb-bd59-8b537da4978e	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.955227+00
1888b735-1cb1-45bc-9361-3fcfbe80ebdf	30827e97-dade-44e2-bcde-727b83374cef	-1.000	venta	0f237a6e-9b0c-4962-9320-1b0d7e7c6bed	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.975555+00
d365e8ac-d356-4882-9c30-228d2041f5e4	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-3.000	venta	5a838901-2a7b-4cf4-86c5-81e53be23064	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.990768+00
85ba6801-2402-4ba0-9eb9-d4d98ffd920c	2067958b-4811-416e-b4e9-66d7af6a9386	-3.000	venta	5a838901-2a7b-4cf4-86c5-81e53be23064	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.990768+00
1816a87c-3ca3-489a-bc8c-415872569773	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	-2.000	venta	5a838901-2a7b-4cf4-86c5-81e53be23064	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.990768+00
3051388e-d5c9-4dc3-8355-a0079a6e07b0	1e91d2e5-ff19-497d-b396-e7e544b77bbc	-3.000	venta	5a838901-2a7b-4cf4-86c5-81e53be23064	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:27.990768+00
d28a395d-54dd-4964-b4e4-f9405b12553c	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	-1.102	venta	c7050144-163a-491d-b720-4497eb888c45	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.015134+00
0da71e5f-3e0c-43dc-b432-2c128d159035	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-1.000	venta	c7050144-163a-491d-b720-4497eb888c45	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.015134+00
4a54d562-c649-47a0-bb80-05717df71eb7	55ba0f2e-19a9-4baf-af01-206f1d383c35	-2.000	venta	c7050144-163a-491d-b720-4497eb888c45	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.015134+00
1a50bce1-466c-4d88-bab7-9e35bf4fe7b9	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	-2.000	venta	c7050144-163a-491d-b720-4497eb888c45	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.015134+00
c1eea8ca-a7d8-4732-b748-4620e51712a2	5c3d96ff-46e2-45d3-90c3-121631149c7c	-1.000	venta	b9596119-2053-4221-8316-0da607cca4fd	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.04239+00
07f19649-d2e3-401a-b45a-7d8699bfa8eb	c47435e0-3b32-4d7c-bcb9-99622d78dd17	-2.000	venta	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.056794+00
5210a3d4-82c3-4653-9f63-4e9c8716822b	9c306f7b-b352-4e5c-92b3-2a05db799974	-2.000	venta	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.056794+00
2f1ed538-cb03-4914-801f-13cf0e8b0902	80416212-3e42-454a-994c-2b36eb80a2b6	-2.000	venta	50e3c7eb-c1ae-4ab2-9602-954dfbe651b7	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.056794+00
cca365b5-77d3-469a-95a0-32f6b068bc84	55ba0f2e-19a9-4baf-af01-206f1d383c35	-1.000	venta	de588097-79fb-4db4-9241-f04762201caf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.078085+00
02261727-20e8-43c3-9d0d-f06336eae8ab	1da15436-6505-4eac-947e-c618d915ab27	-2.000	venta	de588097-79fb-4db4-9241-f04762201caf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.078085+00
5f5b4cd7-cd61-4d56-b404-a5039c7d4807	01990113-9f5d-40b0-ae8c-b23a0596316e	-1.337	venta	de588097-79fb-4db4-9241-f04762201caf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.078085+00
c574dc1d-6910-4ffd-84b3-4711fa10a6e7	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	-2.000	venta	de588097-79fb-4db4-9241-f04762201caf	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.078085+00
bbfe0289-f5dc-4f63-a4c8-f6da0ea37643	2067958b-4811-416e-b4e9-66d7af6a9386	-1.000	venta	387ad249-ba28-4114-8f62-473e0f04605a	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.102745+00
27447194-4558-4145-a9a5-50c0217404d2	07f9f6fd-4bca-4ba6-ae63-ecfc3a22bf12	-1.000	venta	387ad249-ba28-4114-8f62-473e0f04605a	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.102745+00
2cc7475e-0471-4dee-9f23-5b598fa45a17	55ba0f2e-19a9-4baf-af01-206f1d383c35	-1.000	venta	387ad249-ba28-4114-8f62-473e0f04605a	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.102745+00
785aa0c7-d8b9-4954-87f2-e1adcb766242	2067958b-4811-416e-b4e9-66d7af6a9386	-1.000	venta	b824f4ce-8e34-4e70-87e9-d80201779a74	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.124496+00
4b9d7a39-3c4f-4269-b893-7cfc54902340	80416212-3e42-454a-994c-2b36eb80a2b6	-2.000	venta	b824f4ce-8e34-4e70-87e9-d80201779a74	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.124496+00
f4ded111-4743-4d27-b3ff-4c1e80cbc25f	01990113-9f5d-40b0-ae8c-b23a0596316e	-0.305	venta	c7f0ae35-35d5-4267-93f2-faf82be9611d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.140747+00
d16c5c74-eb34-45f2-bf51-2d4d8f63001d	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	-0.803	venta	c7f0ae35-35d5-4267-93f2-faf82be9611d	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.140747+00
5a12b6b3-4ea4-4c63-8215-481b40800e2e	c47435e0-3b32-4d7c-bcb9-99622d78dd17	-3.000	venta	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.158752+00
abc771df-59e9-4b51-bca2-4c3d74bb4f10	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-3.000	venta	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.158752+00
1877d2e8-133a-4452-9bf4-c4a3a186505b	83c7dc76-45d1-4ffe-8e95-0199b9519dc7	-3.000	venta	1372d6d3-e5d1-47bc-b572-2d1bfd342a95	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.158752+00
7c7f86e2-deb5-43ca-b57b-50cafbaace1c	05a0d6f0-5852-4499-a0ed-3d01288926da	-3.000	venta	f3b9b2a5-18e0-42fa-8d62-7b8af2b433fb	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.184253+00
45e5a838-4dff-4e0b-9884-736a957ad2e4	55ba0f2e-19a9-4baf-af01-206f1d383c35	-2.000	venta	af373556-4237-4ac1-941f-9e96db7502c0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.198631+00
2a811be9-7c66-43eb-98eb-5330df1fee51	f43dc873-1f0b-4c78-9a87-08c437c43ebd	-1.000	venta	af373556-4237-4ac1-941f-9e96db7502c0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.198631+00
09d2e7bd-f7e0-4d63-a0d1-5df07bda2114	5c3d96ff-46e2-45d3-90c3-121631149c7c	-1.000	venta	af373556-4237-4ac1-941f-9e96db7502c0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.198631+00
0ba57c37-5d44-4a7f-a29f-329f6f10589b	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	-1.000	venta	af373556-4237-4ac1-941f-9e96db7502c0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.198631+00
7f9f95f2-64eb-4662-9a05-6c2bd73fdaa7	e049ad14-cd8e-4529-b6c7-dbb0a3c51c41	-1.000	venta	c5bdab8f-b535-4756-9ec3-10e93c5acd83	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.252106+00
c8e391ce-e822-485f-8041-b1d9915f9cd9	f43dc873-1f0b-4c78-9a87-08c437c43ebd	-1.000	venta	c5bdab8f-b535-4756-9ec3-10e93c5acd83	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.252106+00
6440c89e-5509-4d0d-b02d-37339d6ec889	75806c77-fee7-43db-a449-8b58537d63c4	-1.000	venta	c5bdab8f-b535-4756-9ec3-10e93c5acd83	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.252106+00
aa1ad996-037e-4c4c-ace6-d9d8bd5ce054	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-3.000	venta	c5bdab8f-b535-4756-9ec3-10e93c5acd83	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.252106+00
2c305995-9404-433c-9445-84eee67b5f53	70249221-9188-4f05-b47c-59e20493608f	-3.000	venta	b29e03e2-f895-49d7-908e-6ff4787986df	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.286038+00
6f1f4667-5f6a-4a55-aa67-8c4590872e38	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-1.000	venta	452c5b51-b3be-4ae8-9f05-4e71f652f2d6	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.453314+00
3752a948-8f10-47d5-a3b1-145d06df5264	55ba0f2e-19a9-4baf-af01-206f1d383c35	-3.000	venta	452c5b51-b3be-4ae8-9f05-4e71f652f2d6	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.453314+00
6409d0d1-64a2-438f-ad6d-269355cd2b7c	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-1.000	venta	27a52675-65a5-428e-b782-969302f29f8c	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.474171+00
03b82ab1-3464-4571-9b4c-93901979cc66	70249221-9188-4f05-b47c-59e20493608f	-1.000	venta	27a52675-65a5-428e-b782-969302f29f8c	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.474171+00
3ec7516b-a039-40d8-b219-3ee2c16d1a6b	5c3d96ff-46e2-45d3-90c3-121631149c7c	-2.000	venta	27a52675-65a5-428e-b782-969302f29f8c	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.474171+00
b8224a5a-568e-4137-ac3b-d4454efed54a	5c3d96ff-46e2-45d3-90c3-121631149c7c	-1.000	venta	7c757a95-7e21-402f-8bc0-21b37f595dbc	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.496296+00
c2d85f9b-3408-4667-a2c7-bde4655b436a	01d57ef1-358e-4e4c-bb74-7ff8b56f64a4	-1.200	venta	7c757a95-7e21-402f-8bc0-21b37f595dbc	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.496296+00
a44a0b2b-f805-4584-80e8-125831c0408c	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	-3.000	venta	7c757a95-7e21-402f-8bc0-21b37f595dbc	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.496296+00
83469fb7-79b5-4744-ae44-96f3d21916f0	c47435e0-3b32-4d7c-bcb9-99622d78dd17	-2.000	venta	7c757a95-7e21-402f-8bc0-21b37f595dbc	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.496296+00
5f01773f-2a40-4e4d-b7cc-2eab36c98269	9286479b-24f4-4205-b019-12cbebda0d3b	-1.000	venta	c12621bc-81bb-4777-a44e-f12a113c99a6	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.52311+00
11dd4e1a-ad6c-475a-be45-e4974bee991a	34e66eb7-7572-4792-a659-77ffa60456fe	-3.000	venta	c12621bc-81bb-4777-a44e-f12a113c99a6	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.52311+00
33b148eb-eeec-4f2d-9362-45efd76dd7a6	01910ce5-2441-4c7c-a2da-6869b31b3827	-3.000	venta	7144fbe8-a749-49bf-a424-719848676bb7	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.540471+00
82fe2850-a699-48c4-a373-efb3cf00d9fc	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-2.000	venta	d0b6b69d-d88f-4218-9128-c047b30aad68	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.558385+00
702b129f-627d-4ff3-8ec7-5bf22b767dfd	70249221-9188-4f05-b47c-59e20493608f	-1.000	venta	53f45225-a77d-459a-8c7c-76a1fe297024	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.592961+00
037d6509-7c34-4aa5-bece-c59b6e97b1a5	01910ce5-2441-4c7c-a2da-6869b31b3827	-3.000	venta	53f45225-a77d-459a-8c7c-76a1fe297024	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.592961+00
6225b0c8-f602-455b-bcfd-a22cbe2a62b3	b7b7cbc5-74cf-4666-bdb1-89e5420a4b61	-1.000	venta	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.615392+00
0b51efb7-6680-4df6-9f10-8b846fcf163f	80416212-3e42-454a-994c-2b36eb80a2b6	-1.000	venta	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.615392+00
f1d626f8-ef54-4c77-ab8b-9d4bad6d1d57	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-2.000	venta	12b3238d-c3f9-4b0c-807b-f08e4f1ff63b	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.615392+00
041b054c-c676-47b2-a88b-f6e733173092	7ad3baf4-0c5b-4a4f-ab57-3848584c37ca	-2.000	venta	0efaf4b3-42e6-4771-99b3-161711af9994	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.635778+00
7bcfc369-323d-453d-b489-1d55e5e63049	9286479b-24f4-4205-b019-12cbebda0d3b	-2.000	venta	0efaf4b3-42e6-4771-99b3-161711af9994	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.635778+00
bc58c19e-909f-4e26-a038-82f738a184cc	617c5019-9616-4ec4-a48f-a082308b20c9	-2.000	venta	7a7ee2aa-8478-487f-8e28-4b07d6f2e1b1	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.658908+00
3041605e-3f40-4bad-8209-56c6bb23421f	6cc50dea-8999-4ebb-a63e-34fabe0089a0	-2.000	venta	975f6bb8-ae20-48a0-8bbb-95199f8e9bad	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.67548+00
646ed313-8d18-4477-ab73-1f2761544d71	a53c0ce6-9f38-4e0c-a19a-1096bce17fb7	-2.000	venta	975f6bb8-ae20-48a0-8bbb-95199f8e9bad	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.67548+00
a06a541f-8ba4-4b25-88e3-3ee199ddae13	70249221-9188-4f05-b47c-59e20493608f	-1.000	venta	a6c58baf-277d-4c32-b6c6-ad7a125448f0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.697149+00
42b9170f-446c-467c-8b7e-b910df61cb04	9b7ef36a-cc00-40bf-a03d-4300a54a84e4	-1.000	venta	a6c58baf-277d-4c32-b6c6-ad7a125448f0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.697149+00
06afc0ec-0774-4be1-8716-0f790c7a6bd0	80416212-3e42-454a-994c-2b36eb80a2b6	-2.000	venta	a6c58baf-277d-4c32-b6c6-ad7a125448f0	a48dc5ef-b982-4a3c-a9ec-32d371c1ec27	\N	\N	\N	2026-12-14 19:41:28.697149+00
\.


--
-- Data for Name: supplier_product_codes; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.supplier_product_codes (id, supplier_id, supplier_code, product_id, pack_factor, ean13, source, confirmed_by, confirmed_at, created_at) FROM stdin;
\.


--
-- Data for Name: suppliers; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.suppliers (id, name, contact_person, phone, email, address, rut, created_at, credit_balance, lead_time, order_cycle, tipo_compra, gasto_tipo) FROM stdin;
167753c2-1928-4b0d-95dd-f643a6b46589	Distribuidora Sur Demo	Pedro Soto	+56 9 0000 0001	ventas@sur-demo.test	\N	76111111-1	2026-12-14 19:41:01.613452+00	0.00	2.0	7.0	\N	\N
de8fc68a-2d88-4a8f-8237-0d18aba4bce1	Lácteos del Valle Demo	Ana Pérez	+56 9 0000 0002	pedidos@valle-demo.test	\N	76222222-2	2026-12-14 19:41:01.613452+00	0.00	2.0	7.0	\N	\N
2f5bc9d9-a6ac-4a7e-967e-5ec154e58fa5	Bebidas Bío Demo	Luis Muñoz	+56 9 0000 0003	contacto@bio-demo.test	\N	76333333-3	2026-12-14 19:41:01.613452+00	0.00	2.0	7.0	\N	\N
\.


--
-- Data for Name: turnos_ajustes; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.turnos_ajustes (employee_id, dia, franja, monto, nota, creado_por, creado_at) FROM stdin;
\.


--
-- Data for Name: utility_expenses; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.utility_expenses (id, description, amount, category, expense_date, payment_date, status, payment_method, supplier_id, employee_id, notes, created_at) FROM stdin;
\.


--
-- Data for Name: ventas_anuladas; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.ventas_anuladas (id, venta, items, motivo, anulada_por, anulada_at) FROM stdin;
\.


--
-- Name: login_intentos_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.login_intentos_id_seq', 1, false);


--
-- Name: sii_sesiones_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.sii_sesiones_id_seq', 1, false);


--
-- Name: action_logs action_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_logs
    ADD CONSTRAINT action_logs_pkey PRIMARY KEY (id);


--
-- Name: cambios_precio cambios_precio_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cambios_precio
    ADD CONSTRAINT cambios_precio_pkey PRIMARY KEY (id);


--
-- Name: cash_sessions cash_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_pkey PRIMARY KEY (id);


--
-- Name: categories categories_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_name_key UNIQUE (name);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: codigos_aprendidos codigos_aprendidos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.codigos_aprendidos
    ADD CONSTRAINT codigos_aprendidos_pkey PRIMARY KEY (code);


--
-- Name: codigos_off codigos_off_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.codigos_off
    ADD CONSTRAINT codigos_off_pkey PRIMARY KEY (codigo);


--
-- Name: composition_rules composition_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.composition_rules
    ADD CONSTRAINT composition_rules_pkey PRIMARY KEY (id);


--
-- Name: consultas_sesiones consultas_sesiones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consultas_sesiones
    ADD CONSTRAINT consultas_sesiones_pkey PRIMARY KEY (id);


--
-- Name: consultas_sesiones consultas_sesiones_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consultas_sesiones
    ADD CONSTRAINT consultas_sesiones_token_hash_key UNIQUE (token_hash);


--
-- Name: conteo_lineas conteo_lineas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteo_lineas
    ADD CONSTRAINT conteo_lineas_pkey PRIMARY KEY (id);


--
-- Name: conteos conteos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteos
    ADD CONSTRAINT conteos_pkey PRIMARY KEY (id);


--
-- Name: customer_order_items customer_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_order_items
    ADD CONSTRAINT customer_order_items_pkey PRIMARY KEY (id);


--
-- Name: customer_orders customer_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_orders
    ADD CONSTRAINT customer_orders_pkey PRIMARY KEY (id);


--
-- Name: customers customers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_email_key UNIQUE (email);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: customers customers_rut_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_rut_key UNIQUE (rut);


--
-- Name: dte_document_lines dte_document_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_document_lines
    ADD CONSTRAINT dte_document_lines_pkey PRIMARY KEY (id);


--
-- Name: dte_documents dte_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_documents
    ADD CONSTRAINT dte_documents_pkey PRIMARY KEY (id);


--
-- Name: dte_documents dte_documents_unico; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_documents
    ADD CONSTRAINT dte_documents_unico UNIQUE (issuer_rut, doc_type, folio);


--
-- Name: dte_document_lines dte_lines_unico; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_document_lines
    ADD CONSTRAINT dte_lines_unico UNIQUE (dte_document_id, line_no);


--
-- Name: employees employees_barcode_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_barcode_key UNIQUE (barcode);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: employees employees_rut_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_rut_key UNIQUE (rut);


--
-- Name: gastos_sin_factura gastos_sin_factura_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gastos_sin_factura
    ADD CONSTRAINT gastos_sin_factura_pkey PRIMARY KEY (id);


--
-- Name: incidencias incidencias_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidencias
    ADD CONSTRAINT incidencias_pkey PRIMARY KEY (id);


--
-- Name: incidencias incidencias_tipo_clave_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.incidencias
    ADD CONSTRAINT incidencias_tipo_clave_key UNIQUE (tipo, clave);


--
-- Name: login_intentos login_intentos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_intentos
    ADD CONSTRAINT login_intentos_pkey PRIMARY KEY (id);


--
-- Name: migraciones migraciones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migraciones
    ADD CONSTRAINT migraciones_pkey PRIMARY KEY (version);


--
-- Name: pago_turno pago_turno_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pago_turno
    ADD CONSTRAINT pago_turno_pkey PRIMARY KEY (desde);


--
-- Name: payroll_logs payroll_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_logs
    ADD CONSTRAINT payroll_logs_pkey PRIMARY KEY (id);


--
-- Name: product_categories product_categories_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_categories
    ADD CONSTRAINT product_categories_name_key UNIQUE (name);


--
-- Name: product_categories product_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_categories
    ADD CONSTRAINT product_categories_pkey PRIMARY KEY (id);


--
-- Name: product_variants product_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_variants
    ADD CONSTRAINT product_variants_pkey PRIMARY KEY (id);


--
-- Name: products products_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_code_key UNIQUE (code);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_items purchase_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_items
    ADD CONSTRAINT purchase_order_items_pkey PRIMARY KEY (id);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: rcv_compras rcv_compras_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rcv_compras
    ADD CONSTRAINT rcv_compras_pkey PRIMARY KEY (rut, doc_type, folio);


--
-- Name: recepciones_pedidas recepciones_pedidas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recepciones_pedidas
    ADD CONSTRAINT recepciones_pedidas_pkey PRIMARY KEY (id);


--
-- Name: rechazos_codigo rechazos_codigo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rechazos_codigo
    ADD CONSTRAINT rechazos_codigo_pkey PRIMARY KEY (id);


--
-- Name: recipe_ingredients recipe_ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_ingredients
    ADD CONSTRAINT recipe_ingredients_pkey PRIMARY KEY (id);


--
-- Name: recipes recipes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT recipes_pkey PRIMARY KEY (id);


--
-- Name: revisiones revisiones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.revisiones
    ADD CONSTRAINT revisiones_pkey PRIMARY KEY (tipo, ref_id);


--
-- Name: sale_items sale_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_pkey PRIMARY KEY (id);


--
-- Name: sales sales_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_pkey PRIMARY KEY (id);


--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (key);


--
-- Name: sii_sesiones sii_sesiones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sii_sesiones
    ADD CONSTRAINT sii_sesiones_pkey PRIMARY KEY (id);


--
-- Name: stock_movements stock_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_pkey PRIMARY KEY (id);


--
-- Name: supplier_product_codes supplier_product_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_product_codes
    ADD CONSTRAINT supplier_product_codes_pkey PRIMARY KEY (id);


--
-- Name: supplier_product_codes supplier_product_codes_unico; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_product_codes
    ADD CONSTRAINT supplier_product_codes_unico UNIQUE (supplier_id, supplier_code);


--
-- Name: suppliers suppliers_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_email_key UNIQUE (email);


--
-- Name: suppliers suppliers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);


--
-- Name: suppliers suppliers_rut_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_rut_key UNIQUE (rut);


--
-- Name: suppliers suppliers_rut_unico; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_rut_unico UNIQUE (rut);


--
-- Name: turnos_ajustes turnos_ajustes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.turnos_ajustes
    ADD CONSTRAINT turnos_ajustes_pkey PRIMARY KEY (employee_id, dia, franja);


--
-- Name: composition_rules uq_composition_rule; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.composition_rules
    ADD CONSTRAINT uq_composition_rule UNIQUE (base_category_id, allowed_category_id);


--
-- Name: recipes uq_recipe_product; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT uq_recipe_product UNIQUE (product_id);


--
-- Name: utility_expenses utility_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.utility_expenses
    ADD CONSTRAINT utility_expenses_pkey PRIMARY KEY (id);


--
-- Name: ventas_anuladas ventas_anuladas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ventas_anuladas
    ADD CONSTRAINT ventas_anuladas_pkey PRIMARY KEY (id);


--
-- Name: cambios_precio_producto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cambios_precio_producto ON public.cambios_precio USING btree (product_id);


--
-- Name: cash_sessions_empleado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_sessions_empleado ON public.cash_sessions USING btree (employee_id);


--
-- Name: consultas_sesiones_empleado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX consultas_sesiones_empleado ON public.consultas_sesiones USING btree (employee_id) WHERE (revocada_at IS NULL);


--
-- Name: conteo_lineas_conteo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX conteo_lineas_conteo ON public.conteo_lineas USING btree (conteo_id, product_id, contado_at);


--
-- Name: conteos_uno_abierto_por_sector; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX conteos_uno_abierto_por_sector ON public.conteos USING btree (sector) WHERE (terminado_at IS NULL);


--
-- Name: customer_order_items_pedido; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_order_items_pedido ON public.customer_order_items USING btree (order_id);


--
-- Name: customer_orders_entrega; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_orders_entrega ON public.customer_orders USING btree (delivery_date) WHERE ((status)::text <> 'cancelado'::text);


--
-- Name: dte_documents_consolidada_por; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dte_documents_consolidada_por ON public.dte_documents USING btree (consolidated_by_id) WHERE (consolidated_by_id IS NOT NULL);


--
-- Name: gastos_sin_factura_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX gastos_sin_factura_fecha ON public.gastos_sin_factura USING btree (fecha) WHERE (anulado_at IS NULL);


--
-- Name: idx_active_cash_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_active_cash_session ON public.cash_sessions USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_cambios_precio_por_etiquetar; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cambios_precio_por_etiquetar ON public.cambios_precio USING btree (created_at) WHERE (etiquetado_at IS NULL);


--
-- Name: idx_customer_order_items_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_customer_order_items_group_id ON public.customer_order_items USING btree (group_id);


--
-- Name: idx_customer_order_items_variant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_customer_order_items_variant_id ON public.customer_order_items USING btree (product_variant_id);


--
-- Name: idx_dte_doc_estado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_doc_estado ON public.dte_documents USING btree (status);


--
-- Name: idx_dte_doc_fecha; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_doc_fecha ON public.dte_documents USING btree (issue_date);


--
-- Name: idx_dte_doc_proveedor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_doc_proveedor ON public.dte_documents USING btree (supplier_id);


--
-- Name: idx_dte_doc_ref; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_doc_ref ON public.dte_documents USING btree (ref_doc_type, ref_folio);


--
-- Name: idx_dte_line_clase; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_line_clase ON public.dte_document_lines USING btree (line_class) WHERE ((line_class)::text <> 'producto'::text);


--
-- Name: idx_dte_line_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_line_doc ON public.dte_document_lines USING btree (dte_document_id);


--
-- Name: idx_dte_line_ean; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_line_ean ON public.dte_document_lines USING btree (ean13) WHERE (ean13 IS NOT NULL);


--
-- Name: idx_dte_line_estado; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_line_estado ON public.dte_document_lines USING btree (status);


--
-- Name: idx_dte_line_producto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dte_line_producto ON public.dte_document_lines USING btree (product_id);


--
-- Name: idx_employees_barcode; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_barcode ON public.employees USING btree (barcode);


--
-- Name: idx_employees_rut; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_rut ON public.employees USING btree (rut);


--
-- Name: idx_payroll_employee_pay_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payroll_employee_pay_date ON public.payroll_logs USING btree (employee_id, pay_date);


--
-- Name: idx_products_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_products_name ON public.products USING btree (name);


--
-- Name: idx_products_origen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_products_origen ON public.products USING btree (origen) WHERE ((origen)::text = 'dte'::text);


--
-- Name: idx_purchase_orders_payment_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_purchase_orders_payment_date ON public.purchase_orders USING btree (payment_date);


--
-- Name: idx_purchase_orders_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_purchase_orders_status ON public.purchase_orders USING btree (status);


--
-- Name: idx_rechazos_codigo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_rechazos_codigo ON public.rechazos_codigo USING btree (code, product_id);


--
-- Name: idx_sale_items_product; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sale_items_product ON public.sale_items USING btree (product_id);


--
-- Name: idx_sale_items_scanned_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sale_items_scanned_code ON public.sale_items USING btree (scanned_code) WHERE (scanned_code IS NOT NULL);


--
-- Name: idx_sales_sale_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sales_sale_date ON public.sales USING btree (sale_date);


--
-- Name: idx_spc_ean; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_spc_ean ON public.supplier_product_codes USING btree (ean13) WHERE (ean13 IS NOT NULL);


--
-- Name: idx_spc_producto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_spc_producto ON public.supplier_product_codes USING btree (product_id);


--
-- Name: idx_stock_movements_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stock_movements_created ON public.stock_movements USING btree (created_at);


--
-- Name: idx_stock_movements_product; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stock_movements_product ON public.stock_movements USING btree (product_id);


--
-- Name: idx_stock_movements_reason; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stock_movements_reason ON public.stock_movements USING btree (reason);


--
-- Name: idx_utility_expenses_date_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_utility_expenses_date_category ON public.utility_expenses USING btree (expense_date, category);


--
-- Name: idx_variants_product; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_variants_product ON public.product_variants USING btree (product_id);


--
-- Name: incidencias_ultimo_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX incidencias_ultimo_at ON public.incidencias USING btree (ultimo_at);


--
-- Name: login_intentos_ip; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_intentos_ip ON public.login_intentos USING btree (ip, at);


--
-- Name: login_intentos_rut; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_intentos_rut ON public.login_intentos USING btree (rut, at);


--
-- Name: purchase_order_items_orden; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_order_items_orden ON public.purchase_order_items USING btree (purchase_order_id);


--
-- Name: rcv_compras_emision; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rcv_compras_emision ON public.rcv_compras USING btree (emision);


--
-- Name: recepciones_pedidas_por_aplicar; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recepciones_pedidas_por_aplicar ON public.recepciones_pedidas USING btree (pedido_at) WHERE (estado = 'pedida'::text);


--
-- Name: recepciones_pedidas_una_viva; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recepciones_pedidas_una_viva ON public.recepciones_pedidas USING btree (dte_document_id) WHERE (estado <> 'fallo'::text);


--
-- Name: sale_items_venta; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_items_venta ON public.sale_items USING btree (sale_id);


--
-- Name: ventas_anuladas_anulada_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ventas_anuladas_anulada_at ON public.ventas_anuladas USING btree (anulada_at);


--
-- Name: action_logs action_logs_notify_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER action_logs_notify_trigger AFTER INSERT OR UPDATE ON public.action_logs FOR EACH ROW EXECUTE FUNCTION public.notify_table_update();


--
-- Name: cambios_precio avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.cambios_precio REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: cash_sessions avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.cash_sessions REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteo_lineas avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.conteo_lineas REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteos avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.conteos REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_order_items avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.customer_order_items REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_orders avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.customer_orders REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: dte_documents avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.dte_documents REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: gastos_sin_factura avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.gastos_sin_factura REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: incidencias avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.incidencias REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: pago_turno avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.pago_turno REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: recepciones_pedidas avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.recepciones_pedidas REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: sales avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.sales REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: suppliers avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.suppliers REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: turnos_ajustes avisar_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_delete AFTER DELETE ON public.turnos_ajustes REFERENCING OLD TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: cambios_precio avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.cambios_precio REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: cash_sessions avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.cash_sessions REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteo_lineas avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.conteo_lineas REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteos avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.conteos REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_order_items avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.customer_order_items REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_orders avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.customer_orders REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: dte_documents avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.dte_documents REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: gastos_sin_factura avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.gastos_sin_factura REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: incidencias avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.incidencias REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: pago_turno avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.pago_turno REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: recepciones_pedidas avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.recepciones_pedidas REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: sales avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.sales REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: suppliers avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.suppliers REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: turnos_ajustes avisar_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_insert AFTER INSERT ON public.turnos_ajustes REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: cambios_precio avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.cambios_precio REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: cash_sessions avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.cash_sessions REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteo_lineas avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.conteo_lineas REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: conteos avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.conteos REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_order_items avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.customer_order_items REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_orders avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.customer_orders REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: dte_documents avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.dte_documents REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: gastos_sin_factura avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.gastos_sin_factura REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: incidencias avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.incidencias REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: pago_turno avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.pago_turno REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: recepciones_pedidas avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.recepciones_pedidas REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: sales avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.sales REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: suppliers avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.suppliers REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: turnos_ajustes avisar_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER avisar_update AFTER UPDATE ON public.turnos_ajustes REFERENCING NEW TABLE AS filas FOR EACH STATEMENT EXECUTE FUNCTION public.avisar_cambio();


--
-- Name: customer_orders customer_orders_avisar; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER customer_orders_avisar AFTER INSERT ON public.customer_orders FOR EACH ROW EXECUTE FUNCTION public.avisar_pedido_consultas();


--
-- Name: products products_notify_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_notify_trigger AFTER UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.notify_table_update();


--
-- Name: purchase_orders purchase_orders_notify_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_orders_notify_trigger AFTER INSERT OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.notify_table_update();


--
-- Name: recepciones_pedidas recepciones_pedidas_avisar; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recepciones_pedidas_avisar AFTER INSERT ON public.recepciones_pedidas FOR EACH ROW EXECUTE FUNCTION public.avisar_recepcion_pedida();


--
-- Name: sales sales_notify_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sales_notify_trigger AFTER INSERT OR UPDATE ON public.sales FOR EACH ROW EXECUTE FUNCTION public.notify_table_update();


--
-- Name: products set_products_timestamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_products_timestamp BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.trigger_set_timestamp();


--
-- Name: action_logs action_logs_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.action_logs
    ADD CONSTRAINT action_logs_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: cambios_precio cambios_precio_dte_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cambios_precio
    ADD CONSTRAINT cambios_precio_dte_document_id_fkey FOREIGN KEY (dte_document_id) REFERENCES public.dte_documents(id) ON DELETE SET NULL;


--
-- Name: cambios_precio cambios_precio_etiquetado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cambios_precio
    ADD CONSTRAINT cambios_precio_etiquetado_por_fkey FOREIGN KEY (etiquetado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: cambios_precio cambios_precio_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cambios_precio
    ADD CONSTRAINT cambios_precio_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: cash_sessions cash_sessions_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id);


--
-- Name: codigos_aprendidos codigos_aprendidos_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.codigos_aprendidos
    ADD CONSTRAINT codigos_aprendidos_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: codigos_aprendidos codigos_aprendidos_soltado_de_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.codigos_aprendidos
    ADD CONSTRAINT codigos_aprendidos_soltado_de_fkey FOREIGN KEY (soltado_de) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: composition_rules composition_rules_allowed_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.composition_rules
    ADD CONSTRAINT composition_rules_allowed_category_id_fkey FOREIGN KEY (allowed_category_id) REFERENCES public.categories(id);


--
-- Name: composition_rules composition_rules_base_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.composition_rules
    ADD CONSTRAINT composition_rules_base_category_id_fkey FOREIGN KEY (base_category_id) REFERENCES public.categories(id);


--
-- Name: consultas_sesiones consultas_sesiones_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consultas_sesiones
    ADD CONSTRAINT consultas_sesiones_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: conteo_lineas conteo_lineas_contado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteo_lineas
    ADD CONSTRAINT conteo_lineas_contado_por_fkey FOREIGN KEY (contado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: conteo_lineas conteo_lineas_conteo_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteo_lineas
    ADD CONSTRAINT conteo_lineas_conteo_id_fkey FOREIGN KEY (conteo_id) REFERENCES public.conteos(id) ON DELETE CASCADE;


--
-- Name: conteo_lineas conteo_lineas_movimiento_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteo_lineas
    ADD CONSTRAINT conteo_lineas_movimiento_id_fkey FOREIGN KEY (movimiento_id) REFERENCES public.stock_movements(id) ON DELETE SET NULL;


--
-- Name: conteo_lineas conteo_lineas_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteo_lineas
    ADD CONSTRAINT conteo_lineas_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: conteos conteos_empezado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteos
    ADD CONSTRAINT conteos_empezado_por_fkey FOREIGN KEY (empezado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: conteos conteos_terminado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conteos
    ADD CONSTRAINT conteos_terminado_por_fkey FOREIGN KEY (terminado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: customer_order_items customer_order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_order_items
    ADD CONSTRAINT customer_order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.customer_orders(id) ON DELETE CASCADE;


--
-- Name: customer_order_items customer_order_items_product_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_order_items
    ADD CONSTRAINT customer_order_items_product_variant_id_fkey FOREIGN KEY (product_variant_id) REFERENCES public.product_variants(id) ON DELETE SET NULL;


--
-- Name: customer_orders customer_orders_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_orders
    ADD CONSTRAINT customer_orders_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: customer_orders customer_orders_final_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_orders
    ADD CONSTRAINT customer_orders_final_sale_id_fkey FOREIGN KEY (final_sale_id) REFERENCES public.sales(id) ON DELETE SET NULL;


--
-- Name: customer_orders customer_orders_listo_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_orders
    ADD CONSTRAINT customer_orders_listo_por_fkey FOREIGN KEY (listo_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: dte_document_lines dte_document_lines_dte_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_document_lines
    ADD CONSTRAINT dte_document_lines_dte_document_id_fkey FOREIGN KEY (dte_document_id) REFERENCES public.dte_documents(id) ON DELETE CASCADE;


--
-- Name: dte_document_lines dte_document_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_document_lines
    ADD CONSTRAINT dte_document_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: dte_documents dte_documents_consolidated_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_documents
    ADD CONSTRAINT dte_documents_consolidated_by_id_fkey FOREIGN KEY (consolidated_by_id) REFERENCES public.dte_documents(id) ON DELETE SET NULL;


--
-- Name: dte_documents dte_documents_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_documents
    ADD CONSTRAINT dte_documents_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE SET NULL;


--
-- Name: dte_documents dte_documents_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dte_documents
    ADD CONSTRAINT dte_documents_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: gastos_sin_factura gastos_sin_factura_anulado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gastos_sin_factura
    ADD CONSTRAINT gastos_sin_factura_anulado_por_fkey FOREIGN KEY (anulado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: gastos_sin_factura gastos_sin_factura_creado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gastos_sin_factura
    ADD CONSTRAINT gastos_sin_factura_creado_por_fkey FOREIGN KEY (creado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: pago_turno pago_turno_creado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pago_turno
    ADD CONSTRAINT pago_turno_creado_por_fkey FOREIGN KEY (creado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: payroll_logs payroll_logs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_logs
    ADD CONSTRAINT payroll_logs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: payroll_logs payroll_logs_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_logs
    ADD CONSTRAINT payroll_logs_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: product_variants product_variants_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_variants
    ADD CONSTRAINT product_variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE SET NULL;


--
-- Name: products products_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: purchase_order_items purchase_order_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_items
    ADD CONSTRAINT purchase_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: purchase_order_items purchase_order_items_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_items
    ADD CONSTRAINT purchase_order_items_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: purchase_orders purchase_orders_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: purchase_orders purchase_orders_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: recepciones_pedidas recepciones_pedidas_dte_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recepciones_pedidas
    ADD CONSTRAINT recepciones_pedidas_dte_document_id_fkey FOREIGN KEY (dte_document_id) REFERENCES public.dte_documents(id) ON DELETE CASCADE;


--
-- Name: recepciones_pedidas recepciones_pedidas_pedido_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recepciones_pedidas
    ADD CONSTRAINT recepciones_pedidas_pedido_por_fkey FOREIGN KEY (pedido_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: rechazos_codigo rechazos_codigo_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rechazos_codigo
    ADD CONSTRAINT rechazos_codigo_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: rechazos_codigo rechazos_codigo_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rechazos_codigo
    ADD CONSTRAINT rechazos_codigo_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: rechazos_codigo rechazos_codigo_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rechazos_codigo
    ADD CONSTRAINT rechazos_codigo_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE SET NULL;


--
-- Name: recipe_ingredients recipe_ingredients_ingredient_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_ingredients
    ADD CONSTRAINT recipe_ingredients_ingredient_product_id_fkey FOREIGN KEY (ingredient_product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: recipe_ingredients recipe_ingredients_recipe_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_ingredients
    ADD CONSTRAINT recipe_ingredients_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id) ON DELETE CASCADE;


--
-- Name: recipes recipes_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT recipes_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: revisiones revisiones_revisado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.revisiones
    ADD CONSTRAINT revisiones_revisado_por_fkey FOREIGN KEY (revisado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: sale_items sale_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: sale_items sale_items_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_items
    ADD CONSTRAINT sale_items_sale_id_fkey FOREIGN KEY (sale_id) REFERENCES public.sales(id) ON DELETE CASCADE;


--
-- Name: sales sales_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE SET NULL;


--
-- Name: sales sales_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales
    ADD CONSTRAINT sales_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: supplier_product_codes supplier_product_codes_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_product_codes
    ADD CONSTRAINT supplier_product_codes_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: supplier_product_codes supplier_product_codes_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_product_codes
    ADD CONSTRAINT supplier_product_codes_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: supplier_product_codes supplier_product_codes_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplier_product_codes
    ADD CONSTRAINT supplier_product_codes_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE CASCADE;


--
-- Name: turnos_ajustes turnos_ajustes_creado_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.turnos_ajustes
    ADD CONSTRAINT turnos_ajustes_creado_por_fkey FOREIGN KEY (creado_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: turnos_ajustes turnos_ajustes_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.turnos_ajustes
    ADD CONSTRAINT turnos_ajustes_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: utility_expenses utility_expenses_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.utility_expenses
    ADD CONSTRAINT utility_expenses_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: utility_expenses utility_expenses_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.utility_expenses
    ADD CONSTRAINT utility_expenses_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON DELETE SET NULL;


--
-- Name: ventas_anuladas ventas_anuladas_anulada_por_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ventas_anuladas
    ADD CONSTRAINT ventas_anuladas_anulada_por_fkey FOREIGN KEY (anulada_por) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict RU4keBJV4EgLbhUcqc1HtoPrhbl1zX53w0CGn5NAkFF17LR1owVBpnIVenOL4EN

