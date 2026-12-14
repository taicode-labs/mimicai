import { SystemError } from '@errors'
import { Prisma } from '@prisma/generated/client'

function toSystemError(operation: string, error: Error, cause: unknown): InstanceType<typeof SystemError> {
  return new SystemError('DATABASE_ERROR', { operation, table: 'unknown', cause }, error.message)
}

export function translatePrismaError(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return toSystemError('ClientKnown', error, { code: error.code, meta: error.meta, message: error.message })
  }
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    return toSystemError('ClientUnknown', error, { message: error.message })
  }
  if (error instanceof Prisma.PrismaClientValidationError) {
    return toSystemError('PrismaClientValidation', error, { message: error.message })
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return toSystemError('PrismaClientInitialization', error, { message: error.message, errorCode: error.errorCode })
  }
  if (error instanceof Prisma.PrismaClientRustPanicError) {
    return toSystemError('PrismaClientRustPanic', error, { message: error.message })
  }
  return error
}
