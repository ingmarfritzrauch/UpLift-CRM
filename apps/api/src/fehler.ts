import {
  ArgumentsHost, BadRequestException, Catch, ConflictException, ExceptionFilter,
  ForbiddenException, HttpException, InternalServerErrorException, Logger, NotFoundException, PayloadTooLargeException,
} from '@nestjs/common';
import type { Response } from 'express';

/** Übersetzt Fehler der Datenbank in verständliche HTTP-Antworten. */
@Catch()
export class FehlerFilter implements ExceptionFilter {
  private readonly log = new Logger('Fehler');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const http = err instanceof HttpException ? err : this.ausDatenbank(err);
    res.status(http.getStatus()).json(http.getResponse());
  }

  private ausDatenbank(err: unknown): HttpException {
    if ((err as { type?: string })?.type === 'entity.too.large') return new PayloadTooLargeException('Die Datei ist zu groß (Belege höchstens 10 MB, sonst 25 MB; große Dateien bitte direkt in Studio hochladen).');
    const code = (err as { code?: string })?.code;
    switch (code) {
      case '42501': return new ForbiddenException('Keine Berechtigung für diese Aktion.');
      case '23503': return new BadRequestException('Verknüpfter Datensatz fehlt oder gehört zu einem anderen Mandanten.');
      case '23505': return new ConflictException('Ein Datensatz mit diesen Angaben existiert bereits.');
      case '23514': return new BadRequestException('Pflichtangaben fehlen oder sind ungültig.');
      case '22P02': return new BadRequestException('Ungültiger Wert.');
      case 'P0001': return new BadRequestException((err as Error).message);
      case 'P0002': return new NotFoundException((err as Error).message);
      default:
        this.log.error(err);
        return new InternalServerErrorException('Interner Fehler.');
    }
  }
}
