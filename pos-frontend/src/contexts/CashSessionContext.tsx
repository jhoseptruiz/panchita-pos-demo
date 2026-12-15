// src/contexts/CashSessionContext.tsx

import { useState, useEffect, createContext, useContext, type ReactNode, useCallback } from 'react';
import type { CashSession } from '../types/definitions';
import { useAuth } from './AuthContext';
import { apiService } from '../services/apiService';

interface CashSessionContextType {
    session: CashSession | null;
    setSession: (session: CashSession | null) => void;
    isLoading: boolean;
    updateTurnoverAndBalance: (turnoverToAdd: number, cashToAdd: number) => void;
}

export const CashSessionContext = createContext<CashSessionContextType | null>(null);

export const useCashSession = () => {
    const context = useContext(CashSessionContext);
    if (!context) throw new Error("useCashSession must be used within a CashSessionProvider");
    return context;
};

export const CashSessionProvider = ({ children }: { children: ReactNode }) => {
    const [session, setSession] = useState<CashSession | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const { token } = useAuth();

    // --- FUNCIÓN MODIFICADA Y CORREGIDA ---
    const updateSession = useCallback((activeSession: Partial<CashSession> | null) => {
        if (activeSession === null) {
            setSession(null);
            return;
        }

        // Usamos la forma funcional de setSession para acceder al estado previo.
        // Esto es clave para evitar perder datos.
        setSession(prevSession => {
            // Creamos un nuevo estado fusionando el previo con el nuevo.
            // Los valores de 'activeSession' sobrescribirán a los de 'prevSession'.
            const newSession = { ...prevSession, ...activeSession } as CashSession;

            // Nos aseguramos de que los valores numéricos siempre sean números,
            // manteniendo el valor previo si el nuevo no está definido.
            newSession.currentBalance = parseFloat(String(activeSession.currentBalance ?? prevSession?.currentBalance ?? '0'));
            newSession.turnover = parseFloat(String(activeSession.turnover ?? prevSession?.turnover ?? '0'));

            return newSession;
        });
    }, []);

    const updateTurnoverAndBalance = useCallback((turnoverToAdd: number, cashToAdd: number) => {
        setSession(prevSession => {
            if (!prevSession) return null;
            return {
                ...prevSession,
                turnover: (prevSession.turnover || 0) + turnoverToAdd,
                currentBalance: (prevSession.currentBalance || 0) + cashToAdd,
            };
        });
    }, []);

    useEffect(() => {
        const checkActiveSession = async () => {
            if (!token) {
                setIsLoading(false);
                setSession(null);
                return;
            };
            setIsLoading(true);
            try {
                const activeSessionData = await apiService.get<CashSession>('/cash-sessions/active');
                updateSession(activeSessionData);
            } catch (error) {
                console.error("Failed to fetch active cash session", error);
                setSession(null);
            } finally {
                setIsLoading(false);
            }
        };
        checkActiveSession();
    }, [token, updateSession]);

    const value = { session, setSession: updateSession, isLoading, updateTurnoverAndBalance };

    return (
        <CashSessionContext.Provider value={value}>
            {children}
        </CashSessionContext.Provider>
    );
};