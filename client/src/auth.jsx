import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    const response = await api.get('/api/auth/me');
    setUser(response.data.data);
    return response.data.data;
  }, []);

  useEffect(() => {
    refreshUser().catch(() => setUser(null)).finally(() => setLoading(false));
  }, [refreshUser]);

  useEffect(() => {
    const theme = user?.preferences?.theme || localStorage.getItem('aurion-theme') || 'dark';
    document.documentElement.dataset.theme = theme;
  }, [user]);

  const login = useCallback(async (payload, path = '/api/auth/login') => {
    const response = await api.post(path, payload);
    setUser(response.data.data);
    return response.data.data;
  }, []);
  const register = useCallback(async (payload) => {
    const response = await api.post('/api/auth/register', payload);
    setUser(response.data.data);
    return response.data.data;
  }, []);
  const logout = useCallback(async () => {
    await api.post('/api/auth/logout');
    setUser(null);
  }, []);

  const value = useMemo(() => ({
    user, loading, setUser, refreshUser, login, register, logout,
  }), [user, loading, refreshUser, login, register, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
