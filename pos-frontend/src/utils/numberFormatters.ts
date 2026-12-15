// src/utils/numberFormatters.ts
// Formateadores de números con puntos de miles para Chile (ej: 15.000)

export const formatThousands = (val: string | number | undefined | null): string => {
    if (val === undefined || val === null || val === '') return '';
    const str = val.toString();
    
    // Separar parte entera y decimal si existiera
    const parts = str.split('.');
    const integerDigits = parts[0].replace(/\D/g, '');
    if (!integerDigits) return '';
    
    const formattedInteger = parseInt(integerDigits, 10).toLocaleString('es-CL');
    return parts.length > 1 ? `${formattedInteger},${parts[1]}` : formattedInteger;
};

export const parseThousands = (val: string): number => {
    if (!val) return 0;
    const cleanStr = val.replace(/\./g, '').replace(',', '.');
    return parseFloat(cleanStr) || 0;
};
