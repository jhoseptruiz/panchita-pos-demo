// src/hooks/useProducts.ts
import { useState, useEffect, useCallback, useRef } from 'react';
import { apiService } from '../services/apiService';
import { useAppContext } from '../contexts/AppContext';
import type { Product } from '../types/definitions';

// Definimos la estructura de la respuesta de la API para mayor claridad
interface PaginatedProductsResponse {
    products: Product[];
    pagination: {
        currentPage: number;
        totalPages: number;
        totalProducts: number;
    };
}

export function useProducts() {
    const { showModal } = useAppContext();
    const [products, setProducts] = useState<Product[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [currentPage, setCurrentPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [currentFilters, setCurrentFilters] = useState<{ category?: string; soldByWeight?: boolean } | undefined>(undefined);

    // Ref to store active filters without causing useCallback re-creation loops
    const filtersRef = useRef<{ category?: string; soldByWeight?: boolean } | undefined>(undefined);
    filtersRef.current = currentFilters;

    const fetchProducts = useCallback(async (
        page = 1,
        term = '',
        filters?: { category?: string; soldByWeight?: boolean } | null
    ) => {
        setIsLoading(true);
        setCurrentPage(page);

        let filtersToUse: { category?: string; soldByWeight?: boolean } | undefined;

        if (filters !== undefined) {
            filtersToUse = filters === null ? undefined : filters;
            filtersRef.current = filtersToUse;
            setCurrentFilters(filtersToUse);
        } else if (term.trim() !== '') {
            filtersRef.current = undefined;
            setCurrentFilters(undefined);
            filtersToUse = undefined;
        } else {
            filtersToUse = filtersRef.current;
        }

        try {
            const params = new URLSearchParams({
                include_inactive: 'false',
                standalone_only: 'true',
                page: page.toString(),
                limit: window.innerWidth < 768 ? '6' : window.innerWidth < 1024 ? '9' : window.innerWidth < 1536 ? '12' : '15'
            });

            if (term.trim() !== '') {
                params.append('searchTerm', term.trim());
            }

            if (filtersToUse?.category) {
                params.append('category', filtersToUse.category);
            }
            if (filtersToUse?.soldByWeight !== undefined) {
                params.append('soldByWeight', String(filtersToUse.soldByWeight));
            }

            const response = await apiService.get<PaginatedProductsResponse>(`/products?${params.toString()}`);

            if (response && response.products && response.pagination) {
                setProducts(response.products);
                setCurrentPage(response.pagination.currentPage);
                setTotalPages(response.pagination.totalPages);
            } else {
                setProducts([]);
                setCurrentPage(1);
                setTotalPages(1);
            }
        } catch (error: any) {
            showModal("Error al Cargar Productos", `No se pudo obtener la lista de productos: ${error.message}`, 'error');
            setProducts([]);
            setCurrentPage(1);
            setTotalPages(1);
        } finally {
            setIsLoading(false);
        }
    }, [showModal]);

    // Handle search term input with debounce
    useEffect(() => {
        if (searchTerm.trim() === '') return;
        const handler = setTimeout(() => {
            fetchProducts(1, searchTerm);
        }, 400);
        return () => clearTimeout(handler);
    }, [searchTerm, fetchProducts]);

    const handlePageChange = useCallback((newPage: number) => {
        fetchProducts(newPage, searchTerm, filtersRef.current);
    }, [fetchProducts, searchTerm]);

    return {
        products,
        isLoadingProducts: isLoading,
        currentPage,
        totalPages,
        searchTerm,
        setSearchTerm,
        onPageChange: handlePageChange,
        fetchProducts,
        refreshProducts: () => fetchProducts(1, '', undefined)
    };
}