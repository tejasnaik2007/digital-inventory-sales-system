import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth.jsx';
import { Landing } from '../pages/Landing.jsx';
import { LoginPage, RegisterPage } from '../pages/AuthPages.jsx';
import { ToastProvider } from '../ui.jsx';

vi.mock('../api.js', () => ({
  api: {
    get: vi.fn(() => Promise.reject({ response: { status: 401 } })),
    post: vi.fn(),
  },
  errorMessage: (error, fallback = 'Something went wrong') => error?.response?.data?.message || fallback,
  apiOrigin: () => 'http://localhost:4000',
}));

afterEach(() => cleanup());

function wrap(ui) {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <AuthProvider>{ui}</AuthProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('landing', () => {
  it('shows the headline and scrolls to features', async () => {
    const user = userEvent.setup();
    wrap(<Landing />);
    expect(screen.getByRole('heading', { name: /Smarter Inventory/i })).toBeInTheDocument();
    const features = document.getElementById('features');
    features.scrollIntoView = vi.fn();
    await user.click(screen.getByRole('button', { name: /explore features/i }));
    expect(features.scrollIntoView).toHaveBeenCalled();
  });
});

describe('auth forms', () => {
  it('blocks a registration when passwords differ', async () => {
    const user = userEvent.setup();
    wrap(<RegisterPage />);
    await user.type(screen.getByLabelText(/full name/i), 'Ava Quinn');
    await user.type(screen.getByLabelText(/^email$/i), 'ava@example.com');
    await user.type(screen.getByLabelText(/^phone$/i), '+14155550130');
    await user.type(screen.getByLabelText(/^password$/i), 'Owner@12345');
    await user.type(screen.getByLabelText(/confirm password/i), 'Other@12345');
    await user.click(screen.getByRole('button', { name: /get started/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i);
  });

  it('asks for an email and password before login', async () => {
    const user = userEvent.setup();
    wrap(<LoginPage />);
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/enter your email and password/i);
  });
});
