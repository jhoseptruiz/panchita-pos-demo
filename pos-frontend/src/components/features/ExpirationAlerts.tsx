import React, { useState, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { apiService } from '../../services/apiService';
import type { Product } from '../../types/definitions';
import { Icon } from '../ui/Icon';
import { QuickProductEditModal } from './QuickProductEditModal';

export const ExpirationAlerts: React.FC = () => {
    const [expiringProducts, setExpiringProducts] = useState<Product[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);

    const fetchExpiringProducts = async () => {
        setIsLoading(true);
        try {
            const data = await apiService.get<Product[]>('/products/expiring-soon');
            setExpiringProducts(data.filter(p => Number(p.stock) > 0));
        } catch (error) {
            console.error("Error fetching expiring products:", error);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchExpiringProducts();
    }, []);

    const daysUntilExpiration = (dateString: string) => {
        const today = new Date();
        const expirationDate = new Date(dateString);
        today.setHours(0, 0, 0, 0);
        expirationDate.setMinutes(expirationDate.getMinutes() + expirationDate.getTimezoneOffset());
        expirationDate.setHours(0, 0, 0, 0);
        const diffTime = expirationDate.getTime() - today.getTime();
        return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    };

    const handleProductClick = (product: Product) => {
        setSelectedProduct(product);
        setIsEditModalOpen(true);
    };

    const handleEditSuccess = () => {
        fetchExpiringProducts();
    };

    return (
        <div className="bg-yellow-50 border-l-4 border-yellow-400 p-4 rounded-xl shadow-sm h-full flex flex-col flex-grow">
            <h3 className="text-lg font-bold text-yellow-800 flex items-center gap-2 mb-3 shrink-0">
                <Icon icon={AlertTriangle} />
                Próximos a Vencer (con Stock Disponible)
            </h3>
            {isLoading ? <p className="text-center text-sm text-gray-500 flex-grow">Cargando...</p> :
                expiringProducts.length === 0 ? (
                    <div className="text-center text-sm text-green-700 flex-grow flex items-center justify-center font-medium">No hay productos con stock próximos a vencer.</div>
                ) : (
                    <div className="flex-grow overflow-y-auto pr-1">
                        <ul className="divide-y divide-yellow-200">
                            {expiringProducts.map(product => {
                                const daysLeft = daysUntilExpiration(product.expiryDate!);
                                const isUrgent = daysLeft <= 7;
                                const hasExpired = daysLeft < 0;

                                let statusText = `Vence en ${daysLeft} día(s)`;
                                if (daysLeft === 0) statusText = 'Vence Hoy';
                                if (hasExpired) statusText = `Venció hace ${Math.abs(daysLeft)} día(s)`;

                                return (
                                    <li
                                        key={product.id}
                                        className="p-2 flex justify-between items-center text-sm cursor-pointer hover:bg-yellow-100 transition-colors duration-150"
                                        onClick={() => handleProductClick(product)}
                                    >
                                        <div>
                                            <span className="font-semibold text-gray-800">{product.name}</span>
                                            <span className="text-xs text-gray-600 ml-2">(Stock: {product.stock})</span>
                                        </div>
                                        <span className={`font-bold ${hasExpired || isUrgent ? 'text-red-600' : 'text-yellow-800'}`}>
                                            {statusText}
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )
            }

            <QuickProductEditModal
                isOpen={isEditModalOpen}
                onClose={() => {
                    setIsEditModalOpen(false);
                    setSelectedProduct(null);
                }}
                product={selectedProduct}
                onSuccess={handleEditSuccess}
            />
        </div>
    );
};
