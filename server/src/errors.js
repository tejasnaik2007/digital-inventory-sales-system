export class ApiError extends Error {
  constructor(status, message, errors, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.code = code;
  }
}

export function errorBody(err) {
  const body = { success: false, message: err.message };
  if (err.errors) body.errors = err.errors;
  if (err.code) body.code = err.code;
  return body;
}
