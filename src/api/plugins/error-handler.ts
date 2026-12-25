import type { FastifyInstance, FastifyError } from "fastify";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("error-handler");

/**
 * Registers global error and not-found handlers on the Fastify instance.
 * Must be called on the root app instance before registering routes.
 */
export function registerErrorHandler(fastify: FastifyInstance): void {
  fastify.setNotFoundHandler((_request, reply) => {
    void reply.status(404).send({
      error: "Not Found",
      message: "The requested route does not exist",
      statusCode: 404,
    });
  });

  fastify.setErrorHandler((error: FastifyError, _request, reply) => {
    const statusCode = error.statusCode ?? 500;

    // Fastify validation errors
    if (error.validation) {
      log.warn("Validation error", {
        message: error.message,
        validation: JSON.stringify(error.validation),
      });
      void reply.status(400).send({
        error: "Bad Request",
        message: error.message,
        statusCode: 400,
        details: error.validation,
      });
      return;
    }

    if (statusCode >= 500) {
      log.error("Internal server error", {
        message: error.message,
        stack: error.stack,
        statusCode,
      });
    } else {
      log.warn("Request error", {
        message: error.message,
        statusCode,
      });
    }

    void reply.status(statusCode).send({
      error:
        statusCode === 404
          ? "Not Found"
          : statusCode >= 500
          ? "Internal Server Error"
          : "Bad Request",
      message: statusCode >= 500 ? "An internal error occurred" : error.message,
      statusCode,
    });
  });
}
