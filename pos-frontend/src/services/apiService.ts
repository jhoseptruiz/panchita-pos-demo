// src/services/apiService.ts

// Asumo que tienes este archivo. Si no, reemplaza la importación por la URL de tu API.
import { API_BASE_URL } from '../constants';

/**
 * No llegó respuesta: se cortó la red o pasó `timeoutMs`. A diferencia de un
 * error con mensaje, no se sabe si el servidor alcanzó a hacerlo (B2).
 */
export class SinRespuestaError extends Error {
    constructor() {
        super('No llegó respuesta del servidor.');
        this.name = 'SinRespuestaError';
    }
}

export interface OpcionesPedido {
    /** Cuánto esperar la respuesta antes de darla por perdida. */
    timeoutMs?: number;
}

// Función base genérica para manejar todas las peticiones
const request = async <T>(
    endpoint: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    data?: any, // Mantenemos 'any' para los datos de entrada por simplicidad
    opciones: OpcionesPedido = {}
): Promise<T> => {
    const token = sessionStorage.getItem('token');
    const headers: HeadersInit = { 'Content-Type': 'application/json' };
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }

    const config: RequestInit = {
        method,
        headers,
        body: data ? JSON.stringify(data) : undefined,
        cache: 'no-store', // Previene cacheo agresivo del navegador en requests GET repetitivos
    };

    // AbortController y no AbortSignal.timeout: el iPad de la caja puede tener
    // un Safari anterior al 16.
    const corte = opciones.timeoutMs ? new AbortController() : null;
    const reloj = corte ? setTimeout(() => corte.abort(), opciones.timeoutMs) : null;
    let response: Response;
    try {
        response = await fetch(`${API_BASE_URL}${endpoint}`, corte ? { ...config, signal: corte.signal } : config);
    } catch {
        throw new SinRespuestaError();
    } finally {
        if (reloj) clearTimeout(reloj);
    }

    // Si el token es inválido o expiró, recargamos para volver al login.
    // EXCEPCIÓN: No recargar si el error es en el endpoint de login o validación de admin,
    // para que el usuario pueda ver el mensaje de error.
    const isAuthRequest = endpoint.includes('/auth') || endpoint.includes('/employees') || endpoint.includes('/print');
    if ((response.status === 401 || response.status === 403) && !isAuthRequest && token) {
        sessionStorage.removeItem('token');
        sessionStorage.removeItem('user');
        sessionStorage.removeItem('reportsOnlyMode'); // Limpieza completa
        window.location.reload();
        // Lanzamos un error para detener la ejecución de la promesa actual
        throw new Error('Sesión inválida o expirada.');
    }

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: response.statusText }));
        throw Object.assign(new Error(errorData.message || `Error ${response.status}: ${response.statusText}`), { status: response.status });
    }

    // Si la respuesta es 204 (No Content), devolvemos `null` o `undefined` de forma segura.
    if (response.status === 204) {
        return null as T;
    }

    // Si hay contenido, lo parseamos y lo devolvemos como el tipo T esperado.
    return response.json() as Promise<T>;
};


// El objeto apiService ahora usa la función genérica 'request'
export const apiService = {
    // La función 'get' ahora acepta un tipo genérico T y devuelve una Promise<T>
    get: <T>(endpoint: string): Promise<T> => {
        return request<T>(endpoint, 'GET');
    },

    // Las funciones de escritura también son genéricas. R es el tipo de la respuesta.
    post: <R, T = any>(endpoint: string, data: T, opciones?: OpcionesPedido): Promise<R> => {
        return request<R>(endpoint, 'POST', data, opciones);
    },

    put: <R, T = any>(endpoint: string, data: T): Promise<R> => {
        return request<R>(endpoint, 'PUT', data);
    },

    delete: <R = void>(endpoint: string): Promise<R> => {
        return request<R>(endpoint, 'DELETE');
    },

    patch: <R, T = any>(endpoint: string, data?: T): Promise<R> => {
        return request<R>(endpoint, 'PATCH', data);
    },

    getLastSale: (): Promise<any> => {
        return request<any>('/sales/last', 'GET');
    },

    /**
     * Llama al endpoint de impresión para generar un recibo.
     * @param {any} receiptData - Los datos de la venta a imprimir.
     * @returns {Promise<any>} La respuesta del servidor de impresión.
     */
    printReceipt: (receiptData: any): Promise<any> => {
        return apiService.post('/print/receipt', receiptData);
    },

    // El motivo queda en el registro de la gaveta (K8): una apertura sin venta es lo que hay que mirar.
    openCashDrawer: (motivo: 'venta' | 'cierre' | 'movimiento'): Promise<any> => {
        // Esta ruta llama a POST /api/cash-sessions/open-drawer en tu backend
        return request('/cash-sessions/open-drawer', 'POST', { motivo });
    }
};