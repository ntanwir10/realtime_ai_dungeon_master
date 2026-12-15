import { Request, Response, NextFunction } from "express";

export interface AppError extends Error {
  statusCode?: number;
  isOperational?: boolean;
  code?: string;
}

// Enhanced error handler middleware
export const errorHandler = (
  error: AppError,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // Respect `status` too: express.json() reports malformed bodies as status 400
  const statusCode =
    error.statusCode || (error as AppError & { status?: number }).status || 500;
  // Client errors (4xx) describe the client's own request, so they are safe to show
  const isOperational = error.isOperational || statusCode < 500;

  // Log error details
  console.error("❌ Error occurred:", {
    message: error.message,
    stack: error.stack,
    statusCode,
    isOperational,
    code: error.code,
    url: req.url,
    method: req.method,
    ip: req.ip,
    userAgent: req.get("User-Agent"),
    timestamp: new Date().toISOString(),
  });

  // Don't leak error details in production
  const isDevelopment = process.env.NODE_ENV === "development";

  const errorResponse = {
    success: false,
    message: isOperational ? error.message : "Internal server error",
    ...(isDevelopment && {
      error: error.message,
      stack: error.stack,
      code: error.code,
    }),
    timestamp: new Date().toISOString(),
  };

  res.status(statusCode).json(errorResponse);
};

// Async error wrapper
export const asyncHandler = (fn: Function) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
