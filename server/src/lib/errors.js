// Bir xil formatdagi xatoliklar — REST va WebSocket ikkalasida ham ishlatiladi.
export class AppError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const badRequest = (code, message) => new AppError(code, message, 400);
export const unauthorized = (code, message) => new AppError(code, message, 401);
export const forbidden = (code, message) => new AppError(code, message, 403);
export const notFound = (code, message) => new AppError(code, message, 404);
export const tooManyRequests = (code, message) => new AppError(code, message, 429);
