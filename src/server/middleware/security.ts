import type { NextFunction, Request, Response } from 'express';
import { redactSecrets } from '../../core/config/FactoryConfigService.ts';
import { detectHostedPreviewPolicy } from '../../core/environment/EnvironmentDetector.ts';

function extractHostname(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const first = hostHeader.split(',')[0].trim();
  // Handle IPv6 [::1]:3000 or hostname:port
  if (first.startsWith('[')) {
    const end = first.indexOf(']');
    return end !== -1 ? first.slice(0, end + 1).toLowerCase() : first.toLowerCase();
  }
  return first.split(':')[0].toLowerCase();
}

export function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/**
 * Validates Origin / Referer on state-changing HTTP endpoints to prevent cross-site requests.
 */
export function validateOriginMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.get('origin');
  const expectedHost = extractHostname(req.get('x-forwarded-host') || req.get('host'));

  if (originHeader) {
    try {
      const parsedOrigin = new URL(originHeader);
      const originHost = parsedOrigin.hostname.toLowerCase();
      if (originHost !== expectedHost && !(isLoopbackHostname(originHost) && isLoopbackHostname(expectedHost))) {
        res.status(403).json({
          ok: false,
          error: {
            code: 'ORIGIN_MISMATCH',
            message: `Cross-origin state-changing request rejected (${originHost} != ${expectedHost}).`,
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }
    } catch {
      res.status(403).json({
        ok: false,
        error: {
          code: 'INVALID_ORIGIN',
          message: 'Malformed Origin header rejected.',
        },
        timestamp: new Date().toISOString(),
      });
      return;
    }
  }

  next();
}

/**
 * Blocks privileged local Git/pytest execution routes in hosted preview mode or non-loopback requests.
 */
export function requireLocalPrivilegedRuntime(req: Request, res: Response, next: NextFunction): void {
  const policy = detectHostedPreviewPolicy();
  if (!policy.localExecutionAllowed) {
    res.status(501).json({
      ok: false,
      error: {
        code: 'LOCAL_EXECUTION_DISABLED_IN_HOSTED_PREVIEW',
        message:
          'Local Git clone and pytest verification are disabled in hosted preview mode. Run `npm run repo:prepare` and `npm run baseline:verify` in your local terminal.',
      },
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const host = extractHostname(req.get('x-forwarded-host') || req.get('host'));
  if (host && !isLoopbackHostname(host)) {
    res.status(403).json({
      ok: false,
      error: {
        code: 'LOOPBACK_REQUIRED',
        message: 'Privileged local repository execution endpoints accept loopback requests only.',
      },
      timestamp: new Date().toISOString(),
    });
    return;
  }

  next();
}

export function safeErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const statusCode =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 500;
  const code =
    typeof (err as { code?: unknown })?.code === 'string'
      ? (err as { code: string }).code
      : 'INTERNAL_ERROR';
  const rawMessage = err instanceof Error ? err.message : 'Unexpected server error.';

  res.status(statusCode).json({
    ok: false,
    error: {
      code,
      message: redactSecrets(rawMessage),
    },
    timestamp: new Date().toISOString(),
  });
}
