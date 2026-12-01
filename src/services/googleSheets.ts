import { google } from 'googleapis';
import { Evento, Localidad } from '../types';
import { parseSpanishDateToISO, getEventTimestamp } from '../utils/dateFormatter';
import { QrboletosApiClient, flattenCatalogItems } from '../lib/qrboletosApi';

// Rango para la consulta y escritura en Sheets
const SHEET_NAME = 'Eventos';
const RANGE = `${SHEET_NAME}!A:O`;
const FIRESTORE_URL = 'https://firestore.googleapis.com/v1/projects/api-qrboletos/databases/(default)/documents/api_cache/eventos_actuales';

export const SHEET_HEADERS = [
  'ID',
  'Nombre del evento',
  'Fecha',
  'Promoter ID',
  'Event ID',
  'Show ID',
  'URL base',
  'Fecha de creación',
  'Favorito',
  'Localidades',
  'Imagen',
  'Enlace',
  'Estado Venta',
  'Espectáculo',
  'Sitio',
];

/**
 * Limpia y normaliza la clave privada de Google Service Account,
 * removiendo comillas envolventes y transformando \n literales en saltos de línea reales.
 */
export function getCleanPrivateKey(rawKey?: string): string | undefined {
  if (!rawKey) return undefined;
  let key = rawKey.trim();
  // Quitar comillas dobles o simples iniciales y finales
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  // Normalizar saltos de línea tanto escapados (\n) como reales (\r\n)
  key = key.replace(/\r\n/g, '\n').replace(/\\n/g, '\n');
  return key.trim();
}

/**
 * Retorna true si las credenciales de Google Sheets están configuradas.
 */
export function isSheetsConfigured(): boolean {
  return !!(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() &&
    getCleanPrivateKey(process.env.GOOGLE_PRIVATE_KEY) &&
    process.env.GOOGLE_SHEET_ID?.trim()
  );
}

/**
 * Obtiene la instancia autenticada de Google Sheets.
 */
function getSheetsInstance() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = getCleanPrivateKey(process.env.GOOGLE_PRIVATE_KEY);

  if (!email || !privateKey) {
    throw new Error('Google Sheets API credentials are not properly set up in environment variables.');
  }

  const auth = new google.auth.JWT({
    email,
    key: privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  return google.sheets({ version: 'v4', auth });
}

/**
 * Inicializa o actualiza la hoja de cálculo con los encabezados estándar.
 */
async function initializeSheet(sheets: any, spreadsheetId: string) {
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SHEET_NAME}!A1:L1`,
    });

    if (!response.data.values || response.data.values.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${SHEET_NAME}!A1:L1`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [SHEET_HEADERS],
        },
      });
      console.log('Hoja inicializada con encabezados.');
    }
  } catch (error: any) {
    console.error('Error al inicializar la hoja:', error.message);
    try {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: {
                  title: SHEET_NAME,
                },
              },
            },
          ],
        },
      });
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${SHEET_NAME}!A1:L1`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [SHEET_HEADERS],
        },
      });
    } catch (sheetCreateError: any) {
      console.error('No se pudo crear la pestaña "Eventos":', sheetCreateError.message);
    }
  }
}

/**
 * Obtiene todos los eventos guardados en la hoja de Google Sheets.
 */
export async function fetchEventosFromSheets(): Promise<Evento[]> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;

  await initializeSheet(sheets, spreadsheetId);

  let response;
  try {
    response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: RANGE,
    });
  } catch (error) {
    response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: 'A:L',
    });
  }

  const rows = response.data.values;
  if (!rows || rows.length <= 1) {
    return [];
  }

  const eventos: Evento[] = [];

  const hasIdHeader = rows[0]?.[0]?.toString().trim().toUpperCase() === 'ID';

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    // Detectar si la fila tiene el formato nuevo (Columna A = ID) o legado (Columna A = Nombre)
    const isNewFormat = hasIdHeader || (row.length >= 10 && /^\d+$/.test((row[0] || '').toString().trim()));

    let idVal = '';
    let nombreVal = '';
    let fechaVal = '';
    let promoterVal = '';
    let eventIdVal = '';
    let showIdVal = '';
    let urlBaseVal = '';
    let fechaCreacionVal = '';
    let favoritoVal = false;
    let localidadesRaw = '';
    let imageVal = '';
    let enlaceVal = '';

    if (isNewFormat) {
      // Formato Nuevo (A: ID, B: Nombre, C: Fecha, D: Promoter, E: Event, F: Show, G: URL Base, H: Creación, I: Favorito, J: Localidades, K: Imagen, L: Enlace)
      idVal = (row[0] || '').toString().trim();
      nombreVal = (row[1] || '').toString().trim();
      fechaVal = (row[2] || '').toString().trim();
      promoterVal = (row[3] || '').toString().trim();
      eventIdVal = (row[4] || '').toString().trim();
      showIdVal = (row[5] || '').toString().trim();
      urlBaseVal = (row[6] || '').toString().trim();
      fechaCreacionVal = (row[7] || '').toString().trim();
      favoritoVal = (row[8] || '').toString().trim().toUpperCase() === 'SI';
      localidadesRaw = row[9] || '';
      imageVal = (row[10] || '').toString().trim();
      enlaceVal = (row[11] || '').toString().trim();
    } else {
      // Formato legado (A: Nombre, B: Fecha, C: Promoter, D: Event, E: Show, F: URL Base, G: Creación, H: Favorito, I: Localidades, J: Imagen)
      idVal = (i + 1).toString();
      nombreVal = (row[0] || '').toString().trim();
      fechaVal = (row[1] || '').toString().trim();
      promoterVal = (row[2] || '').toString().trim();
      eventIdVal = (row[3] || '').toString().trim();
      showIdVal = (row[4] || '').toString().trim();
      urlBaseVal = (row[5] || '').toString().trim();
      fechaCreacionVal = (row[6] || '').toString().trim();
      favoritoVal = (row[7] || '').toString().trim().toUpperCase() === 'SI';
      localidadesRaw = row[8] || '';
      imageVal = (row[9] || '').toString().trim();
    }

    // Ignorar filas vacías o corruptas/fantasma (p. ej. borradas parcialmente o con "Evento sin nombre")
    const isGhostName = !nombreVal || nombreVal.toLowerCase() === 'evento sin nombre';
    const hasCoreIdentity = Boolean(promoterVal || eventIdVal || showIdVal || urlBaseVal || enlaceVal);
    if (isGhostName && !hasCoreIdentity) {
      continue;
    }
    if (!nombreVal) {
      continue;
    }
    if (!idVal) {
      idVal = (i + 1).toString();
    }

    let localidadesParsed: Localidad[] | undefined = undefined;
    if (localidadesRaw) {
      try {
        const parsed = JSON.parse(localidadesRaw);
        if (Array.isArray(parsed)) {
          const seen = new Set<string>();
          localidadesParsed = parsed.filter((loc: any) => {
            const idKey = (loc.id || '').toUpperCase().trim();
            const nameKey = (loc.nombre || '').toUpperCase().trim();
            if (idKey && seen.has(idKey)) return false;
            if (nameKey && seen.has(nameKey)) return false;
            if (idKey) seen.add(idKey);
            if (nameKey) seen.add(nameKey);
            return true;
          });
        }
      } catch (e) {
        console.error('Error parseando localidades JSON:', e);
      }
    }

    let estadoVentaRaw = (row[12] || '').toString().trim();
    let espectaculoVal = row[13] || '';
    let sitioVal = row[14] || '';

    let enVenta = false;
    let archivado = false;
    const estadoUpper = estadoVentaRaw.toUpperCase();
    if (estadoUpper.includes('ARCHIV')) {
      archivado = true;
      enVenta = false;
    } else if (estadoUpper.includes('VENTA')) {
      enVenta = true;
      archivado = false;
    } else if (estadoUpper.includes('CONFIGURACION') || estadoUpper.includes('BORRADOR')) {
      enVenta = false;
      archivado = false;
    } else {
      // Fallback para filas legacy: si tiene enlace público con /event/, está a la venta
      enVenta = Boolean(enlaceVal && enlaceVal.includes('qrboletos.com/event'));
    }

    eventos.push({
      id: idVal,
      rowId: (i + 1).toString(),
      nombre: nombreVal,
      fecha: fechaVal,
      promoterId: promoterVal,
      eventId: eventIdVal,
      showId: showIdVal,
      urlBase: urlBaseVal,
      fechaCreacion: fechaCreacionVal,
      favorito: favoritoVal,
      localidades: localidadesParsed,
      imageUrl: imageVal,
      enlace: enlaceVal,
      enVenta,
      archivado,
      espectaculo: espectaculoVal,
      sitio: sitioVal,
    });
  }

  return eventos;
}

/**
 * Agrega un nuevo evento en Google Sheets.
 */
export async function addEventoToSheets(evento: Omit<Evento, 'rowId'>): Promise<Evento> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;

  await initializeSheet(sheets, spreadsheetId);

  const rowValues = [
    evento.id || '',
    evento.nombre,
    evento.fecha,
    evento.promoterId,
    evento.eventId,
    evento.showId,
    evento.urlBase,
    evento.fechaCreacion,
    evento.favorito ? 'SI' : 'NO',
    evento.localidades ? JSON.stringify(evento.localidades) : '[]',
    evento.imageUrl || '',
    evento.enlace || '',
    evento.archivado ? 'ARCHIVADO' : (evento.enVenta ? 'A LA VENTA' : 'EN CONFIGURACION'),
    evento.espectaculo || '',
    evento.sitio || '',
  ];

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: RANGE,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: {
      values: [rowValues],
    },
  });

  const eventos = await fetchEventosFromSheets();
  const creado = eventos.find((e) => e.id === evento.id || e.nombre === evento.nombre);
  return creado || { ...evento, rowId: (eventos.length + 1).toString() };
}

/**
 * Resuelve la fila física en Google Sheets dado un id de evento y opcionalmente su rowId físico.
 * Retorna null si la fila no existe (evitando escribir en filas vacías o incorrectas).
 */
async function resolveRowIndex(
  targetId: string,
  sheets: any,
  spreadsheetId: string,
  rowIdHint?: string
): Promise<string | null> {
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${SHEET_NAME}!A:G`,
    });
    const rows = res.data.values || [];
    const cleanTarget = (targetId || '').trim().toLowerCase();

    // 1. Si nos pasaron rowIdHint explícito, validar que la fila exista y corresponda al evento
    if (rowIdHint && /^\d+$/.test(rowIdHint.trim())) {
      const hintNum = parseInt(rowIdHint.trim(), 10);
      if (hintNum >= 2 && hintNum <= rows.length) {
        const hintRow = rows[hintNum - 1];
        const hintColA = hintRow?.[0]?.toString().trim().toLowerCase() || '';
        const hintColB = hintRow?.[1]?.toString().trim() || '';
        if (hintColB && (!cleanTarget || hintColA === cleanTarget || cleanTarget === String(hintNum))) {
          return String(hintNum);
        }
      }
    }

    if (!cleanTarget) return null;

    // 2. Búsqueda EXACTA por columna A (ID oficial) en todas las filas primero
    for (let i = 1; i < rows.length; i++) {
      const colA = rows[i]?.[0]?.toString().trim().toLowerCase();
      if (colA && colA === cleanTarget) {
        return (i + 1).toString();
      }
    }

    // 3. Búsqueda EXACTA por Show ID, Event ID, URL base o Nombre
    for (let i = 1; i < rows.length; i++) {
      const colB = rows[i]?.[1]?.toString().trim().toLowerCase();
      const colE = rows[i]?.[4]?.toString().trim().toLowerCase();
      const colF = rows[i]?.[5]?.toString().trim().toLowerCase();
      const colG = rows[i]?.[6]?.toString().trim().toLowerCase();
      if (
        (colF && colF === cleanTarget) ||
        (colE && colE === cleanTarget) ||
        (colG && colG === cleanTarget) ||
        (colB && colB === cleanTarget)
      ) {
        return (i + 1).toString();
      }
    }

    // 4. Búsqueda parcial (ej. targetId compuesto "eventId-showId")
    for (let i = 1; i < rows.length; i++) {
      const colB = rows[i]?.[1]?.toString().trim().toLowerCase();
      const colE = rows[i]?.[4]?.toString().trim().toLowerCase();
      const colF = rows[i]?.[5]?.toString().trim().toLowerCase();
      const colG = rows[i]?.[6]?.toString().trim().toLowerCase();
      if (
        (colF && colF.length >= 4 && cleanTarget.includes(colF)) ||
        (colE && colE.length >= 4 && cleanTarget.includes(colE)) ||
        (colG && colG.length >= 10 && cleanTarget.includes(colG)) ||
        (colB && colB.length >= 4 && cleanTarget.includes(colB))
      ) {
        return (i + 1).toString();
      }
    }

    // 5. Último recurso: si targetId es un número de fila válido que realmente tiene datos
    if (/^\d+$/.test(cleanTarget)) {
      const idxNum = parseInt(cleanTarget, 10);
      if (idxNum >= 2 && idxNum <= rows.length && rows[idxNum - 1]?.length) {
        return String(idxNum);
      }
    }
  } catch (e) {
    console.error('Error resolviendo row index:', e);
  }
  return null;
}

/**
 * Actualiza el estado de Favorito en Google Sheets para un evento.
 */
export async function updateEventoFavoritoInSheets(
  idOrRowId: string,
  favorito: boolean,
  rowIdHint?: string
): Promise<boolean> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const rowId = await resolveRowIndex(idOrRowId, sheets, spreadsheetId, rowIdHint);

  if (!rowId) {
    console.error(`No se encontró una fila válida para actualizar favorito de '${idOrRowId}'`);
    return false;
  }

  // Columna I es Favorito
  const cellRange = `${SHEET_NAME}!I${rowId}`;

  try {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: cellRange,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[favorito ? 'SI' : 'NO']],
      },
    });
    return true;
  } catch (error: any) {
    console.error('Error actualizando favorito en Sheets:', error.message);
    return false;
  }
}

/**
 * Actualiza el estado de archivado en Google Sheets para un evento (Columna M).
 */
export async function updateEventoArchivadoInSheets(
  idOrRowId: string,
  archivado: boolean,
  enVenta?: boolean,
  rowIdHint?: string
): Promise<boolean> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const rowId = await resolveRowIndex(idOrRowId, sheets, spreadsheetId, rowIdHint);

  if (!rowId) {
    console.error(`No se encontró una fila válida para actualizar archivado de '${idOrRowId}'`);
    return false;
  }

  // Columna M es Estado Venta
  const cellRange = `${SHEET_NAME}!M${rowId}`;
  const targetState = archivado ? 'ARCHIVADO' : (enVenta ? 'A LA VENTA' : 'EN CONFIGURACION');

  try {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: cellRange,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[targetState]],
      },
    });
    return true;
  } catch (error: any) {
    console.error('Error actualizando archivado en Sheets:', error.message);
    return false;
  }
}

/**
 * Elimina un evento de la hoja limpiando TODAS sus columnas (A hasta Z) para no dejar filas fantasma.
 */
export async function deleteEventoInSheets(idOrRowId: string, rowIdHint?: string): Promise<boolean> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const rowId = await resolveRowIndex(idOrRowId, sheets, spreadsheetId, rowIdHint);

  if (!rowId) {
    console.error(`No se encontró una fila válida para eliminar '${idOrRowId}'`);
    return false;
  }

  const rowRange = `${SHEET_NAME}!A${rowId}:Z${rowId}`;

  try {
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: rowRange,
    });
    return true;
  } catch (error: any) {
    console.error('Error eliminando evento en Sheets:', error.message);
    return false;
  }
}

/**
 * Guarda o actualiza las localidades de un evento en Google Sheets.
 */
export async function updateEventoLocalidadesInSheets(
  idOrRowId: string,
  localidades: Localidad[],
  rowIdHint?: string
): Promise<boolean> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const rowId = await resolveRowIndex(idOrRowId, sheets, spreadsheetId, rowIdHint);

  if (!rowId || !/^\d+$/.test(rowId)) {
    // Si no se encontró la fila física directamente, intentar buscar por eventos completos
    const allEvents = await fetchEventosFromSheets();
    const match = allEvents.find(
      (e) => (e.id && e.id === idOrRowId) ||
             (e.showId && idOrRowId.includes(e.showId)) ||
             (e.nombre && idOrRowId.toLowerCase().includes(e.nombre.toLowerCase()))
    );
    if (match && match.rowId && /^\d+$/.test(match.rowId)) {
      return updateEventoLocalidadesInSheets(match.rowId, localidades, match.rowId);
    }
    console.error(`No se pudo resolver una fila válida para el evento '${idOrRowId}'`);
    return false;
  }

  // Columna J es Localidades
  const cellRange = `${SHEET_NAME}!J${rowId}`;

  // Deduplicar estrictamente por ID y por Nombre
  const seen = new Set<string>();
  const cleanLocalidades = localidades.filter((loc) => {
    const idKey = (loc.id || '').toUpperCase().trim();
    const nameKey = (loc.nombre || '').toUpperCase().trim();
    if (idKey && seen.has(idKey)) return false;
    if (nameKey && seen.has(nameKey)) return false;
    if (idKey) seen.add(idKey);
    if (nameKey) seen.add(nameKey);
    return true;
  });

  try {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: cellRange,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[JSON.stringify(cleanLocalidades)]],
      },
    });
    return true;
  } catch (error: any) {
    console.error('Error actualizando localidades en Sheets:', error.message);
    return false;
  }
}

/**
 * Actualiza las credenciales de URL base y IDs (columnas D a G) y localidades (columna J) de un evento.
 */
export async function updateEventoMetadataInSheets(
  idOrRowId: string,
  updates: {
    promoterId?: string;
    eventId?: string;
    showId?: string;
    urlBase?: string;
    localidades?: Localidad[];
  }
): Promise<boolean> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const rowId = await resolveRowIndex(idOrRowId, sheets, spreadsheetId);

  if (!rowId || !/^\d+$/.test(rowId)) {
    console.error(`No se pudo resolver una fila válida para el evento '${idOrRowId}'`);
    return false;
  }

  // Columnas D (Promoter ID), E (Event ID), F (Show ID), G (URL base)
  if (updates.promoterId || updates.eventId || updates.showId || updates.urlBase) {
    const dToGRange = `${SHEET_NAME}!D${rowId}:G${rowId}`;
    try {
      const currentRes = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: dToGRange,
      });
      const currentVals = currentRes.data.values?.[0] || [];

      let pId = updates.promoterId;
      let eId = updates.eventId;
      let sId = updates.showId;
      const uBase = updates.urlBase || currentVals[3] || '';

      if (uBase && (!pId || !eId || !sId)) {
        const match = uBase.match(/\/promoters\/([^/]+)\/events\/([^/]+)\/shows\/([^/?#]+)/);
        if (match) {
          if (!pId) pId = match[1];
          if (!eId) eId = match[2];
          if (!sId) sId = match[3];
        }
      }

      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: dToGRange,
        valueInputOption: 'RAW',
        requestBody: {
          values: [[
            pId ?? currentVals[0] ?? '',
            eId ?? currentVals[1] ?? '',
            sId ?? currentVals[2] ?? '',
            uBase,
          ]],
        },
      });
    } catch (e: any) {
      console.error('Error actualizando columnas D-G en Sheets:', e.message);
    }
  }

  // Columna J (Localidades)
  if (updates.localidades && updates.localidades.length > 0) {
    await updateEventoLocalidadesInSheets(rowId, updates.localidades);
  }

  return true;
}

export interface CatalogLiveEvent {
  id: string; // id_evento
  showId: string; // id_evento_espectaculo
  titulo: string;
  fecha: string; // YYYY-MM-DD
  enlace: string;
  imagen: string;
  espectaculo: string;
  sitio: string;
}

export type RawFirestoreEvent = CatalogLiveEvent;

/**
 * Extrae los afiches oficiales de CloudFront y los enlaces públicos
 * directamente de la cuadrícula de eventos en la página pública de QRBoletos (www.qrboletos.com).
 */
export async function fetchCatalogFlyersMap(): Promise<Record<string, { img: string; link: string }>> {
  const map: Record<string, { img: string; link: string }> = {};
  try {
    const res = await fetch('https://www.qrboletos.com/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return map;
    const html = await res.text();

    // Dividir por bloques de tarjeta de evento de la cuadrícula principal (.card.card-event)
    const cardBlocks = html.split(/class=["']card card-event/gi);
    for (let i = 1; i < cardBlocks.length; i++) {
      const block = cardBlocks[i];
      const linkMatch = block.match(/href=["']?([^"'\s>]*\/event\/[a-z0-9-]+-(\d+)\.aspx)["']?/i);

      if (linkMatch && linkMatch[2]) {
        const id = linkMatch[2];
        const link = linkMatch[1];
        // Garantizar afiche oficial uniforme home.jpg (720x639)
        const img = `https://d1bw1k6fnbki29.cloudfront.net/eventos/${id}/home.jpg`;
        map[id] = {
          link: link.startsWith('http') ? link : `https://www.qrboletos.com${link}`,
          img,
        };
      }
    }
  } catch (err) {
    console.warn('Advertencia: no se pudieron extraer afiches desde www.qrboletos.com:', err);
  }
  return map;
}

/**
 * Obtiene los eventos en vivo desde la API oficial de Catálogo de QRBoletos
 * asignando sus afiches oficiales de CloudFront con tamaño uniforme (720x639).
 */
export async function fetchCatalogEvents(): Promise<CatalogLiveEvent[]> {
  const client = new QrboletosApiClient({ scope: 'catalog' });
  if (!client.hasCredentials('catalog')) {
    throw new Error('Credenciales de Catálogo no configuradas en variables de entorno (QRBOLETOS_CATALOG_CLIENT_ID / QRBOLETOS_CATALOG_CLIENT_SECRET).');
  }

  // 1. Catálogo oficial
  const catalog = await client.getCatalog();
  const rawItems = catalog.data?.items || [];
  const flatShows = flattenCatalogItems(rawItems);

  // 2. Mapa de enlaces desde qrboletos.com
  const flyersMap = await fetchCatalogFlyersMap();

  const results: CatalogLiveEvent[] = [];
  const seenIds = new Set<string>();

  for (const s of flatShows) {
    const eventIdStr = String(s.id_evento || s.id_evento_espectaculo);
    if (seenIds.has(eventIdStr)) continue;
    seenIds.add(eventIdStr);

    const flyer = flyersMap[eventIdStr];

    let isoDate = '';
    if (s.fecha_inicio) {
      isoDate = s.fecha_inicio.split(' ')[0] || '';
    }

    // Afiche uniforme y canónico para todas las tarjetas (720x639)
    const uniformPoster = `https://d1bw1k6fnbki29.cloudfront.net/eventos/${eventIdStr}/home.jpg`;

    results.push({
      id: eventIdStr,
      showId: String(s.id_evento_espectaculo),
      titulo: s.evento.trim(),
      fecha: isoDate,
      enlace: flyer?.link || `https://www.qrboletos.com/event/${eventIdStr}.aspx`,
      imagen: uniformPoster,
      espectaculo: s.espectaculo || '',
      sitio: s.venue?.nombre || '',
    });
  }

  return results;
}

export const fetchFirestoreEventsRaw = fetchCatalogEvents;

export interface SyncCheckResult {
  hasUpdates: boolean;
  newCount: number;
  updatedCount: number;
  archivedCount: number;
  totalRemote: number;
  newEvents: CatalogLiveEvent[];
  updatedEvents: Array<{ id: string; titulo: string; changes: string[] }>;
  archivedEvents: Array<{ id: string; titulo: string }>;
}

/**
 * Compara los eventos de la API oficial de Catálogo con los existentes en Google Sheets
 * e identifica si hay eventos nuevos o fechas/títulos modificados, así como eventos a archivar.
 */
export async function checkCatalogUpdates(): Promise<SyncCheckResult> {
  const remoteEvents = await fetchCatalogEvents();
  const currentEvents = await fetchEventosFromSheets();

  const newEvents: CatalogLiveEvent[] = [];
  const updatedEvents: Array<{ id: string; titulo: string; changes: string[] }> = [];
  const archivedEvents: Array<{ id: string; titulo: string }> = [];

  const remoteIdSet = new Set(remoteEvents.map((r) => String(r.id).trim()).filter(Boolean));
  const remoteTitleSet = new Set(
    remoteEvents.map((r) => r.titulo.replace(/[\n\r]+/g, ' ').trim().toUpperCase())
  );

  for (const remote of remoteEvents) {
    const cleanRemoteTitle = remote.titulo.replace(/[\n\r]+/g, ' - ').replace(/\s+/g, ' ').trim();
    const remoteIsoDate = remote.fecha;

    // Buscar si ya existe por ID o por coincidencia exacta de nombre
    const existing = currentEvents.find((e) => {
      if (e.id && remote.id && String(e.id).trim() === String(remote.id).trim()) return true;
      if (e.id && remote.id && String(e.id).trim() !== String(remote.id).trim()) return false;
      const cleanExisting = e.nombre.replace(/[\n\r]+/g, ' ').trim().toUpperCase();
      const cleanRemUpper = cleanRemoteTitle.replace(/[\n\r]+/g, ' ').trim().toUpperCase();
      return cleanExisting === cleanRemUpper;
    });

    if (!existing) {
      newEvents.push(remote);
    } else {
      const changes: string[] = [];
      if (remoteIsoDate && existing.fecha !== remoteIsoDate) {
        changes.push(`Fecha: ${existing.fecha} -> ${remoteIsoDate}`);
      }
      if (remote.imagen && existing.imageUrl !== remote.imagen) {
        changes.push('Afiche actualizado');
      }
      if (remote.enlace && existing.enlace !== remote.enlace) {
        changes.push('Enlace actualizado');
      }
      if (!existing.enVenta) {
        changes.push('Promovido a A LA VENTA');
      }
      if (changes.length > 0) {
        updatedEvents.push({ id: remote.id, titulo: cleanRemoteTitle, changes });
      }
    }
  }

  // Detectar eventos que estaban a la venta o activos pero ya no vienen en la API de Catálogo
  for (const existing of currentEvents) {
    if (existing.enVenta && !existing.archivado) {
      const idMatch = existing.id && remoteIdSet.has(String(existing.id).trim());
      const cleanExisting = existing.nombre.replace(/[\n\r]+/g, ' ').trim().toUpperCase();
      const titleMatch = remoteTitleSet.has(cleanExisting);

      if (!idMatch && !titleMatch) {
        archivedEvents.push({
          id: existing.id || existing.rowId || '',
          titulo: existing.nombre,
        });
      }
    }
  }

  return {
    hasUpdates: newEvents.length > 0 || updatedEvents.length > 0 || archivedEvents.length > 0,
    newCount: newEvents.length,
    updatedCount: updatedEvents.length,
    archivedCount: archivedEvents.length,
    totalRemote: remoteEvents.length,
    newEvents,
    updatedEvents,
    archivedEvents,
  };
}

export const checkFirestoreUpdates = checkCatalogUpdates;

/**
 * Sincroniza los eventos de la API oficial de Catálogo hacia Google Sheets.
 * Conserva los datos de configuración (Promoter ID, Event ID, Show ID, Localidades y enlaces de acción)
 * de los eventos existentes que coincidan, y archiva automáticamente los eventos que ya no vienen en la API.
 */
export async function syncEventsFromCatalog(): Promise<{
  success: boolean;
  totalSynced: number;
  addedCount: number;
  updatedCount: number;
  archivedCount: number;
  events: Evento[];
}> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;

  // 1. Obtener eventos en vivo de la API de Catálogo + afiches
  const remoteEvents = await fetchCatalogEvents();

  // 2. Obtener eventos actuales de Google Sheets para preservar configuraciones
  let currentEvents: Evento[] = [];
  try {
    currentEvents = await fetchEventosFromSheets();
  } catch (e) {
    console.warn('No se pudieron leer eventos actuales, se creará hoja limpia:', e);
  }

  let addedCount = 0;
  let updatedCount = 0;
  let archivedCount = 0;
  const todayIso = new Date().toISOString().split('T')[0];

  const finalRows: any[][] = [];
  const matchedExistingKeys = new Set<string>();
  const seenIds = new Set<string>();

  // 3. Mapear los eventos de la API combinando con datos existentes
  for (const remote of remoteEvents) {
    if (remote.id && seenIds.has(remote.id)) continue;
    if (remote.id) seenIds.add(remote.id);

    const cleanTitle = remote.titulo.replace(/[\n\r]+/g, ' - ').replace(/\s+/g, ' ').trim();
    const isoDate = remote.fecha;

    // Buscar coincidencia en los existentes por ID oficial o por nombre exacto
    const existing = currentEvents.find((e) => {
      if (e.id && remote.id && String(e.id).trim() === String(remote.id).trim()) return true;
      if (e.id && remote.id && String(e.id).trim() !== String(remote.id).trim()) return false;
      const cleanExisting = e.nombre.replace(/[\n\r]+/g, ' ').trim().toUpperCase();
      const cleanUpper = cleanTitle.replace(/[\n\r]+/g, ' ').trim().toUpperCase();
      return cleanExisting === cleanUpper;
    });

    if (existing) {
      updatedCount++;
      matchedExistingKeys.add(existing.id || existing.rowId || existing.nombre);
    } else {
      addedCount++;
    }

    // Si el evento ya aparece en la API oficial de Catálogo (publicado), se promueve a 'A LA VENTA'
    // (solo se respeta 'ARCHIVADO' si fue archivado manualmente).
    let remoteEstado = 'A LA VENTA';
    if (existing && existing.archivado) {
      remoteEstado = 'ARCHIVADO';
    }

    const row = [
      remote.id, // Columna A: ID oficial QRBoletos
      cleanTitle, // Columna B: Nombre del evento
      isoDate || existing?.fecha || '', // Columna C: Fecha normalizada YYYY-MM-DD
      existing?.promoterId || '', // Columna D: Promoter ID preservado
      existing?.eventId || '', // Columna E: Event ID preservado
      existing?.showId || remote.showId || '', // Columna F: Show ID preservado o actualizado
      existing?.urlBase || '', // Columna G: URL base preservada
      existing?.fechaCreacion || todayIso, // Columna H: Fecha de creación
      existing?.favorito ? 'SI' : 'NO', // Columna I: Favorito
      existing?.localidades ? JSON.stringify(existing.localidades) : '[]', // Columna J: Localidades JSON con enlaces preservados
      remote.imagen || existing?.imageUrl || '', // Columna K: Afiche CloudFront o preservado
      remote.enlace || existing?.enlace || '', // Columna L: Enlace público
      remoteEstado, // Columna M: A LA VENTA (o ARCHIVADO si ya pasó su fecha)
      remote.espectaculo || existing?.espectaculo || '', // Columna N: Espectáculo
      remote.sitio || existing?.sitio || '', // Columna O: Sitio
    ];

    finalRows.push(row);
  }

  // 3.1. PRESERVAR EVENTOS NO LISTADOS A VENTA:
  // Se preserva exactamente el estado actual configurado en Sheets (ARCHIVADO, A LA VENTA o EN CONFIGURACION)
  for (const existing of currentEvents) {
    if (!existing.nombre || existing.nombre.trim().toLowerCase() === 'evento sin nombre') continue;
    const key = existing.id || existing.rowId || existing.nombre;
    if (existing.id && seenIds.has(existing.id)) continue;
    if (!matchedExistingKeys.has(key)) {
      if (existing.id) seenIds.add(existing.id);

      let estadoVenta = 'EN CONFIGURACION';
      if (existing.archivado) {
        estadoVenta = 'ARCHIVADO';
      } else if (existing.enVenta) {
        estadoVenta = 'A LA VENTA';
      } else {
        estadoVenta = 'EN CONFIGURACION';
      }

      const nonRemoteRow = [
        existing.id || '',
        existing.nombre,
        existing.fecha || '',
        existing.promoterId || '',
        existing.eventId || '',
        existing.showId || '',
        existing.urlBase || '',
        existing.fechaCreacion || todayIso,
        existing.favorito ? 'SI' : 'NO',
        existing.localidades ? JSON.stringify(existing.localidades) : '[]',
        (existing.imageUrl && !existing.imageUrl.includes('/banners/')) ? existing.imageUrl : (existing.id ? `https://d1bw1k6fnbki29.cloudfront.net/eventos/${existing.id}/home.jpg` : ''),
        existing.enlace || '',
        estadoVenta,
        existing.espectaculo || '',
        existing.sitio || '',
      ];
      finalRows.push(nonRemoteRow);
    }
  }

  // 4. Limpiar toda la pestaña Eventos y escribir encabezados + filas
  try {
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: `${SHEET_NAME}!A1:Z250`,
    });
  } catch (clearErr) {
    console.warn('Error limpiando rango:', clearErr);
  }

  // Escribir encabezados + nuevas filas
  const allValues = [SHEET_HEADERS, ...finalRows];
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${SHEET_NAME}!A1:O${allValues.length}`,
    valueInputOption: 'RAW',
    requestBody: {
      values: allValues,
    },
  });

  // 5. Consultar los eventos frescos ya estructurados
  const freshEvents = await fetchEventosFromSheets();

  return {
    success: true,
    totalSynced: freshEvents.length,
    addedCount,
    updatedCount,
    archivedCount,
    events: freshEvents,
  };
}

export const syncEventsFromFirestore = syncEventsFromCatalog;

// ============================================================================
// GESTIÓN DINÁMICA DEL TÚNEL LOCAL EN GOOGLE SHEETS (OPCIÓN A)
// ============================================================================

export interface TunnelConfig {
  url: string;
  updatedAt: string;
}

let cachedTunnelConfig: { data: TunnelConfig; expiry: number } | null = null;

/**
 * Consulta la URL activa del túnel guardada en la hoja "Config".
 */
export async function getTunnelConfigFromSheets(forceRefresh = false): Promise<TunnelConfig> {
  const now = Date.now();
  if (!forceRefresh && cachedTunnelConfig && cachedTunnelConfig.expiry > now) {
    return cachedTunnelConfig.data;
  }

  if (!isSheetsConfigured()) {
    return { url: process.env.LOCAL_BACKEND_URL || '', updatedAt: '' };
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;

  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: 'Config!A2:C2',
    });

    const row = res.data.values?.[0] || [];
    const url = (row[1] || '').trim();
    const updatedAt = row[2] || '';

    const config = { url, updatedAt };
    cachedTunnelConfig = { data: config, expiry: now + 15000 }; // 15 segundos de caché
    return config;
  } catch (err: any) {
    // Si la hoja Config aún no existe, intentamos crearla
    try {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: { title: 'Config' },
              },
            },
          ],
        },
      });

      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: 'Config!A1:C1',
        valueInputOption: 'RAW',
        requestBody: {
          values: [['Clave', 'Valor', 'ActualizadoEl']],
        },
      });
    } catch {
      // Ignorar si ya existía
    }

    return { url: process.env.LOCAL_BACKEND_URL || '', updatedAt: '' };
  }
}

/**
 * Guarda la nueva URL del túnel y la fecha actual en la hoja "Config".
 */
export async function saveTunnelConfigToSheets(tunnelUrl: string): Promise<TunnelConfig> {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets no está configurado en las variables de entorno.');
  }

  const sheets = getSheetsInstance();
  const spreadsheetId = process.env.GOOGLE_SHEET_ID!;
  const updatedAt = new Date().toISOString();

  // Asegurar que la pestaña Config existe
  try {
    await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: 'Config!A1:C1',
    });
  } catch {
    try {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: { title: 'Config' },
              },
            },
          ],
        },
      });
    } catch {
      // Puede que ya existiera
    }
  }

  // Escribir fila 1 (encabezados) y fila 2 (TUNNEL_URL)
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: 'Config!A1:C2',
    valueInputOption: 'RAW',
    requestBody: {
      values: [
        ['Clave', 'Valor', 'ActualizadoEl'],
        ['TUNNEL_URL', tunnelUrl.trim(), updatedAt],
      ],
    },
  });

  const config = { url: tunnelUrl.trim(), updatedAt };
  cachedTunnelConfig = { data: config, expiry: Date.now() + 15000 };
  return config;
}

