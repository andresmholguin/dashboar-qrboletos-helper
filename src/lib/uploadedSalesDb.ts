import * as XLSX from 'xlsx';

export interface UploadedOrderRow {
  rowUid: string;
  pedido: string;
  fechaCompraRaw: string;
  fechaCompraIso: string; // YYYY-MM-DD
  categoria: string;
  responsable: string;
  evento: string;
  lugar: string;
  espectaculo: string;
  localidad: string;
  referencia: string;
  cupon: string;
  metodoPago: string;
  numeroVoucher: string;
  canal: string;
  vendedor: string;
  comprador: string;
  documentoComprador: string;
  correoComprador: string;
  telefonoComprador: string;
  fechaTransaccionRaw: string;
  moneda: string;
  cantidad: number;
  valorRaw: number;
  servicioRaw: number;
  totalRaw: number;
  // Montos ya normalizados a total de la línea (auto-detectando si Valor/Servicio eran unitarios o totales)
  lineEntradas: number;
  lineServicio: number;
  lineTotal: number;
  unitEntradas: number;
  unitServicio: number;
  isCortesia: boolean;
  estadoPedido: string;
  observaciones: string;
  dedupKey: string; // Pedido normalizado o huella de fila si Pedido viene vacío
  sourceFileName: string;
  uploadedAt: string;
}

export interface UploadHistoryEntry {
  id: string;
  fileName: string;
  uploadedAt: string;
  mode: 'merge' | 'replace';
  rowsInFile: number;
  newOrders: number;
  updatedOrders: number;
  keptPreviousOrders: number;
  totalRowsAfter: number;
  eventsCountAfter: number;
}

export interface UploadedSalesDataset {
  rows: UploadedOrderRow[];
  history: UploadHistoryEntry[];
  updatedAt: string;
}

export interface UploadedEventSalesData {
  key: string; // Clave estable del grupo (Evento + Espectáculo o solo Evento)
  meta: {
    evento: string;
    espectaculo: string;
    pulep: string;
    sitio: string;
    fechaInicio?: string;
    fechaFin?: string;
    responsable?: string;
    categoria?: string;
  };
  resumenLocalidades: Array<{
    localidad: string;
    vendidas: string;
    recaudoEntradas: string;
    recaudoServicio: string;
    cortesias: number;
    boletosPagados: number;
    totalBoletos: number;
  }>;
  detalleCanales: Array<{
    localidad: string;
    etapa: string;
    referencia: string;
    canal: string;
    cupon: string;
    cantidad: string;
    valorEntrada: string;
    totalEntradas: string;
    valorServicio: string;
    totalServicio: string;
    isCortesia: boolean;
  }>;
  recaudoMetodos: Array<{
    metodo: string;
    totalStr: string;
    totalNum: number;
    boletos: number;
    pedidos: number;
  }>;
  entregaEmpresario?: {
    tiene: boolean;
    metodo: string;
    total: number;
    totalStr: string;
    totalFormatted: string;
  };
  pedidosUnicos: number;
  eventTimestamp: number; // Timestamp del espectáculo para orden cronológico exacto (Infinity si no tiene fecha)
  url: string; // Usado como identificador único compatible con /api/reports/download-pdf
}

export interface ExtraSalesAnalytics {
  dailySeries: Array<{
    date: string;
    boletos: number;
    pagados: number;
    cortesias: number;
    recaudo: number;
    pedidos: number;
  }>;
  sellersRanking: Array<{
    vendedor: string;
    boletos: number;
    pagados: number;
    cortesias: number;
    recaudo: number;
    pedidos: number;
  }>;
  paymentMethodsRanking: Array<{
    metodo: string;
    boletos: number;
    recaudo: number;
    pedidos: number;
  }>;
  couponsRanking: Array<{
    cupon: string;
    boletos: number;
    recaudo: number;
    pedidos: number;
  }>;
  channelsRanking: Array<{
    canal: string;
    boletos: number;
    recaudo: number;
    pedidos: number;
  }>;
}

const DB_NAME = 'qrboletos_uploaded_reports_db';
const DB_VERSION = 1;
const STORE_NAME = 'datasets';
const DATASET_KEY = 'current_uploaded_sales_dataset';

function openUploadedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB no disponible en este navegador.'));
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = (ev.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadUploadedDataset(): Promise<UploadedSalesDataset> {
  try {
    const db = await openUploadedDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(DATASET_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result?.value;
        if (val && Array.isArray(val.rows)) {
          resolve(val as UploadedSalesDataset);
        } else {
          resolve({ rows: [], history: [], updatedAt: '' });
        }
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch (err) {
    console.warn('No se pudo leer IndexedDB de informes subidos:', err);
    return { rows: [], history: [], updatedAt: '' };
  }
}

export async function saveUploadedDataset(dataset: UploadedSalesDataset): Promise<void> {
  const db = await openUploadedDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({ key: DATASET_KEY, value: dataset });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearUploadedDataset(): Promise<void> {
  await saveUploadedDataset({ rows: [], history: [], updatedAt: '' });
}

// ============================================================================
// NORMALIZACIÓN Y PARSEO ROBUSTO DE EXCEL / CSV
// ============================================================================

export function normalizeHeader(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function formatCOP(num: number): string {
  const rounded = Math.round(num || 0);
  const absFormatted = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return rounded < 0 ? `COP -${absFormatted}` : `COP ${absFormatted}`;
}

export function parseMoneyNumber(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  let s = String(val)
    .replace(/COP|USD|\$|\s/gi, '')
    .trim();
  if (!s) return 0;

  // Caso con puntos y comas mezclados: detectar separador decimal por última posición
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  if (hasDot && hasComma) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      // Formato latino: 1.234.567,50
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato US: 1,234,567.50
      s = s.replace(/,/g, '');
    }
  } else if (hasDot && !hasComma) {
    // Si tiene múltiples puntos o 3 dígitos exactos después del punto -> separador de miles (ej: 200.000)
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      s = s.replace(/\./g, '');
    }
  } else if (hasComma && !hasDot) {
    const parts = s.split(',');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      s = s.replace(/,/g, '');
    } else {
      s = s.replace(',', '.');
    }
  }

  const parsed = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parsea cantidades de boletos conservando decimales exactos para pedidos con pagos divididos
 * (ej. "1,50" -> 1.5, "0,333" -> 0.333, "1.50" -> 1.5). Nunca redondea por fila.
 */
export function parseQuantityNumber(val: any): number {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  let s = String(val).replace(/\s/g, '').trim();
  if (!s) return 0;

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  if (hasDot && hasComma) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma && !hasDot) {
    // En Cantidad, una coma única (ej. "1,50", "0,333", "2,5") es separador decimal
    const parts = s.split(',');
    if (parts.length === 2) {
      s = s.replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasDot && !hasComma) {
    // En Cantidad, un punto único (ej. "1.50", "0.333", "1.5") es decimal salvo si es >= 1000 con 3 dígitos exactos (ej. "1.000")
    const parts = s.split('.');
    if (parts.length > 2) {
      s = s.replace(/\./g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0] !== '0' && parts[1] === '000') {
      s = s.replace(/\./g, '');
    }
  }

  const parsed = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Normaliza la suma acumulada de cantidades:
 * - Si el resultado está a menos de 0.015 de un entero (ej. 1.5 + 1.5 = 3.0 o 0.333 * 3 = 0.999), devuelve el entero exacto.
 * - Si realmente queda una fracción (ej. 1.5 al filtrar por un único método de pago), conserva hasta 2 decimales limpios.
 */
export function normalizeTicketSum(val: number): number {
  if (!Number.isFinite(val)) return 0;
  const rounded = Math.round(val);
  if (Math.abs(val - rounded) < 0.015) {
    return rounded;
  }
  return Math.round(val * 100) / 100;
}

export function formatTicketQty(val: number): string {
  const n = normalizeTicketSum(val);
  if (Number.isInteger(n)) {
    return n.toLocaleString('es-CO');
  }
  return n.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

export function parseExcelDateToIso(val: any): { raw: string; iso: string } {
  if (val === null || val === undefined || val === '') return { raw: '', iso: '' };

  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return { raw: val.toISOString(), iso: `${y}-${m}-${d}` };
  }

  // Número serial de fecha de Excel (ej. 46000.54)
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const iso = `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      const hh = String(parsed.H || 0).padStart(2, '0');
      const mm = String(parsed.M || 0).padStart(2, '0');
      return { raw: `${iso} ${hh}:${mm}`, iso };
    }
  }

  const s = String(val).trim();
  if (!s) return { raw: '', iso: '' };

  // YYYY-MM-DD o YYYY/MM/DD
  const ymd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    return {
      raw: s,
      iso: `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`,
    };
  }

  // DD/MM/YYYY o DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    const p1 = parseInt(dmy[1], 10);
    const p2 = parseInt(dmy[2], 10);
    // Si p1 > 12 es seguro DD/MM; si p2 > 12 es MM/DD; si ambos <= 12 preferir formato LATAM DD/MM
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    return {
      raw: s,
      iso: `${dmy[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  }

  const fallbackDate = new Date(s);
  if (!isNaN(fallbackDate.getTime())) {
    const y = fallbackDate.getFullYear();
    const m = String(fallbackDate.getMonth() + 1).padStart(2, '0');
    const d = String(fallbackDate.getDate()).padStart(2, '0');
    return { raw: s, iso: `${y}-${m}-${d}` };
  }

  return { raw: s, iso: '' };
}

/**
 * Determina si un estado de pedido se considera válido/aprobado por defecto.
 */
export function isApprovedOrderStatus(estadoRaw: string): boolean {
  const s = normalizeHeader(estadoRaw);
  if (!s) return true; // Si la columna viene vacía, incluir por defecto

  const excludedKeywords = [
    'cancel',
    'anulad',
    'rechaz',
    'pendien',
    'fallid',
    'error',
    'expirad',
    'vencid',
    'devuelt',
    'reembols',
    'refund',
    'void',
    'declin',
    'incomplet',
    'en proceso',
    'abandoned',
    'abandonad',
  ];
  if (excludedKeywords.some((k) => s.includes(k))) {
    return false;
  }

  const approvedKeywords = [
    'aprobad',
    'pagad',
    'complet',
    'confirm',
    'exitos',
    'entregad',
    'finaliz',
    'emitid',
    'activ',
    'paid',
    'approved',
    'completed',
    'ok',
    'cortes',
  ];
  if (approvedKeywords.some((k) => s.includes(k))) {
    return true;
  }

  // Cualquier otro estado desconocido no se excluye si no coincide con estados negativos
  return true;
}

function getField(rowObj: Record<string, any>, aliases: string[]): any {
  for (const alias of aliases) {
    if (rowObj[alias] !== undefined && rowObj[alias] !== null && rowObj[alias] !== '') {
      return rowObj[alias];
    }
  }
  // Búsqueda parcial por si el encabezado trae espacios o sufijos
  const keys = Object.keys(rowObj);
  for (const alias of aliases) {
    const foundKey = keys.find((k) => k === alias || k.includes(alias));
    if (foundKey && rowObj[foundKey] !== undefined && rowObj[foundKey] !== null && rowObj[foundKey] !== '') {
      return rowObj[foundKey];
    }
  }
  return '';
}

export async function parseUploadedSalesFile(file: File): Promise<{
  rows: UploadedOrderRow[];
  detectedColumns: string[];
}> {
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('El archivo Excel no contiene hojas legibles.');
  }

  const worksheet = workbook.Sheets[sheetName];
  const rawMatrix: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

  if (!rawMatrix || rawMatrix.length < 2) {
    throw new Error('El archivo no contiene filas de datos.');
  }

  // Detectar dinámicamente la fila de cabeceras (por si las primeras filas tienen títulos del reporte)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(10, rawMatrix.length); i++) {
    const normCells = (rawMatrix[i] || []).map((c) => normalizeHeader(String(c || '')));
    const score =
      (normCells.some((c) => c === 'pedido' || c.includes('pedido')) ? 1 : 0) +
      (normCells.some((c) => c === 'evento' || c.includes('evento')) ? 1 : 0) +
      (normCells.some((c) => c === 'localidad' || c.includes('localidad')) ? 1 : 0) +
      (normCells.some((c) => c === 'cantidad' || c.includes('cantidad')) ? 1 : 0) +
      (normCells.some((c) => c === 'total' || c === 'valor') ? 1 : 0);
    if (score >= 3) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaders = (rawMatrix[headerRowIdx] || []).map((h) => String(h || '').trim());
  const normHeaders = rawHeaders.map((h) => normalizeHeader(h));
  const nowIso = new Date().toISOString();
  const parsedRows: UploadedOrderRow[] = [];

  for (let rIdx = headerRowIdx + 1; rIdx < rawMatrix.length; rIdx++) {
    const rawRow = rawMatrix[rIdx];
    if (!rawRow || rawRow.every((c) => String(c ?? '').trim() === '')) continue;

    const rowObj: Record<string, any> = {};
    for (let c = 0; c < normHeaders.length; c++) {
      const h = normHeaders[c];
      if (!h) continue;
      if (rowObj[h] === undefined || rowObj[h] === '') {
        rowObj[h] = rawRow[c];
      }
    }

    const pedido = String(getField(rowObj, ['pedido', 'numero de pedido', 'id pedido', 'order']) || '').trim();
    const evento = String(getField(rowObj, ['evento', 'nombre del evento']) || '').trim();
    const espectaculo = String(getField(rowObj, ['espectaculo', 'funcion']) || '').trim();
    const localidad = String(getField(rowObj, ['localidad', 'seccion', 'zona']) || '').trim();

    // Omitir filas de totales al final del Excel o completamente sin evento/localidad
    if (!evento && !localidad && !pedido) continue;
    if (normalizeHeader(evento) === 'total' || normalizeHeader(pedido) === 'total') continue;

    const { raw: fechaCompraRaw, iso: fechaCompraIso } = parseExcelDateToIso(
      getField(rowObj, ['fecha y hora de compra', 'fecha de compra', 'fecha compra', 'fecha y hora de la transaccion'])
    );
    const { raw: fechaTransaccionRaw } = parseExcelDateToIso(
      getField(rowObj, ['fecha y hora de la transaccion', 'fecha transaccion'])
    );

    const categoria = String(getField(rowObj, ['categoria']) || '').trim();
    const responsable = String(getField(rowObj, ['responsable']) || '').trim();
    const lugar = String(getField(rowObj, ['lugar', 'sitio', 'venue', 'recinto']) || '').trim();
    const referencia = String(getField(rowObj, ['referencia', 'tarifa', 'precio']) || '').trim();
    const cupon = String(getField(rowObj, ['cupon de descuento', 'cupon']) || '').trim() || 'N/A';
    const metodoPago = String(getField(rowObj, ['metodo de pago', 'forma de pago', 'medio de pago']) || '').trim() || 'No especificado';
    const numeroVoucher = String(getField(rowObj, ['numero del voucher', 'voucher']) || '').trim();
    const canal = String(getField(rowObj, ['canal de la transaccion', 'canal de venta', 'canal']) || '').trim() || 'Web / Otro';
    const vendedor = String(getField(rowObj, ['vendedor', 'taquillero', 'promotor']) || '').trim() || 'Venta Directa / Web';
    const comprador = String(getField(rowObj, ['comprador', 'cliente']) || '').trim();
    const documentoComprador = String(getField(rowObj, ['documento de identidad del comprador', 'documento']) || '').trim();
    const correoComprador = String(getField(rowObj, ['correo electronico del comprador', 'correo', 'email']) || '').trim();
    const telefonoComprador = String(getField(rowObj, ['telefono movil del comprador', 'telefono', 'celular']) || '').trim();
    const moneda = String(getField(rowObj, ['moneda']) || 'COP').trim().toUpperCase();
    const estadoPedido = String(getField(rowObj, ['estado del pedido', 'estado']) || 'Aprobado').trim();
    const observaciones = String(getField(rowObj, ['observaciones del pedido', 'observaciones']) || '').trim();

    const rawQtyCell = getField(rowObj, ['cantidad', 'boletas', 'entradas']);
    const rawQty = parseQuantityNumber(rawQtyCell);
    const cantidad =
      rawQty > 0
        ? rawQty
        : String(rawQtyCell ?? '').trim() === ''
        ? 1
        : 0;

    const valorRaw = parseMoneyNumber(getField(rowObj, ['valor', 'valor entrada', 'valor entradas', 'subtotal']));
    const servicioRaw = parseMoneyNumber(getField(rowObj, ['servicio', 'valor servicio', 'cargo servicio']));
    const totalRaw = parseMoneyNumber(getField(rowObj, ['total', 'valor total']));

    // AUTO-DETECCIÓN POR FILA:
    // Verificar si (Valor + Servicio) ≈ Total (montos de línea) vs (Valor + Servicio) * Cantidad ≈ Total (montos unitarios)
    let lineEntradas = valorRaw;
    let lineServicio = servicioRaw;
    let lineTotal = totalRaw;

    const sumDirect = valorRaw + servicioRaw;
    const sumTimesQty = sumDirect * cantidad;

    if (totalRaw > 0) {
      const diffDirect = Math.abs(sumDirect - totalRaw);
      const diffTimesQty = Math.abs(sumTimesQty - totalRaw);
      if (
        cantidad > 0 &&
        Math.abs(cantidad - 1) > 1e-6 &&
        diffTimesQty < diffDirect &&
        diffTimesQty <= Math.max(10, totalRaw * 0.03)
      ) {
        // Valor y Servicio son unitarios -> multiplicar por Cantidad
        lineEntradas = valorRaw * cantidad;
        lineServicio = servicioRaw * cantidad;
      } else {
        // Valor y Servicio ya representan totales de la línea (o total incluye descuento)
        lineEntradas = valorRaw;
        lineServicio = servicioRaw;
      }
      lineTotal = totalRaw;
    } else {
      // Si Total viene en 0 pero Valor/Servicio tienen monto, sumar
      lineEntradas = valorRaw;
      lineServicio = servicioRaw;
      lineTotal = sumDirect;
    }

    const unitEntradas = cantidad > 0 ? lineEntradas / cantidad : lineEntradas;
    const unitServicio = cantidad > 0 ? lineServicio / cantidad : lineServicio;

    const textSignals = `${referencia} ${canal} ${metodoPago} ${categoria}`.toUpperCase();
    const isCortesia =
      textSignals.includes('CORTES') ||
      textSignals.includes('INVITAD') ||
      (lineEntradas === 0 && lineTotal === 0);

    // Clave de deduplicación:
    // Si trae número de Pedido, se usa Pedido (para reemplazar todas las líneas del mismo pedido si se sube un Excel actualizado).
    // Si Pedido viene vacío, se genera una huella compuesta determinística de la fila.
    const dedupKey = pedido
      ? `PEDIDO::${pedido.toUpperCase()}`
      : `ROW::${[
          fechaCompraRaw,
          evento,
          espectaculo,
          localidad,
          referencia,
          comprador,
          documentoComprador,
          cantidad,
          lineTotal,
        ]
          .map((x) => normalizeHeader(String(x || '')))
          .join('|')}`;

    parsedRows.push({
      rowUid: `${dedupKey}__${rIdx}_${Date.now()}`,
      pedido,
      fechaCompraRaw,
      fechaCompraIso,
      categoria,
      responsable,
      evento: evento || 'Evento sin nombre',
      lugar,
      espectaculo,
      localidad: localidad || 'General',
      referencia: referencia || 'Estándar',
      cupon,
      metodoPago,
      numeroVoucher,
      canal,
      vendedor,
      comprador,
      documentoComprador,
      correoComprador,
      telefonoComprador,
      fechaTransaccionRaw,
      moneda,
      cantidad,
      valorRaw,
      servicioRaw,
      totalRaw,
      lineEntradas,
      lineServicio,
      lineTotal,
      unitEntradas,
      unitServicio,
      isCortesia,
      estadoPedido,
      observaciones,
      dedupKey,
      sourceFileName: file.name,
      uploadedAt: nowIso,
    });
  }

  if (parsedRows.length === 0) {
    throw new Error(
      'No se encontraron filas válidas de ventas. Verifica que el Excel tenga encabezados como Pedido, Evento, Localidad, Cantidad, Valor y Total.'
    );
  }

  return {
    rows: parsedRows,
    detectedColumns: rawHeaders.filter(Boolean),
  };
}

// ============================================================================
// MOTOR DE FUSIÓN INTELIGENTE (SIN DUPLICADOS POR PEDIDO)
// ============================================================================

export function mergeUploadedOrderRows(
  existingRows: UploadedOrderRow[],
  incomingRows: UploadedOrderRow[],
  mode: 'merge' | 'replace',
  fileName: string
): {
  mergedRows: UploadedOrderRow[];
  entry: UploadHistoryEntry;
} {
  const nowIso = new Date().toISOString();

  if (mode === 'replace' || existingRows.length === 0) {
    const incomingUniqueKeys = new Set(incomingRows.map((r) => r.dedupKey));
    const eventsAfter = new Set(
      incomingRows.map((r) => `${r.evento}::${r.espectaculo}`)
    ).size;

    return {
      mergedRows: incomingRows,
      entry: {
        id: `upload_${Date.now()}`,
        fileName,
        uploadedAt: nowIso,
        mode,
        rowsInFile: incomingRows.length,
        newOrders: incomingUniqueKeys.size,
        updatedOrders: 0,
        keptPreviousOrders: 0,
        totalRowsAfter: incomingRows.length,
        eventsCountAfter: eventsAfter,
      },
    };
  }

  const existingKeys = new Set(existingRows.map((r) => r.dedupKey));
  const incomingKeys = new Set(incomingRows.map((r) => r.dedupKey));

  let newOrders = 0;
  let updatedOrders = 0;
  for (const key of incomingKeys) {
    if (existingKeys.has(key)) updatedOrders++;
    else newOrders++;
  }

  // Conservar únicamente los pedidos previos que NO vienen en el nuevo Excel
  // (los que sí vienen se reemplazan íntegramente por las filas actualizadas del nuevo archivo)
  const keptRows = existingRows.filter((r) => !incomingKeys.has(r.dedupKey));
  const keptUniqueKeys = new Set(keptRows.map((r) => r.dedupKey));

  const mergedRows = [...keptRows, ...incomingRows];
  const eventsAfter = new Set(
    mergedRows.map((r) => `${r.evento}::${r.espectaculo}`)
  ).size;

  return {
    mergedRows,
    entry: {
      id: `upload_${Date.now()}`,
      fileName,
      uploadedAt: nowIso,
      mode: 'merge',
      rowsInFile: incomingRows.length,
      newOrders,
      updatedOrders,
      keptPreviousOrders: keptUniqueKeys.size,
      totalRowsAfter: mergedRows.length,
      eventsCountAfter: eventsAfter,
    },
  };
}

// ============================================================================
// AGREGACIÓN CONSOLIDADA COMPATIBLE CON /informes, PDF Y EXCEL
// ============================================================================

export function getLocalitySortRank(rawName: string): [number, number, string] {
  const clean = normalizeHeader(rawName);
  const numMatch = clean.match(/\d+/);
  const num = numMatch ? parseInt(numMatch[0], 10) : 0;

  if (clean.includes('restringid') || clean.includes('visual') || clean.includes('vista')) {
    return [9, num, clean];
  }
  if (clean.includes('platea') || clean === 'plata') {
    return [0, num, clean];
  }
  if (/\bvip\b/.test(clean) || clean.startsWith('vip')) {
    return [1, num, clean];
  }
  if (clean.includes('preferencial') || clean.startsWith('pref')) {
    return [2, num, clean];
  }
  return [3, num, clean];
}

export function compareLocalities(aName: string, bName: string): number {
  const [ga, na, sa] = getLocalitySortRank(aName);
  const [gb, nb, sb] = getLocalitySortRank(bName);
  if (ga !== gb) return ga - gb;
  if (na !== nb) return na - nb;
  return sa.localeCompare(sb, 'es');
}

export function extractPulepFromText(text: string): string {
  const m = String(text || '').match(/PULEP\s*[:#-]?\s*([A-Z0-9]{5,8})/i);
  return m ? m[1].toUpperCase() : '';
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 0, ene: 0, jan: 0, january: 0,
  febrero: 1, feb: 1, february: 1,
  marzo: 2, mar: 2, march: 2,
  abril: 3, abr: 3, apr: 3, april: 3,
  mayo: 4, may: 4,
  junio: 5, jun: 5, june: 5,
  julio: 6, jul: 6, july: 6,
  agosto: 7, ago: 7, aug: 7, august: 7,
  septiembre: 8, setiembre: 8, sep: 8, sept: 8, september: 8,
  octubre: 9, oct: 9, october: 9,
  noviembre: 10, nov: 10, november: 10,
  diciembre: 11, dic: 11, dec: 11, december: 11,
};

/**
 * Extrae el timestamp exacto de la función desde textos como:
 * - "Sábado 7 de Marzo de 2026 a las 8:00 PM"
 * - "27 DICIEMBRE 2026 8:00PM PULEP: WJR672"
 * - "12 MARZO 2027 7:00 AM"
 * - "2026-12-27" / "27/12/2026"
 */
export function parseEventDateTimestamp(espectaculo: string, evento?: string): number {
  const candidates = [espectaculo || '', evento || ''];

  for (const raw of candidates) {
    if (!raw) continue;
    const clean = raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    // Extraer hora opcional (ej. "8:00 pm", "20:00", "7:30 am")
    let hours = 0;
    let minutes = 0;
    const timeMatch = clean.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (timeMatch) {
      hours = parseInt(timeMatch[1], 10);
      minutes = parseInt(timeMatch[2], 10);
      const meridiem = (timeMatch[3] || '').toLowerCase();
      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
    }

    // 1. Formato largo español: "7 de marzo de 2026", "27 diciembre 2026", "5 dic 2026"
    const esMatch = clean.match(
      /(\d{1,2})\s*(?:de\s+)?(enero|ene|febrero|feb|marzo|mar|abril|abr|mayo|may|junio|jun|julio|jul|agosto|ago|septiembre|setiembre|sept|sep|octubre|oct|noviembre|nov|diciembre|dic|january|jan|february|march|april|june|july|august|september|october|november|december)\s*(?:de\s+|del\s+|,\s*)?(\d{4})/i
    );
    if (esMatch) {
      const day = parseInt(esMatch[1], 10);
      const month = SPANISH_MONTHS[esMatch[2].toLowerCase()];
      const year = parseInt(esMatch[3], 10);
      if (month !== undefined && year >= 2000 && day >= 1 && day <= 31) {
        return new Date(year, month, day, hours, minutes).getTime();
      }
    }

    // 2. Formato ISO: YYYY-MM-DD
    const isoMatch = clean.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      return new Date(
        parseInt(isoMatch[1], 10),
        parseInt(isoMatch[2], 10) - 1,
        parseInt(isoMatch[3], 10),
        hours,
        minutes
      ).getTime();
    }

    // 3. Formato DD/MM/YYYY
    const dmyMatch = clean.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmyMatch) {
      return new Date(
        parseInt(dmyMatch[3], 10),
        parseInt(dmyMatch[2], 10) - 1,
        parseInt(dmyMatch[1], 10),
        hours,
        minutes
      ).getTime();
    }
  }

  return Number.POSITIVE_INFINITY;
}

export function aggregateRowsToReports(
  rows: UploadedOrderRow[],
  options: {
    allowedStatuses: Set<string>;
    groupBy: 'evento_espectaculo' | 'evento';
    dateFrom?: string;
    dateTo?: string;
    canalFilter?: string;
    metodoFilter?: string;
  }
): {
  events: UploadedEventSalesData[];
  analytics: ExtraSalesAnalytics;
  filteredRowsCount: number;
} {
  const { allowedStatuses, groupBy, dateFrom, dateTo, canalFilter, metodoFilter } = options;

  const filtered = rows.filter((r) => {
    if (allowedStatuses.size > 0 && !allowedStatuses.has(r.estadoPedido)) return false;
    if (dateFrom && r.fechaCompraIso && r.fechaCompraIso < dateFrom) return false;
    if (dateTo && r.fechaCompraIso && r.fechaCompraIso > dateTo) return false;
    if (canalFilter && canalFilter !== 'ALL' && r.canal !== canalFilter) return false;
    if (metodoFilter && metodoFilter !== 'ALL' && r.metodoPago !== metodoFilter) return false;
    return true;
  });

  // Agrupar filas por Evento + Espectáculo (o solo Evento)
  const eventGroups = new Map<string, UploadedOrderRow[]>();
  for (const r of filtered) {
    const key =
      groupBy === 'evento'
        ? normalizeHeader(r.evento)
        : `${normalizeHeader(r.evento)}||${normalizeHeader(r.espectaculo)}`;
    const list = eventGroups.get(key) || [];
    list.push(r);
    eventGroups.set(key, list);
  }

  const events: UploadedEventSalesData[] = [];

  for (const [groupKey, evRows] of eventGroups.entries()) {
    const first = evRows[0];
    const uniqueEspectaculos = Array.from(new Set(evRows.map((r) => r.espectaculo).filter(Boolean)));
    const espectaculoLabel =
      groupBy === 'evento'
        ? uniqueEspectaculos.length > 1
          ? `${uniqueEspectaculos.length} funciones (${uniqueEspectaculos.slice(0, 2).join(' · ')})`
          : uniqueEspectaculos[0] || ''
        : first.espectaculo || '';

    const pulep = extractPulepFromText(espectaculoLabel) || extractPulepFromText(first.evento);

    // 1. Resumen por Localidad
    const locMap = new Map<
      string,
      {
        localidad: string;
        boletosPagados: number;
        cortesias: number;
        totalBoletos: number;
        recaudoEntradas: number;
        recaudoServicio: number;
      }
    >();

    // 2. Detalle por Canal / Referencia / Cupón
    const channelMap = new Map<
      string,
      {
        localidad: string;
        etapa: string;
        referencia: string;
        canal: string;
        cupon: string;
        cantidad: number;
        totalEntradas: number;
        totalServicio: number;
        isCortesia: boolean;
      }
    >();

    // 3. Recaudo por Método de pago
    const metodoMap = new Map<
      string,
      { metodo: string; total: number; boletos: number; pedidosSet: Set<string> }
    >();

    const eventPedidosSet = new Set<string>();

    for (const r of evRows) {
      eventPedidosSet.add(r.dedupKey);

      // Localidad
      const locKey = normalizeHeader(r.localidad) || 'general';
      const locEntry = locMap.get(locKey) || {
        localidad: r.localidad || 'General',
        boletosPagados: 0,
        cortesias: 0,
        totalBoletos: 0,
        recaudoEntradas: 0,
        recaudoServicio: 0,
      };
      locEntry.totalBoletos += r.cantidad;
      if (r.isCortesia) {
        locEntry.cortesias += r.cantidad;
      } else {
        locEntry.boletosPagados += r.cantidad;
      }
      locEntry.recaudoEntradas += r.lineEntradas;
      locEntry.recaudoServicio += r.lineServicio;
      locMap.set(locKey, locEntry);

      // Detalle Canal
      const chKey = [
        locKey,
        normalizeHeader(r.categoria || 'General'),
        normalizeHeader(r.referencia),
        normalizeHeader(r.canal),
        normalizeHeader(r.cupon),
        Math.round(r.unitEntradas),
        r.isCortesia ? '1' : '0',
      ].join('|');
      const chEntry = channelMap.get(chKey) || {
        localidad: r.localidad || 'General',
        etapa: r.categoria || 'General',
        referencia: r.referencia || 'Estándar',
        canal: r.canal || 'Web',
        cupon: r.cupon || 'N/A',
        cantidad: 0,
        totalEntradas: 0,
        totalServicio: 0,
        isCortesia: r.isCortesia,
      };
      chEntry.cantidad += r.cantidad;
      chEntry.totalEntradas += r.lineEntradas;
      chEntry.totalServicio += r.lineServicio;
      channelMap.set(chKey, chEntry);

      // Método de pago
      const metKey = normalizeHeader(r.metodoPago) || 'otro';
      const metEntry = metodoMap.get(metKey) || {
        metodo: r.metodoPago || 'No especificado',
        total: 0,
        boletos: 0,
        pedidosSet: new Set<string>(),
      };
      metEntry.total += r.lineTotal;
      metEntry.boletos += r.cantidad;
      metEntry.pedidosSet.add(r.dedupKey);
      metodoMap.set(metKey, metEntry);
    }

    const resumenLocalidades = Array.from(locMap.values())
      .sort((a, b) => compareLocalities(a.localidad, b.localidad))
      .map((l) => {
        const cleanTotal = normalizeTicketSum(l.totalBoletos);
        const cleanCortesias = normalizeTicketSum(l.cortesias);
        const cleanPagados = normalizeTicketSum(l.boletosPagados);
        return {
          localidad: l.localidad,
          vendidas: String(cleanTotal),
          recaudoEntradas: formatCOP(l.recaudoEntradas),
          recaudoServicio: formatCOP(l.recaudoServicio),
          cortesias: cleanCortesias,
          boletosPagados: cleanPagados,
          totalBoletos: cleanTotal,
        };
      });

    const detalleCanales = Array.from(channelMap.values())
      .sort((a, b) => compareLocalities(a.localidad, b.localidad) || b.cantidad - a.cantidad)
      .map((c) => {
        const cleanCant = normalizeTicketSum(c.cantidad);
        const unitEnt = c.cantidad > 0 ? c.totalEntradas / c.cantidad : 0;
        const unitSrv = c.cantidad > 0 ? c.totalServicio / c.cantidad : 0;
        return {
          localidad: c.localidad,
          etapa: c.etapa,
          referencia: c.referencia,
          canal: c.canal,
          cupon: c.cupon,
          cantidad: String(cleanCant),
          valorEntrada: formatCOP(unitEnt),
          totalEntradas: formatCOP(c.totalEntradas),
          valorServicio: formatCOP(unitSrv),
          totalServicio: formatCOP(c.totalServicio),
          isCortesia: c.isCortesia,
        };
      });

    const recaudoMetodos = Array.from(metodoMap.values())
      .sort((a, b) => b.total - a.total)
      .map((m) => ({
        metodo: m.metodo,
        totalStr: formatCOP(m.total),
        totalNum: m.total,
        boletos: normalizeTicketSum(m.boletos),
        pedidos: m.pedidosSet.size,
      }));

    // Detectar "Entrega a Empresario"
    let entregaTotal = 0;
    let entregaMetodoLabel = '';
    for (const m of recaudoMetodos) {
      const normM = normalizeHeader(m.metodo);
      if (normM.includes('entrega a empresario') || normM.includes('empresario')) {
        entregaTotal += m.totalNum;
        entregaMetodoLabel = entregaMetodoLabel || m.metodo;
      }
    }

    const entregaEmpresario =
      entregaTotal > 0 || Boolean(entregaMetodoLabel)
        ? {
            tiene: true,
            metodo: entregaMetodoLabel || 'Entrega a Empresario',
            total: entregaTotal,
            totalStr: formatCOP(entregaTotal),
            totalFormatted: formatCOP(entregaTotal),
          }
        : undefined;

    // Calcular timestamp cronológico del evento (tomando la fecha más temprana entre sus espectáculos)
    let eventTimestamp = Number.POSITIVE_INFINITY;
    for (const esp of uniqueEspectaculos) {
      const ts = parseEventDateTimestamp(esp, first.evento);
      if (ts < eventTimestamp) eventTimestamp = ts;
    }
    if (eventTimestamp === Number.POSITIVE_INFINITY) {
      eventTimestamp = parseEventDateTimestamp(espectaculoLabel, first.evento);
    }

    events.push({
      key: groupKey,
      meta: {
        evento: first.evento,
        espectaculo: espectaculoLabel,
        pulep,
        sitio: first.lugar || 'Sin lugar',
        responsable: first.responsable,
        categoria: first.categoria,
      },
      resumenLocalidades,
      detalleCanales,
      recaudoMetodos,
      entregaEmpresario,
      pedidosUnicos: eventPedidosSet.size,
      eventTimestamp,
      url: `upload://${encodeURIComponent(groupKey)}`,
    });
  }

  // Ordenar eventos en orden cronológico (más antiguo/próximo primero; los sin fecha al final)
  events.sort((a, b) => {
    if (a.eventTimestamp !== b.eventTimestamp) {
      return a.eventTimestamp - b.eventTimestamp;
    }
    return a.meta.evento.localeCompare(b.meta.evento, 'es');
  });

  // ============================================================================
  // ANALÍTICA EXTRA (Evolución diaria, Vendedores, Métodos de pago, Cupones, Canales)
  // ============================================================================
  const dailyMap = new Map<
    string,
    { date: string; boletos: number; pagados: number; cortesias: number; recaudo: number; pedidos: Set<string> }
  >();
  const sellerMap = new Map<
    string,
    { vendedor: string; boletos: number; pagados: number; cortesias: number; recaudo: number; pedidos: Set<string> }
  >();
  const payMap = new Map<string, { metodo: string; boletos: number; recaudo: number; pedidos: Set<string> }>();
  const couponMap = new Map<string, { cupon: string; boletos: number; recaudo: number; pedidos: Set<string> }>();
  const chanMap = new Map<string, { canal: string; boletos: number; recaudo: number; pedidos: Set<string> }>();

  for (const r of filtered) {
    // Diario
    if (r.fechaCompraIso) {
      const dEntry = dailyMap.get(r.fechaCompraIso) || {
        date: r.fechaCompraIso,
        boletos: 0,
        pagados: 0,
        cortesias: 0,
        recaudo: 0,
        pedidos: new Set<string>(),
      };
      dEntry.boletos += r.cantidad;
      if (r.isCortesia) dEntry.cortesias += r.cantidad;
      else dEntry.pagados += r.cantidad;
      dEntry.recaudo += r.lineTotal;
      dEntry.pedidos.add(r.dedupKey);
      dailyMap.set(r.fechaCompraIso, dEntry);
    }

    // Vendedor
    const vKey = r.vendedor || 'Venta Directa / Web';
    const sEntry = sellerMap.get(vKey) || {
      vendedor: vKey,
      boletos: 0,
      pagados: 0,
      cortesias: 0,
      recaudo: 0,
      pedidos: new Set<string>(),
    };
    sEntry.boletos += r.cantidad;
    if (r.isCortesia) sEntry.cortesias += r.cantidad;
    else sEntry.pagados += r.cantidad;
    sEntry.recaudo += r.lineTotal;
    sEntry.pedidos.add(r.dedupKey);
    sellerMap.set(vKey, sEntry);

    // Método de pago
    const pKey = r.metodoPago || 'No especificado';
    const pEntry = payMap.get(pKey) || {
      metodo: pKey,
      boletos: 0,
      recaudo: 0,
      pedidos: new Set<string>(),
    };
    pEntry.boletos += r.cantidad;
    pEntry.recaudo += r.lineTotal;
    pEntry.pedidos.add(r.dedupKey);
    payMap.set(pKey, pEntry);

    // Cupón (ignorar N/A o vacío)
    const cClean = (r.cupon || '').trim();
    if (cClean && cClean.toUpperCase() !== 'N/A' && cClean !== '-' && cClean.toUpperCase() !== 'NINGUNO') {
      const cEntry = couponMap.get(cClean.toUpperCase()) || {
        cupon: cClean,
        boletos: 0,
        recaudo: 0,
        pedidos: new Set<string>(),
      };
      cEntry.boletos += r.cantidad;
      cEntry.recaudo += r.lineTotal;
      cEntry.pedidos.add(r.dedupKey);
      couponMap.set(cClean.toUpperCase(), cEntry);
    }

    // Canal
    const chKey = r.canal || 'Web / Otro';
    const chEntry = chanMap.get(chKey) || {
      canal: chKey,
      boletos: 0,
      recaudo: 0,
      pedidos: new Set<string>(),
    };
    chEntry.boletos += r.cantidad;
    chEntry.recaudo += r.lineTotal;
    chEntry.pedidos.add(r.dedupKey);
    chanMap.set(chKey, chEntry);
  }

  return {
    events,
    filteredRowsCount: filtered.length,
    analytics: {
      dailySeries: Array.from(dailyMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({
          date: d.date,
          boletos: normalizeTicketSum(d.boletos),
          pagados: normalizeTicketSum(d.pagados),
          cortesias: normalizeTicketSum(d.cortesias),
          recaudo: d.recaudo,
          pedidos: d.pedidos.size,
        })),
      sellersRanking: Array.from(sellerMap.values())
        .sort((a, b) => b.recaudo - a.recaudo || b.boletos - a.boletos)
        .map((s) => ({
          vendedor: s.vendedor,
          boletos: normalizeTicketSum(s.boletos),
          pagados: normalizeTicketSum(s.pagados),
          cortesias: normalizeTicketSum(s.cortesias),
          recaudo: s.recaudo,
          pedidos: s.pedidos.size,
        })),
      paymentMethodsRanking: Array.from(payMap.values())
        .sort((a, b) => b.recaudo - a.recaudo || b.boletos - a.boletos)
        .map((p) => ({
          metodo: p.metodo,
          boletos: normalizeTicketSum(p.boletos),
          recaudo: p.recaudo,
          pedidos: p.pedidos.size,
        })),
      couponsRanking: Array.from(couponMap.values())
        .sort((a, b) => b.boletos - a.boletos || b.recaudo - a.recaudo)
        .map((c) => ({
          cupon: c.cupon,
          boletos: normalizeTicketSum(c.boletos),
          recaudo: c.recaudo,
          pedidos: c.pedidos.size,
        })),
      channelsRanking: Array.from(chanMap.values())
        .sort((a, b) => b.recaudo - a.recaudo || b.boletos - a.boletos)
        .map((c) => ({
          canal: c.canal,
          boletos: normalizeTicketSum(c.boletos),
          recaudo: c.recaudo,
          pedidos: c.pedidos.size,
        })),
    },
  };
}

// ============================================================================
// GENERACIÓN DE EXCEL EN CLIENTE (FALLBACK SHEETJS SIN DEPENDER DE SERVIDOR)
// ============================================================================

export function downloadConsolidatedExcelClient(
  events: UploadedEventSalesData[],
  filename: string
): void {
  const wb = XLSX.utils.book_new();

  // Hoja 1: Consolidado General
  const summaryRows: any[][] = [
    [
      'Evento',
      'Espectáculo',
      'Lugar',
      'PULEP',
      'Boletos Pagados',
      'Cortesías',
      'Total Boletos',
      'Recaudo Entradas (COP)',
      'Recaudo Servicio (COP)',
      'Recaudo Total (COP)',
      'Entrega a Empresario (COP)',
    ],
  ];

  for (const ev of events) {
    let pag = 0;
    let cor = 0;
    let tot = 0;
    let ent = 0;
    let srv = 0;
    for (const l of ev.resumenLocalidades) {
      pag += l.boletosPagados;
      cor += l.cortesias;
      tot += l.totalBoletos;
      ent += parseMoneyNumber(l.recaudoEntradas);
      srv += parseMoneyNumber(l.recaudoServicio);
    }
    const emp = ev.entregaEmpresario?.tiene ? ev.entregaEmpresario.total : 0;
    summaryRows.push([
      ev.meta.evento,
      ev.meta.espectaculo,
      ev.meta.sitio,
      ev.meta.pulep || '',
      normalizeTicketSum(pag),
      normalizeTicketSum(cor),
      normalizeTicketSum(tot),
      ent,
      srv,
      ent + srv,
      emp,
    ]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Consolidado');

  // Hoja 2: Detalle por Localidad
  const locRows: any[][] = [
    [
      'Evento',
      'Espectáculo',
      'Localidad',
      'Boletos Pagados',
      'Cortesías',
      'Total Boletos',
      'Recaudo Entradas (COP)',
      'Recaudo Servicio (COP)',
    ],
  ];
  for (const ev of events) {
    for (const l of ev.resumenLocalidades) {
      locRows.push([
        ev.meta.evento,
        ev.meta.espectaculo,
        l.localidad,
        l.boletosPagados,
        l.cortesias,
        l.totalBoletos,
        parseMoneyNumber(l.recaudoEntradas),
        parseMoneyNumber(l.recaudoServicio),
      ]);
    }
  }
  const wsLoc = XLSX.utils.aoa_to_sheet(locRows);
  XLSX.utils.book_append_sheet(wb, wsLoc, 'Por Localidad');

  // Hoja 3: Desglose Canales y Cupones
  const chRows: any[][] = [
    [
      'Evento',
      'Localidad',
      'Categoría',
      'Referencia',
      'Canal',
      'Cupón',
      'Es Cortesía',
      'Cantidad',
      'Valor Entrada',
      'Total Entradas',
      'Valor Servicio',
      'Total Servicio',
    ],
  ];
  for (const ev of events) {
    for (const c of ev.detalleCanales) {
      chRows.push([
        ev.meta.evento,
        c.localidad,
        c.etapa,
        c.referencia,
        c.canal,
        c.cupon,
        c.isCortesia ? 'SI' : 'NO',
        parseQuantityNumber(c.cantidad),
        parseMoneyNumber(c.valorEntrada),
        parseMoneyNumber(c.totalEntradas),
        parseMoneyNumber(c.valorServicio),
        parseMoneyNumber(c.totalServicio),
      ]);
    }
  }
  const wsCh = XLSX.utils.aoa_to_sheet(chRows);
  XLSX.utils.book_append_sheet(wb, wsCh, 'Detalle Canales');

  XLSX.writeFile(wb, filename);
}
