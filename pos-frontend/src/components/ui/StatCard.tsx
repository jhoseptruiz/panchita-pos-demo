// src/components/ui/StatCard.tsx
import type { ReactNode } from 'react';

interface StatCardProps {
    title: string;
    value: string | number;
    icon: ReactNode;
    note?: string;
}

export const StatCard: React.FC<StatCardProps> = ({ title, value, icon, note }) => (
    <div className="bg-white p-6 rounded-lg shadow-md flex flex-col justify-between transition-transform hover:scale-105 hover:shadow-lg">
        <div>
            <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-gray-500 truncate">{title}</p>
                <div className="text-gray-400">{icon}</div>
            </div>
            <p className="text-3xl font-bold text-gray-800 mt-1">{value}</p>
        </div>
        {note && <p className="text-xs text-gray-400 mt-3">{note}</p>}
    </div>
);
