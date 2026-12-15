// src/components/features/TypeCodeModal.tsx
//
// Teclear un código de barras a mano, con el teclado de la pantalla. Para
// cuando la pistola no lee (etiqueta arrugada, código dañado): la cajera
// escribe los números impresos bajo las barras y sigue igual que si hubiera
// escaneado. También sirve en una tablet sin lector.

import React, { useState, useEffect } from 'react';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { ScanLine, X } from 'lucide-react';
import { Numpad } from '../ui/Numpad';

interface TypeCodeModalProps {
    isOpen: boolean;
    onClose: () => void;
    onCode: (code: string) => void;
}

export const TypeCodeModal: React.FC<TypeCodeModalProps> = ({ isOpen, onClose, onCode }) => {
    const [code, setCode] = useState('');

    useEffect(() => { if (isOpen) setCode(''); }, [isOpen]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (code.length < 4) return;
        onClose();
        onCode(code);
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Ingresar código"
            footer={
                <div className="flex w-full justify-between">
                    <Button variant="secondary" onClick={onClose}><Icon icon={X} /> Cancelar</Button>
                    <Button type="submit" form="type-code-form" className="bg-blue-600 text-white font-bold" disabled={code.length < 4}>
                        <Icon icon={ScanLine} /> Buscar
                    </Button>
                </div>
            }
        >
            <form id="type-code-form" onSubmit={handleSubmit} className="space-y-4">
                <p className="text-center text-gray-600 font-medium text-sm">
                    Los números que están bajo las barras, cuando el lector no lee.
                </p>
                <Input
                    label="Código de barras"
                    type="text"
                    value={code}
                    readOnly
                    placeholder="7802..."
                    className="text-center text-2xl font-extrabold tracking-widest text-blue-950 py-3 bg-blue-50/60 border-2 border-blue-300 rounded-xl cursor-default"
                />
                <Numpad value={code} onChange={setCode} maxLength={14} allowLeadingZero />
            </form>
        </Modal>
    );
};
