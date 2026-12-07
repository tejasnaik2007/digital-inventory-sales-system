import { createContext, useCallback, useContext, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';

const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, tone = 'info') => {
    const id = crypto.randomUUID();
    setToasts((list) => [...list, { id, message, tone }]);
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 4200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[80] flex w-[min(100%-2rem,22rem)] flex-col gap-2">
        {toasts.map((toast) => (
          <div key={toast.id} className={`pointer-events-auto rounded-2xl border px-4 py-3 text-sm shadow-2xl ${toast.tone === 'error' ? 'border-rose-400/40 bg-[#2a1218] text-rose-100' : 'border-white/10 bg-panel text-ink'}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function Logo({ className = 'h-9 w-9' }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#10182B" />
      <path d="M16 46 L32 14 L48 46 H40.5 L32 28.5 L23.5 46 H16Z" fill={`url(#${id})`} />
      <path d="M26.2 36.5 H37.8" stroke="#22D3EE" strokeWidth="3" strokeLinecap="round" />
      <defs>
        <linearGradient id={id} x1="16" y1="14" x2="50" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4F8CFF" />
          <stop offset="0.55" stopColor="#8B5CF6" />
          <stop offset="1" stopColor="#22D3EE" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 font-[family-name:var(--font-display)] text-lg font-semibold tracking-tight">
      <Logo />
      Aurion
    </span>
  );
}

export function Field({ label, error, children }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="text-muted">{label}</span>
      {children}
      {error ? <span className="block text-xs text-rose-300">{error}</span> : null}
    </label>
  );
}

export function Photo({ src, alt, className, width, height, eager = false }) {
  const [current, setCurrent] = useState(src);
  return (
    <img
      src={current}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      className={className}
      onError={() => {
        if (!current.endsWith('/images/fallback.svg')) setCurrent('/images/fallback.svg');
      }}
    />
  );
}

export function Spinner({ label = 'Loading Aurion' }) {
  return (
    <div className="grid min-h-[40vh] place-items-center" role="status">
      <div className="flex flex-col items-center gap-4">
        <Logo className="h-14 w-14" />
        <Loader2 className="animate-spin text-cyan" />
        <p className="text-sm text-muted">{label}</p>
      </div>
    </div>
  );
}

export function Empty({ title, body, action }) {
  return (
    <div className="card px-6 py-12 text-center">
      <h3 className="font-[family-name:var(--font-display)] text-xl">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <button className="absolute inset-0" aria-label="Close dialog" onClick={onClose} />
      <div className="card relative z-10 max-h-[90vh] w-full max-w-2xl overflow-auto p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-[family-name:var(--font-display)] text-xl">{title}</h2>
          <button className="btn btn-ghost px-3 py-1" onClick={onClose} type="button">Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Badge({ children, tone = 'blue' }) {
  const tones = {
    blue: 'bg-blue/15 text-blue',
    violet: 'bg-violet/15 text-violet',
    cyan: 'bg-cyan/15 text-cyan',
    rose: 'bg-rose-400/15 text-rose-300',
    amber: 'bg-amber-300/15 text-amber-200',
  };
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone] || tones.blue}`}>{children}</span>;
}
