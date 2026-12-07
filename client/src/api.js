import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  withCredentials: true,
  headers: { 'X-Aurion-Request': '1' },
});

let refreshing = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config || {};
    const url = original.url || '';
    const skip = url.includes('/api/auth/') || url.includes('/api/admin/login');
    if (error.response?.status === 401 && !original._retry && !skip) {
      original._retry = true;
      refreshing = refreshing || api.post('/api/auth/refresh').finally(() => {
        refreshing = null;
      });
      try {
        await refreshing;
        return api(original);
      } catch (refreshError) {
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  },
);

export function errorMessage(error, fallback = 'Something went wrong') {
  return error?.response?.data?.message || fallback;
}

export function apiOrigin() {
  return import.meta.env.VITE_API_URL || '';
}
