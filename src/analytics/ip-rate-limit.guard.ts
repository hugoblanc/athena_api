import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

const RATE_LIMIT_KEY = 'ipRateLimit';

/**
 * Limite propre à une route (sinon : 60 requêtes / minute / IP, partagées par
 * toutes les routes sans limite propre). Chaque route décorée a son compteur.
 */
export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_KEY, options);

/**
 * Rate-limit simple en mémoire, par IP, sans dépendance externe.
 * Buckets fixes : `limit` requêtes par fenêtre de `windowMs` et par IP.
 *
 * L'IP n'est jamais loggée ni persistée ; elle ne sert qu'à pondérer ce compteur en RAM
 * et la Map est bornée + purgée pour éviter toute fuite mémoire.
 */
@Injectable()
export class IpRateLimitGuard implements CanActivate {
  private static readonly DEFAULT: RateLimitOptions = { limit: 60, windowMs: 60_000 };
  private static readonly MAX_ENTRIES = 50_000;

  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const routeOptions = this.reflector.get<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    const { limit, windowMs } = routeOptions ?? IpRateLimitGuard.DEFAULT;
    const ip = this.resolveIp(request);
    const key = routeOptions
      ? `${ip}|${context.getClass().name}.${context.getHandler().name}`
      : ip;
    const now = Date.now();

    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      this.hits.set(key, entry);
    }

    entry.count += 1;

    if (this.hits.size > IpRateLimitGuard.MAX_ENTRIES) {
      this.purge(now);
    }

    if (entry.count > limit) {
      throw new HttpException(
        'Too many requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  /**
   * `request.ip` tient compte de `trust proxy` (main.ts) : c'est l'IP vue par le
   * proxy CapRover. Le premier élément de X-Forwarded-For, lui, est fourni par
   * le client et permettait de contourner la limite.
   */
  private resolveIp(request: Request): string {
    return request.ip ?? 'unknown';
  }

  /** Supprime les buckets expirés ; en dernier recours, vide tout pour rester borné. */
  private purge(now: number): void {
    for (const [key, value] of this.hits) {
      if (value.resetAt <= now) {
        this.hits.delete(key);
      }
    }
    if (this.hits.size > IpRateLimitGuard.MAX_ENTRIES) {
      this.hits.clear();
    }
  }
}
