// src/views/ReportsOnlyView.tsx

import React from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ReportsView } from './ReportsView';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';

export const ReportsOnlyView: React.FC = () => {
    const { user, logout } = useAuth();

    return (
        <div className="flex flex-col h-screen bg-gray-100 font-sans antialiased">
            <header className="bg-white shadow-sm px-4 py-3 flex items-center justify-between z-10">
                <div className="flex items-center gap-4">
                    <h1 className="text-xl font-bold text-gray-800">POS Panchita - Modo Reportes</h1>
                    <div className="text-xs text-gray-500">
                        <p>Usuario: <strong>{user?.name}</strong> · Administrador</p>
                    </div>
                </div>
                <Button onClick={logout} variant="danger" size="sm">
                    <Icon icon={LogOut} /> Salir del Modo Reportes
                </Button>
            </header>
            <main className="flex-1 overflow-hidden">
                <ReportsView />
            </main>
        </div>
    );
};