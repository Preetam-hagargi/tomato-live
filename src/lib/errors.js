export class AppError extends Error {
 constructor(statusCode, code, message, details) {
 super(message);
 Object.assign(this, { statusCode, code, details });
 }
}
export const notFound = (what) => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const forbidden = () => new AppError(403, 'FORBIDDEN', 'Not allowed');
export const conflict = (code, message) => new AppError(409, code, message);
// Every error leaves the API in this one shape.
export function errorHandler(error, req, reply) {
 if (error.validation) {
 return reply.code(400).send({
 error: { code: 'VALIDATION_ERROR', message: error.message,
 details: error.validation },
 });
 }
 const status = error.statusCode ?? 500;
 if (status >= 500) req.log.error(error);
 const code = status >= 500 ? 'INTERNAL_ERROR' : error.code ?? 'BAD_REQUEST';
 const message = status >= 500 ? 'Something went wrong' : error.message;
 return reply.code(status).send({
 error: { code, message, details: error.details },
 });
}