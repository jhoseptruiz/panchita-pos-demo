import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './Button';
import { Icon } from './Icon';
import { apiService } from '../../services/apiService';

interface Props {
    /** Dónde está: va al registro («inventory», «sales», «general»). */
    pantalla: string;
    /** El de toda la app: Recargar recarga la página. El de una pantalla la vuelve a armar. */
    general?: boolean;
    children: React.ReactNode;
}

interface State {
    error: Error | null;
}

/**
 * B3. Si una pantalla falla al dibujarse, muestra un aviso en su lugar en vez de
 * dejar la caja en blanco: si falla Inventario, Ventas sigue. La sesión vive en
 * sessionStorage, así que ni recargar la página la pierde. El error queda en
 * action_logs (Actividad, «Errores de pantalla»).
 */
export class ErrorBoundary extends React.Component<Props, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo) {
        // La primera línea del stack de componentes dice en cuál se cayó.
        const donde = info.componentStack?.trim().split('\n')[0]?.trim();
        const mensaje = `${error.message}${donde ? ` | ${donde}` : ''}`;
        apiService.post('/logs/error-pantalla', { pantalla: this.props.pantalla, mensaje }).catch(() => { /* sin red, sin registro */ });
    }

    private recargar = () => {
        if (this.props.general) window.location.reload();
        else this.setState({ error: null });
    };

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div role="alert" className="h-full flex flex-col items-center justify-center gap-4 p-8 text-center">
                <Icon icon={AlertTriangle} className="w-14 h-14 text-amber-500" />
                <h2 className="text-2xl font-bold text-gray-800">Algo falló en esta pantalla</h2>
                <p className="text-gray-600 max-w-md">
                    La sesión sigue abierta. Toque Recargar; si vuelve a pasar, use otra pantalla y avise al administrador.
                </p>
                <Button onClick={this.recargar} size="lg"><Icon icon={RotateCcw} /> Recargar</Button>
            </div>
        );
    }
}
