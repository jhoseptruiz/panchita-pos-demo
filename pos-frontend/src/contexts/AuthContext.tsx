import { useState, useEffect, createContext, useContext, type ReactNode } from 'react';
import type { User } from '../types/definitions';

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (token: string, user: User) => void;
  logout: () => void;
  isAdmin: boolean;
  canManageInventory: boolean;
  canManageSuppliers: boolean;
  isReportsOnlyMode: boolean; // <-- NUEVA LÍNEA
  enterReportsOnlyMode: (token: string, user: User) => void; // <-- NUEVA LÍNEA
}

export const AuthContext = createContext<AuthContextType | null>(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
    const [user, setUser] = useState<User | null>(null);
    const [token, setToken] = useState<string | null>(sessionStorage.getItem("token"));
    const [isReportsOnlyMode, setIsReportsOnlyMode] = useState<boolean>(sessionStorage.getItem("reportsOnlyMode") === "true"); // <-- NUEVA LÍNEA
    
    useEffect(() => {
        const storedUser = sessionStorage.getItem("user");
        if (storedUser && token) { 
            try { 
                setUser(JSON.parse(storedUser)); 
            } catch (e) { 
                console.error("Failed to parse user data from session storage", e);
                sessionStorage.clear(); 
            } 
        } 
        else if (!token) { 
            sessionStorage.clear(); 
        }
    }, [token]);
    
    const login = (newToken: string, userData: User) => {
        sessionStorage.setItem("token", newToken);
        sessionStorage.setItem("user", JSON.stringify(userData));
        sessionStorage.removeItem("reportsOnlyMode"); // Asegurarse que no esté en modo reportes
        setToken(newToken);
        setUser(userData);
        setIsReportsOnlyMode(false);
    };

    // --- NUEVA FUNCIÓN ---
    const enterReportsOnlyMode = (newToken: string, userData: User) => {
        sessionStorage.setItem("token", newToken);
        sessionStorage.setItem("user", JSON.stringify(userData));
        sessionStorage.setItem("reportsOnlyMode", "true");
        setToken(newToken);
        setUser(userData);
        setIsReportsOnlyMode(true);
    };
    
    const logout = () => {
        sessionStorage.clear();
        setToken(null);
        setUser(null);
        setIsReportsOnlyMode(false); // <-- NUEVA LÍNEA
        window.location.reload();
    };

    const isAdmin = user?.role === 'admin';
    const canManageInventory = user?.role === 'admin' || user?.role === 'cajero';
    const canManageSuppliers = user?.role === 'admin' || user?.role === 'cajero';

    const value = { user, token, login, logout, isAdmin, canManageInventory, canManageSuppliers, isReportsOnlyMode, enterReportsOnlyMode }; // <-- NUEVOS VALORES

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};