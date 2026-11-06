import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Maps database errors to safe HTTP responses; never leaks SQL or internals. */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientUnknownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Database');

  catch(e: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientUnknownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') { status = HttpStatus.CONFLICT; code = 'ALREADY_EXISTS'; }
      else if (e.code === 'P2025') { status = HttpStatus.NOT_FOUND; code = 'NOT_FOUND'; }
      else if (e.code === 'P2003') { status = HttpStatus.CONFLICT; code = 'RELATED_RECORD_CONFLICT'; }
    } else if (/23514|check_violation|append-only|cannot (move|change)/.test(e.message)) {
      status = HttpStatus.CONFLICT; code = 'CONSTRAINT_VIOLATION';
    }
    if (status === HttpStatus.INTERNAL_SERVER_ERROR) this.log.error(e.message);
    res.status(status).json({ statusCode: status, error: code, message: code });
  }
}
