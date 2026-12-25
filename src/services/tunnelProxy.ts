import { NextResponse } from 'next/server';
import { getTunnelConfigFromSheets } from './googleSheets';

/**
 * Retorna true si la petición se está ejecutando en la nube (Vercel) y debe redirigirse al PC local.
 */
export function isRunningInCloud(): boolean {
  return !!process.env.VERCEL;
}

/**
 * Reenvía la petición HTTP entrante hacia el PC local a través del túnel registrado en Google Sheets.
 */
export async function forwardToLocalTunnel(request: Request, pathname: string): Promise<Response> {
  try {
    const config = await getTunnelConfigFromSheets();
    const tunnelUrl = config.url?.trim().replace(/\/+$/, '');

    if (!tunnelUrl) {
      return NextResponse.json(
        {
          error: 'PC Local no conectado',
          message: 'No hay ningún túnel registrado en Google Sheets. Inicia "Iniciar_Tunel_Local.bat" en tu PC.',
          code: 'TUNNEL_NOT_FOUND',
        },
        { status: 503 }
      );
    }

    const { search } = new URL(request.url);
    const targetUrl = `${tunnelUrl}${pathname}${search}`;

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.delete('connection');

    let body: any = null;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        body = await request.arrayBuffer();
      } catch {}
    }

    let response: Response;
    try {
      response = await fetch(targetUrl, {
        method: request.method,
        headers,
        body,
        // @ts-ignore
        duplex: body ? 'half' : undefined,
      });
    } catch (initialErr: any) {
      // Si la conexión inicial falló, puede que el túnel haya rotado su URL recientemente.
      // Forzar consulta fresca a Google Sheets sin caché.
      try {
        const freshConfig = await getTunnelConfigFromSheets(true);
        const freshUrl = freshConfig.url?.trim().replace(/\/+$/, '');
        if (freshUrl && freshUrl !== tunnelUrl) {
          const freshTargetUrl = `${freshUrl}${pathname}${search}`;
          response = await fetch(freshTargetUrl, {
            method: request.method,
            headers,
            body,
            // @ts-ignore
            duplex: body ? 'half' : undefined,
          });
        } else {
          throw initialErr;
        }
      } catch {
        throw initialErr;
      }
    }

    // Detectar páginas HTML de error del proveedor del túnel (ej. localhost.run "This tunnel isn't connected")
    const respContentType = (response.headers.get('content-type') || '').toLowerCase();
    if (response.status >= 500 && respContentType.includes('text/html')) {
      const htmlBody = await response.text();
      const isDisconnectedTunnel =
        htmlBody.toLowerCase().includes("tunnel isn't connected") ||
        htmlBody.toLowerCase().includes('bad gateway') ||
        htmlBody.toLowerCase().includes('localhost.run');

      if (isDisconnectedTunnel) {
        // Reintentar una vez consultando una URL fresca en Google Sheets sin caché
        try {
          const freshConfig = await getTunnelConfigFromSheets(true);
          const freshUrl = freshConfig.url?.trim().replace(/\/+$/, '');
          if (freshUrl && freshUrl !== tunnelUrl) {
            const retryRes = await fetch(`${freshUrl}${pathname}${search}`, {
              method: request.method,
              headers,
              body,
              // @ts-ignore
              duplex: body ? 'half' : undefined,
            });
            const retryCt = (retryRes.headers.get('content-type') || '').toLowerCase();
            if (!(retryRes.status >= 500 && retryCt.includes('text/html'))) {
              const retryHeaders = new Headers(retryRes.headers);
              retryHeaders.delete('content-encoding');
              retryHeaders.delete('content-length');
              return new Response(retryRes.body, {
                status: retryRes.status,
                statusText: retryRes.statusText,
                headers: retryHeaders,
              });
            }
          }
        } catch {}

        return NextResponse.json(
          {
            success: false,
            error: 'Túnel local desconectado',
            message:
              'El túnel HTTPS del PC local está desconectado o expiró ("This tunnel isn\'t connected"). Ejecuta o reinicia "Iniciar_Tunel_Local.bat" en tu PC.',
            code: 'TUNNEL_CONNECTION_FAILED',
          },
          { status: 502 }
        );
      }

      return new Response(htmlBody, {
        status: response.status,
        statusText: response.statusText,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    const responseHeaders = new Headers(response.headers);
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        error: 'Error comunicando con el PC local',
        message: `No se pudo conectar con el túnel local: ${err.message}. Asegúrate de que el script del túnel y la app estén corriendo en tu PC.`,
        code: 'TUNNEL_CONNECTION_FAILED',
      },
      { status: 502 }
    );
  }
}
