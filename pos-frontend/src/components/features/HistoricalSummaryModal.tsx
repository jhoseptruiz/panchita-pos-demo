// src/components/features/HistoricalSummaryModal.tsx

import React, { useState } from 'react';
import { Modal } from '../ui/Modal';
import { ClosingSummary } from './ClosingSummary';
import { useAppContext } from '../../contexts/AppContext';
import { apiService } from '../../services/apiService';

interface SummaryData {
    totalSales: number;
    totalCardSales: number;
    totalTransferSales: number;
    totalProveedorASales: number;
    totalProveedorBSales: number;
    totalCigarroSales: number;
    totalCashSales: number;
}

interface SessionInfo {
    startAmount: number;
    systemBalance: number;
    closingCashCount: number;
    difference: number;
}

interface HistoricalSummaryModalProps {
    isOpen: boolean;
    onClose: () => void;
    summary: SummaryData | null;
    sessionInfo: SessionInfo | null;
    employeeName: string | null;
}

export const HistoricalSummaryModal: React.FC<HistoricalSummaryModalProps> = ({ isOpen, onClose, summary, sessionInfo, employeeName }) => {
    const { showModal } = useAppContext();
    const [isPrinting, setIsPrinting] = useState(false);

    if (!isOpen || !summary || !sessionInfo) return null;

    const handlePrint = async () => {
        if (!summary || !sessionInfo || !employeeName) return;
        setIsPrinting(true);
        try {
            await apiService.post('/print/closing-summary', {
                summary: summary,
                sessionInfo: sessionInfo,
                userInfo: { name: employeeName }
            });
            showModal('Éxito', 'El resumen se ha enviado a la impresora.', 'success');
        } catch (error: any) {
            showModal('Error de Impresión', `No se pudo imprimir: ${error.message}`, 'error');
        } finally {
            setIsPrinting(false);
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Resumen de Cierre Histórico" size="2xl">
            {/* --- CORRECCIÓN AQUÍ: Se eliminan las props que no existen y se usan las correctas --- */}
            <ClosingSummary
                summary={summary}
                sessionInfo={sessionInfo}
                onPrint={handlePrint}
                isPrinting={isPrinting}
                isHistorical={true}
                onClose={onClose} // Se usa onClose para cerrar el modal
            />
        </Modal>
    );
};