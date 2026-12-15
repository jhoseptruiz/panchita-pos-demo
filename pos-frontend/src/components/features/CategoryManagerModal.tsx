import React, { useState, useEffect, useCallback } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Plus, Edit2, Check, X } from 'lucide-react';
import { apiService as api } from '../../services/apiService';
import type { Category, CompositionRule } from '../../types/definitions';

interface CategoryManagerModalProps {
    isOpen: boolean;
    onClose: () => void;
    mode?: 'inventory' | 'order_catalog' | 'all';
}

export const CategoryManagerModal: React.FC<CategoryManagerModalProps> = ({ isOpen, onClose, mode = 'all' }) => {
    const [activeTab, setActiveTab] = useState<'categories' | 'rules'>('categories');
    const [categories, setCategories] = useState<Category[]>([]);
    const [rules, setRules] = useState<CompositionRule[]>([]);
    const [loading, setLoading] = useState(false);
    
    // Formulario en línea para edición directa en el elemento
    const [editingCategory, setEditingCategory] = useState<Partial<Category> | null>(null);
    const [editingRule, setEditingRule] = useState<Partial<CompositionRule> | null>(null);

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            const [catsData, rulesData] = await Promise.all([
                api.get<Category[]>('/categories'),
                api.get<CompositionRule[]>('/composition-rules')
            ]);
            setCategories(catsData || []);
            setRules(rulesData || []);
        } catch (error) {
            console.error("Error fetching categories or rules", error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            fetchData();
            setActiveTab('categories');
        } else {
            setEditingCategory(null);
            setEditingRule(null);
        }
    }, [isOpen, fetchData]);

    const handleSaveCategory = async () => {
        if (!editingCategory?.name?.trim()) return;
        try {
            const defaultBeh = mode === 'inventory' ? 'standalone' : (mode === 'order_catalog' ? 'base' : 'standalone');
            const payload = {
                name: editingCategory.name.trim(),
                behavior: editingCategory.behavior || defaultBeh,
                isActive: editingCategory.isActive !== false
            };
            if (editingCategory.id) {
                await api.put(`/categories/${editingCategory.id}`, payload);
            } else {
                await api.post('/categories', payload);
            }
            setEditingCategory(null);
            fetchData();
        } catch (error) {
            console.error("Error saving category", error);
            alert("Error al guardar categoría");
        }
    };

    const handleSaveRule = async () => {
        if (!editingRule?.baseCategory?.id || !editingRule?.allowedCategory?.id) return;
        try {
            const payload = {
                baseCategoryId: editingRule.baseCategory.id,
                allowedCategoryId: editingRule.allowedCategory.id,
                minItems: Number(editingRule.minItems || 0),
                maxItems: Number(editingRule.maxItems || 1),
                isActive: editingRule.isActive !== false
            };
            if (editingRule.id) {
                await api.put(`/composition-rules/${editingRule.id}`, payload);
            } else {
                await api.post('/composition-rules', payload);
            }
            setEditingRule(null);
            fetchData();
        } catch (error) {
            console.error("Error saving rule", error);
            alert("Error al guardar regla");
        }
    };

    const formatBehavior = (behavior: string) => {
        switch (behavior) {
            case 'base': return 'Base (Ej. Torta)';
            case 'ingredient': return 'Ingrediente';
            case 'standalone': return 'Venta Directa';
            default: return behavior;
        }
    };

    const displayCategories = categories.filter(c => {
        if (mode === 'inventory') return c.behavior === 'standalone' || !c.behavior;
        if (mode === 'order_catalog') return c.behavior === 'base' || c.behavior === 'ingredient';
        return true;
    });

    if (!isOpen) return null;

    const modalTitle = mode === 'inventory' 
        ? "Categorías de Venta Directa" 
        : (mode === 'order_catalog' ? "Categorías y Reglas de Pedidos" : "Gestor de Categorías y Reglas");

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={modalTitle}
            size="lg"
        >
            {mode !== 'inventory' && (
                <div className="flex border-b mb-4">
                    <button
                        className={`px-4 py-2 font-medium ${activeTab === 'categories' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`}
                        onClick={() => setActiveTab('categories')}
                    >
                        Categorías
                    </button>
                    <button
                        className={`px-4 py-2 font-medium ${activeTab === 'rules' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`}
                        onClick={() => setActiveTab('rules')}
                    >
                        Reglas de Pedidos
                    </button>
                </div>
            )}

            <div className="space-y-4">
                {loading && <p className="text-center text-gray-500 py-4">Cargando...</p>}
                
                {!loading && activeTab === 'categories' && (
                    <div className="space-y-4">
                        <Button 
                            variant="secondary" 
                            className="w-full justify-center shadow-sm font-semibold"
                            onClick={() => setEditingCategory({ 
                                isActive: true, 
                                behavior: mode === 'inventory' ? 'standalone' : (mode === 'order_catalog' ? 'base' : 'standalone') 
                            })}
                            disabled={!!editingCategory}
                        >
                            <Icon icon={Plus} /> Nueva Categoría
                        </Button>

                        {/* Formulario solo para NUEVA categoría (sin ID) */}
                        {editingCategory && !editingCategory.id && (
                            <div className="bg-blue-50 p-4 rounded-xl space-y-3 border border-blue-200 shadow-sm animate-fadeIn">
                                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900">Nueva Categoría</h4>
                                <div>
                                    <label className="text-xs font-bold text-gray-700">Nombre de Categoría</label>
                                    <input 
                                        className="w-full p-2.5 rounded-lg border border-gray-300 text-sm font-medium mt-1 focus:ring-2 focus:ring-blue-500 bg-white"
                                        value={editingCategory.name || ''}
                                        onChange={(e) => setEditingCategory({...editingCategory, name: e.target.value})}
                                        placeholder="Ej. Frutas y Verduras, Panadería..."
                                        autoFocus
                                    />
                                </div>
                                {mode === 'all' && (
                                    <div>
                                        <label className="text-xs font-bold text-gray-700">Comportamiento</label>
                                        <select 
                                            className="w-full p-2 rounded-lg border border-gray-300 text-sm font-medium mt-1 bg-white"
                                            value={editingCategory.behavior || 'standalone'}
                                            onChange={(e) => setEditingCategory({...editingCategory, behavior: e.target.value as any})}
                                        >
                                            <option value="standalone">Venta Directa</option>
                                            <option value="base">Base (Ej. Torta)</option>
                                            <option value="ingredient">Ingrediente/Opción</option>
                                        </select>
                                    </div>
                                )}
                                <div className="flex justify-end space-x-2 pt-1">
                                    <Button variant="ghost" size="sm" onClick={() => setEditingCategory(null)}>Cancelar</Button>
                                    <Button size="sm" className="bg-blue-600 text-white font-bold px-4" onClick={handleSaveCategory}>Guardar</Button>
                                </div>
                            </div>
                        )}

                        {/* Listado de categorías con EDICIÓN EN LÍNEA en la misma posición */}
                        <div className="divide-y border rounded-xl overflow-hidden bg-white shadow-sm">
                            {displayCategories.length === 0 ? (
                                <p className="p-6 text-center text-gray-400 italic">No hay categorías registradas.</p>
                            ) : (
                                displayCategories.map(cat => (
                                    <div key={cat.id} className="transition-all">
                                        {editingCategory?.id === cat.id ? (
                                            /* ✏️ Edición en línea justo donde se hizo clic */
                                            <div className="p-3 bg-blue-50/80 border-l-4 border-blue-600 space-y-2 animate-fadeIn">
                                                <div className="flex justify-between items-center">
                                                    <span className="text-xs font-bold text-blue-900 uppercase tracking-wide">Editar Categoría</span>
                                                    <div className="flex gap-2">
                                                        <Button variant="ghost" size="sm" onClick={() => setEditingCategory(null)}>
                                                            <Icon icon={X} className="w-4 h-4 mr-1 text-gray-500" /> Cancelar
                                                        </Button>
                                                        <Button size="sm" className="bg-blue-600 text-white font-bold px-4" onClick={handleSaveCategory}>
                                                            <Icon icon={Check} className="w-4 h-4 mr-1" /> Guardar
                                                        </Button>
                                                    </div>
                                                </div>

                                                <input 
                                                    className="w-full p-2.5 rounded-lg border border-blue-300 text-base font-bold text-gray-900 bg-white focus:ring-2 focus:ring-blue-500"
                                                    value={editingCategory.name || ''}
                                                    onChange={(e) => setEditingCategory({...editingCategory, name: e.target.value})}
                                                    placeholder="Nombre de categoría"
                                                    autoFocus
                                                />

                                                {mode === 'all' && (
                                                    <div>
                                                        <label className="text-xs font-bold text-gray-700">Comportamiento</label>
                                                        <select 
                                                            className="w-full p-2 rounded-lg border border-blue-300 text-xs font-medium bg-white"
                                                            value={editingCategory.behavior || 'standalone'}
                                                            onChange={(e) => setEditingCategory({...editingCategory, behavior: e.target.value as any})}
                                                        >
                                                            <option value="standalone">Venta Directa</option>
                                                            <option value="base">Base (Ej. Torta)</option>
                                                            <option value="ingredient">Ingrediente/Opción</option>
                                                        </select>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            /* Visualización Normal */
                                            <div className="p-3.5 flex justify-between items-center hover:bg-gray-50">
                                                <div>
                                                    <p className="font-bold text-gray-800 text-sm">{cat.name}</p>
                                                    {mode !== 'inventory' && <p className="text-xs text-gray-500">{formatBehavior(cat.behavior)}</p>}
                                                </div>
                                                <Button 
                                                    variant="ghost" 
                                                    size="sm" 
                                                    onClick={() => setEditingCategory(cat)}
                                                    className="hover:bg-blue-50 text-blue-600 border border-blue-100 px-3"
                                                >
                                                    <Icon icon={Edit2} className="w-4 h-4 mr-1 text-blue-600" /> Editar
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                )}

                {!loading && activeTab === 'rules' && mode !== 'inventory' && (
                    <div className="space-y-4">
                        <Button 
                            variant="secondary" 
                            className="w-full justify-center font-semibold"
                            onClick={() => setEditingRule({ isActive: true, minItems: 0, maxItems: 1 })}
                            disabled={!!editingRule}
                        >
                            <Icon icon={Plus} /> Nueva Regla
                        </Button>

                        {editingRule && (
                            <div className="bg-green-50 p-4 rounded-xl space-y-3 border border-green-200">
                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <label className="text-sm font-semibold">Categoría Base</label>
                                        <select 
                                            className="w-full p-2 rounded border"
                                            value={editingRule.baseCategory?.id || ''}
                                            onChange={(e) => setEditingRule({...editingRule, baseCategory: { id: e.target.value } as any})}
                                        >
                                            <option value="">Seleccione...</option>
                                            {categories.filter(c => c.behavior === 'base').map(c => (
                                                <option key={c.id} value={c.id}>{c.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-sm font-semibold">Categoría Permitida</label>
                                        <select 
                                            className="w-full p-2 rounded border"
                                            value={editingRule.allowedCategory?.id || ''}
                                            onChange={(e) => setEditingRule({...editingRule, allowedCategory: { id: e.target.value } as any})}
                                        >
                                            <option value="">Seleccione...</option>
                                            {categories.filter(c => c.behavior !== 'base').map(c => (
                                                <option key={c.id} value={c.id}>{c.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="text-sm font-semibold">Min</label>
                                        <input type="number" min="0" className="w-full p-2 rounded border" value={editingRule.minItems ?? 0} onChange={(e) => setEditingRule({...editingRule, minItems: parseInt(e.target.value)})} />
                                    </div>
                                    <div>
                                        <label className="text-sm font-semibold">Max</label>
                                        <input type="number" min="1" className="w-full p-2 rounded border" value={editingRule.maxItems ?? 1} onChange={(e) => setEditingRule({...editingRule, maxItems: parseInt(e.target.value)})} />
                                    </div>
                                </div>
                                <div className="flex justify-end space-x-2 pt-2">
                                    <Button variant="ghost" size="sm" onClick={() => setEditingRule(null)}>Cancelar</Button>
                                    <Button size="sm" onClick={handleSaveRule}>Guardar</Button>
                                </div>
                            </div>
                        )}

                        <div className="divide-y border rounded-xl overflow-hidden bg-white shadow-sm">
                            {rules.map(rule => (
                                <div key={rule.id} className="p-3 flex justify-between items-center hover:bg-gray-50">
                                    <div>
                                        <p className="font-semibold">{rule.baseCategory?.name} + {rule.allowedCategory?.name}</p>
                                        <p className="text-xs text-gray-500">Min: {rule.minItems} | Max: {rule.maxItems}</p>
                                    </div>
                                    <Button variant="ghost" size="sm" onClick={() => setEditingRule(rule)}>
                                        <Icon icon={Edit2} className="w-4 h-4 text-blue-600" />
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </Modal>
    );
};
