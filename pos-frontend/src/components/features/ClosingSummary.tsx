// src/components/features/ClosingSummary.tsx

import React from 'react';
import { Printer, LogOut, CheckCircle, X } from 'lucide-react'; // Se importa X
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';

interface SummaryData {
    totalSales: number;
    totalCardSales: number;
    totalTransferSales: number;
    totalProveedorASales: number;
    totalProveedorBSales: number;
    totalCigarroSales: number;
    totalCashSales: number;
    totalCashIn?: number;
    totalCashOut?: number;
    totalOrderCash?: number;
}

interface SessionInfo {
    startAmount: number;
    // Sin esperado ni diferencia: cierre ciego (la cajera no los ve) o cierre
    // forzado, que nadie contó (K4 y K6 del plan).
    systemBalance?: number | null;
    closingCashCount: number | null;
    difference?: number | null;
}

// --- CORRECCIÓN AQUÍ: Se actualiza la interfaz de props ---
interface ClosingSummaryProps {
    // null = cierre ciego: la cajera ve sólo lo que contó.
    summary: SummaryData | null;
    sessionInfo: SessionInfo;
    onPrint: () => void;
    isPrinting: boolean;
    isHistorical?: boolean; // Se hace opcional, por defecto es 'false'
    // Las siguientes son opcionales porque no existen en el modo histórico
    onLogout?: () => void;
    onContinue?: () => void;
    onClose?: () => void; // Prop para cerrar en modo histórico
}

const SummaryRow: React.FC<{ label: string; value: number; isBold?: boolean }> = ({ label, value, isBold = false }) => (
    <div className={`flex justify-between items-center py-2 px-3 ${isBold ? 'font-bold' : ''}`}>
        <span>{label}</span>
        <span>${Math.round(value).toLocaleString('es-CL')}</span>
    </div>
);

export const ClosingSummary: React.FC<ClosingSummaryProps> = ({
    summary, sessionInfo, onPrint, isPrinting, isHistorical = false, onLogout, onContinue, onClose
}) => {

    const diferencia = sessionInfo.difference ?? null;
    let differenceColor = 'text-gray-800';
    if (diferencia !== null && diferencia > 0) {
        differenceColor = 'text-green-600';
    } else if (diferencia !== null && diferencia < 0) {
        differenceColor = 'text-red-600';
    }

    const formattedDifference = diferencia === null ? 'Sin contar'
        : (diferencia > 0 ? '+$' : '$') + Math.round(diferencia).toLocaleString('es-CL');

    const botones = (
        <div className="pt-4 border-t mt-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
                <Button onClick={onPrint} variant="secondary" className="w-full" disabled={isPrinting}>
                    <Icon icon={Printer} /> {isPrinting ? 'Imprimiendo...' : 'Imprimir Resumen'}
                </Button>
                {onContinue && (
                    <Button onClick={onContinue} variant="secondary" className="w-full">
                        <Icon icon={CheckCircle} /> Finalizado (Seguir en App)
                    </Button>
                )}
                {onLogout && (
                    <Button onClick={onLogout} className="w-full">
                        <Icon icon={LogOut} /> Finalizar y Salir
                    </Button>
                )}
            </div>
        </div>
    );

    // K4. Cierre ciego: lo que contó y nada más. El esperado y la diferencia
    // quedan guardados para el admin.
    if (!summary) {
        return (
            <div className="space-y-6">
                <div className="text-center">
                    <Icon icon={CheckCircle} className="w-12 h-12 text-green-500 mx-auto mb-2" />
                    <h3 className="text-2xl font-bold text-gray-800">Cierre registrado</h3>
                    <p className="text-gray-500">El conteo quedó guardado. La revisión del cuadre la hace un administrador.</p>
                </div>
                <div className="bg-gray-50 p-4 rounded-lg border text-sm space-y-1 max-w-sm mx-auto">
                    <SummaryRow label="Monto Inicial" value={sessionInfo.startAmount} />
                    <SummaryRow label="Total Físico (Contado)" value={sessionInfo.closingCashCount ?? 0} isBold={true} />
                </div>
                {botones}
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="text-center">
                <h3 className="text-2xl font-bold text-gray-800">{isHistorical ? "Resumen de Cierre" : "Cierre de Caja Exitoso"}</h3>
                <p className="text-gray-500">{isHistorical ? "Detalle del cierre de caja consultado." : "A continuación se muestra el resumen del turno."}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-gray-50 p-4 rounded-lg border">
                    <h4 className="text-lg font-semibold text-gray-700 mb-2 text-center border-b pb-2">Cuadre de Caja</h4>
                    <div className="text-sm space-y-1">
                        <SummaryRow label="Monto Inicial" value={sessionInfo.startAmount} />
                        <SummaryRow label="Ventas en Efectivo" value={summary.totalCashSales} />
                        {(summary.totalOrderCash || 0) > 0 && <SummaryRow label="Pedidos de clientes (efectivo)" value={summary.totalOrderCash!} />}
                        {(summary.totalCashIn || 0) > 0 && <SummaryRow label="Ingreso Extra de Dinero" value={summary.totalCashIn!} />}
                        {(summary.totalCashOut || 0) > 0 && <SummaryRow label="Retiro Extra de Dinero" value={summary.totalCashOut!} />}
                        <hr className="my-1" />
                        <SummaryRow label="Total Sist. (Esperado)" value={sessionInfo.systemBalance ?? 0} isBold={true} />
                        <SummaryRow label="Total Físico (Contado)" value={sessionInfo.closingCashCount ?? 0} isBold={true} />
                        <div className={`flex justify-between items-center py-2 px-3 font-bold text-lg ${differenceColor}`}>
                            <span>Diferencia</span>
                            <span>{formattedDifference}</span>
                        </div>
                    </div>
                </div>
                <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
                    <h4 className="text-lg font-semibold text-blue-800 mb-2 text-center border-b border-blue-200 pb-2">Resumen de Ventas</h4>
                    <div className="text-sm space-y-1">
                        <SummaryRow label="Ventas Totales" value={summary.totalSales} isBold={true} />
                        <hr className="my-1" />
                        <SummaryRow label="Ventas con Tarjeta" value={summary.totalCardSales} />
                        <SummaryRow label="Ventas con Transferencia" value={summary.totalTransferSales} />
                        <SummaryRow label="Ventas Categoría Proveedor A" value={summary.totalProveedorASales} />
                        <SummaryRow label="Ventas Categoría Proveedor B" value={summary.totalProveedorBSales} />
                        <SummaryRow label="Ventas Categoría Cigarros" value={summary.totalCigarroSales} />
                    </div>
                </div>
            </div>

            <div className="pt-4 border-t mt-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-3">
                    <Button onClick={onPrint} variant="secondary" className="w-full" disabled={isPrinting}>
                        <Icon icon={Printer} /> {isPrinting ? 'Imprimiendo...' : 'Imprimir Resumen'}
                    </Button>
                    {isHistorical ? (
                        // --- CORRECCIÓN AQUÍ: Se muestra el botón de cerrar en modo histórico ---
                        <Button onClick={onClose} className="w-full">
                            <Icon icon={X} /> Cerrar
                        </Button>
                    ) : (
                        <>
                            {onContinue && (
                                <Button onClick={onContinue} variant="secondary" className="w-full">
                                    <Icon icon={CheckCircle} /> Finalizado (Seguir en App)
                                </Button>
                            )}
                            {onLogout && (
                                <Button onClick={onLogout} className="w-full">
                                    <Icon icon={LogOut} /> Finalizar y Salir
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};