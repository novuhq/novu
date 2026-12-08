import axios from 'axios';

export type PhotonLoggableError = {
  name?: string;
  message: string;
  status?: number;
  code?: string;
  providerCode?: string;
  providerMessage?: string;
  method?: string;
  path?: string;
};

/**
 * Reduces an error from a Photon call to fields that are safe to log.
 *
 * Never log a raw Axios error: pino serializes every enumerable property, so
 * `config.auth`, `config.headers.Authorization`, the request's raw header
 * string (`Authorization: Basic …`) and `_options.auth` / `_currentUrl`
 * (`projectId:projectSecret@host`) all end up in the log line, and the logger's
 * key-based redaction misses most of them.
 */
export function toLoggablePhotonError(err: unknown): PhotonLoggableError {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { code?: unknown; message?: unknown; error?: unknown } | undefined;
    const providerCode =
      typeof data?.code === 'string' ? data.code : typeof data?.error === 'string' ? data.error : undefined;

    return {
      name: err.name,
      message: err.message,
      status: err.response?.status,
      code: err.code,
      providerCode,
      providerMessage: typeof data?.message === 'string' ? data.message : undefined,
      method: err.config?.method?.toUpperCase(),
      path: safePath(err.config?.url),
    };
  }

  if (err instanceof Error) {
    return { name: err.name, message: err.message };
  }

  return { message: String(err) };
}

/** Drops query string and any userinfo from the request URL. */
function safePath(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }

  try {
    return new URL(url, 'http://placeholder').pathname;
  } catch {
    return undefined;
  }
}
