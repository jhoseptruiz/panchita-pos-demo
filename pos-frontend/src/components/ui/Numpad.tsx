import React from 'react';
import { Delete } from 'lucide-react';

interface NumpadProps {
    value: string;
    onChange: (value: string) => void;
    allowDecimal?: boolean;
    maxLength?: number;
    // Para códigos de barras: un 0 al principio es parte del código, no un monto vacío.
    allowLeadingZero?: boolean;
}

export const Numpad: React.FC<NumpadProps> = ({ value, onChange, allowDecimal = false, maxLength = 10, allowLeadingZero = false }) => {
    const handlePress = (key: string) => {
        if (value.length >= maxLength && key !== 'Backspace') return;

        if (key === 'Backspace') {
            onChange(value.slice(0, -1));
        } else if (key === '.') {
            if (allowDecimal && !value.includes('.')) {
                onChange(value === '' ? '0.' : value + '.');
            }
        } else if (key === '000') {
            if (value.length + 3 <= maxLength) {
                 if (!allowLeadingZero && (value === '' || value === '0')) onChange('0');
                 else onChange(value + '000');
            }
        } else {
            if (value === '0' && !allowLeadingZero) onChange(key);
            else onChange(value + key);
        }
    };

    const btnClass = "h-11 md:h-12 text-xl font-semibold bg-gray-100 hover:bg-gray-200 active:bg-gray-300 rounded-xl transition-colors flex items-center justify-center select-none shadow-sm border border-gray-200 cursor-pointer";

    return (
        <div className="grid grid-cols-3 gap-1.5 w-full max-w-sm mx-auto">
            <button type="button" onClick={() => handlePress('1')} className={btnClass}>1</button>
            <button type="button" onClick={() => handlePress('2')} className={btnClass}>2</button>
            <button type="button" onClick={() => handlePress('3')} className={btnClass}>3</button>
            <button type="button" onClick={() => handlePress('4')} className={btnClass}>4</button>
            <button type="button" onClick={() => handlePress('5')} className={btnClass}>5</button>
            <button type="button" onClick={() => handlePress('6')} className={btnClass}>6</button>
            <button type="button" onClick={() => handlePress('7')} className={btnClass}>7</button>
            <button type="button" onClick={() => handlePress('8')} className={btnClass}>8</button>
            <button type="button" onClick={() => handlePress('9')} className={btnClass}>9</button>
            <button type="button" onClick={() => handlePress(allowDecimal ? '.' : '000')} className={btnClass}>{allowDecimal ? '.' : '000'}</button>
            <button type="button" onClick={() => handlePress('0')} className={btnClass}>0</button>
            <button type="button" onClick={() => handlePress('Backspace')} className={`${btnClass} text-red-500 bg-red-50 hover:bg-red-100 border-red-200`}><Delete className="w-8 h-8" /></button>
        </div>
    );
};
