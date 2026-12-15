import React from 'react';
import { useAuth } from './contexts/AuthContext';
import { useCashSession } from './contexts/CashSessionContext';
import { LoginView } from './views/LoginView';
import { MainApp } from './MainApp';
import { InitialCashModal } from './components/features/InitialCashModal';
import { ReportsOnlyView } from './views/ReportsOnlyView'; // <-- IMPORTADO

export const AppWrapper: React.FC = () => {
    const { token, isReportsOnlyMode } = useAuth(); // <-- OBTENEMOS EL NUEVO ESTADO
    const { session, isLoading: isSessionLoading } = useCashSession();

    if (!token) {
        return <LoginView />;
    }
    
    // --- NUEVA LÓGICA ---
    // Si estamos en modo "Solo Reportes", mostramos la vista especial.
    if (isReportsOnlyMode) {
        return <ReportsOnlyView />;
    }

    if (isSessionLoading) {
        return (
            <div className="h-screen w-screen flex items-center justify-center bg-gray-100">
                <p className="text-xl font-semibold animate-pulse text-gray-700">Verificando sesión de caja...</p>
            </div>
        );
    }

    if (session) {
        return <MainApp />;
    }

    return (
        <div className="h-screen w-screen bg-gray-200">
             <InitialCashModal />
        </div>
    );
};