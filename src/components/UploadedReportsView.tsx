'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Download,
  Search,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square,
  Trash2,
  Layers,
  MapPin,
  Calendar,
  Gift,
  Briefcase,
  TrendingUp,
  Users,
  Tag,
  CreditCard,
  Filter,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  History,
  ArrowLeft,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  UploadedOrderRow,
  UploadHistoryEntry,
  UploadedEventSalesData,
  loadUploadedDataset,
  saveUploadedDataset,
  clearUploadedDataset,
  parseUploadedSalesFile,
  mergeUploadedOrderRows,
  aggregateRowsToReports,
  isApprovedOrderStatus,
  formatCOP,
  formatTicketQty,
  normalizeTicketSum,
  parseMoneyNumber,
  normalizeHeader,
  downloadConsolidatedExcelClient,
} from '@/lib/uploadedSalesDb';

interface SnapshotOption {
  id: string;
  label: string;
}

export default function UploadedReportsView() {
  const [rows, setRows] = useState<UploadedOrderRow[]>([]);
  const [history, setHistory] = useState<UploadHistoryEntry[]>([]);
  const [isHydrating, setIsHydrating] = useState(true);
  const [isParsing, setIsParsing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadMode, setUploadMode] = useState<'merge' | 'replace'>('merge');
  const [lastUploadSummary, setLastUploadSummary] = useState<UploadHistoryEntry | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // Filtros interactivos
  const [selectedStatuses, setSelectedStatuses] = useState<Set<string>>(new Set());
  const [statusesInitialized, setStatusesInitialized] = useState(false);
  const [groupBy, setGroupBy] = useState<'evento_espectaculo' | 'evento'>('evento_espectaculo');
  const [searchFilter, setSearchFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [canalFilter, setCanalFilter] = useState('ALL');
  const [metodoFilter, setMetodoFilter] = useState('ALL');

  // Vista y selección de eventos para descarga
  const [activeSubTab, setActiveSubTab] = useState<'events' | 'analytics'>('events');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  // Exportación
  const [pdfLayout, setPdfLayout] = useState<'standard_portrait' | 'compact_landscape' | 'onepage_portrait'>('standard_portrait');
  const [compareSnapshotId, setCompareSnapshotId] = useState<string>('none');
  const [snapshotsList, setSnapshotsList] = useState<SnapshotOption[]>([]);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isDownloadingExcel, setIsDownloadingExcel] = useState(false);
  const [downloadingSingleKey, setDownloadingSingleKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hidratar base acumulada de IndexedDB y lista de snapshots de /informes (para comparativo opcional)
  useEffect(() => {
    async function init() {
      try {
        const ds = await loadUploadedDataset();
        if (ds.rows.length > 0) {
          setRows(ds.rows);
          setHistory(ds.history || []);
          const uniqueStatuses = Array.from(new Set(ds.rows.map((r) => r.estadoPedido)));
          const defaultAllowed = new Set(uniqueStatuses.filter((st) => isApprovedOrderStatus(st)));
          setSelectedStatuses(defaultAllowed.size > 0 ? defaultAllowed : new Set(uniqueStatuses));
          setStatusesInitialized(true);
        }
      } catch (e) {
        console.warn('Error hidratando datos cargados:', e);
      } finally {
        setIsHydrating(false);
      }
    }
    init();

    fetch('/api/reports/snapshots')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.snapshots)) {
          setSnapshotsList(d.snapshots.map((s: any) => ({ id: s.id, label: s.label })));
        }
      })
      .catch(() => {});
  }, []);

  // Valores únicos para filtros rápidos
  const filterOptions = useMemo(() => {
    const statusCounts = new Map<string, number>();
    const canales = new Set<string>();
    const metodos = new Set<string>();
    let minDate = '';
    let maxDate = '';

    for (const r of rows) {
      statusCounts.set(r.estadoPedido, (statusCounts.get(r.estadoPedido) || 0) + 1);
      if (r.canal) canales.add(r.canal);
      if (r.metodoPago) metodos.add(r.metodoPago);
      if (r.fechaCompraIso) {
        if (!minDate || r.fechaCompraIso < minDate) minDate = r.fechaCompraIso;
        if (!maxDate || r.fechaCompraIso > maxDate) maxDate = r.fechaCompraIso;
      }
    }

    return {
      statuses: Array.from(statusCounts.entries()).sort((a, b) => b[1] - a[1]),
      canales: Array.from(canales).sort(),
      metodos: Array.from(metodos).sort(),
      minDate,
      maxDate,
    };
  }, [rows]);

  // Procesar subida de archivo Excel/CSV
  const handleFileProcess = async (file: File) => {
    setErrorMsg(null);
    setIsParsing(true);
    try {
      const { rows: incomingRows } = await parseUploadedSalesFile(file);
      const { mergedRows, entry } = mergeUploadedOrderRows(rows, incomingRows, uploadMode, file.name);
      const nextHistory = [entry, ...history].slice(0, 30);

      await saveUploadedDataset({
        rows: mergedRows,
        history: nextHistory,
        updatedAt: entry.uploadedAt,
      });

      setRows(mergedRows);
      setHistory(nextHistory);
      setLastUploadSummary(entry);

      // Actualizar estados permitidos automáticamente incluyendo nuevos estados aprobados
      const allUniqueStatuses = Array.from(new Set(mergedRows.map((r) => r.estadoPedido)));
      if (!statusesInitialized || uploadMode === 'replace') {
        const defaultAllowed = new Set(allUniqueStatuses.filter((st) => isApprovedOrderStatus(st)));
        setSelectedStatuses(defaultAllowed.size > 0 ? defaultAllowed : new Set(allUniqueStatuses));
        setStatusesInitialized(true);
      } else {
        setSelectedStatuses((prev) => {
          const next = new Set(prev);
          for (const st of allUniqueStatuses) {
            if (isApprovedOrderStatus(st) && !prev.has(st)) {
              next.add(st);
            }
          }
          return next;
        });
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'No se pudo procesar el archivo Excel.');
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Agregar y consolidar según filtros activos
  const { events: allAggregatedEvents, analytics, filteredRowsCount } = useMemo(() => {
    if (rows.length === 0) {
      return {
        events: [] as UploadedEventSalesData[],
        filteredRowsCount: 0,
        analytics: {
          dailySeries: [],
          sellersRanking: [],
          paymentMethodsRanking: [],
          couponsRanking: [],
          channelsRanking: [],
        },
      };
    }
    return aggregateRowsToReports(rows, {
      allowedStatuses: selectedStatuses,
      groupBy,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      canalFilter,
      metodoFilter,
    });
  }, [rows, selectedStatuses, groupBy, dateFrom, dateTo, canalFilter, metodoFilter]);

  // Filtrado por texto en tarjetas de eventos
  const visibleEvents = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return allAggregatedEvents;
    return allAggregatedEvents.filter((ev) => {
      return (
        (ev.meta.evento || '').toLowerCase().includes(q) ||
        (ev.meta.espectaculo || '').toLowerCase().includes(q) ||
        (ev.meta.sitio || '').toLowerCase().includes(q) ||
        (ev.meta.pulep || '').toLowerCase().includes(q)
      );
    });
  }, [allAggregatedEvents, searchFilter]);

  // Eventos objetivo para descargas: siempre en orden cronológico estricto (si hay marcados, solo esos; si no, los visibles)
  const targetDownloadEvents = useMemo(() => {
    const list =
      selectedKeys.size === 0
        ? visibleEvents
        : allAggregatedEvents.filter((ev) => selectedKeys.has(ev.key));
    return [...list].sort((a, b) => {
      if (a.eventTimestamp !== b.eventTimestamp) {
        return a.eventTimestamp - b.eventTimestamp;
      }
      return a.meta.evento.localeCompare(b.meta.evento, 'es');
    });
  }, [selectedKeys, visibleEvents, allAggregatedEvents]);

  // Totales globales consolidados (sobre los eventos objetivo o visibles)
  const kpis = useMemo(() => {
    let pagados = 0;
    let cortesias = 0;
    let totalBoletos = 0;
    let recaudoEntradas = 0;
    let recaudoServicio = 0;
    let entregaEmpresario = 0;
    let totalPedidos = 0;

    for (const ev of targetDownloadEvents) {
      totalPedidos += ev.pedidosUnicos;
      for (const l of ev.resumenLocalidades) {
        pagados += l.boletosPagados;
        cortesias += l.cortesias;
        totalBoletos += l.totalBoletos;
        recaudoEntradas += parseMoneyNumber(l.recaudoEntradas);
        recaudoServicio += parseMoneyNumber(l.recaudoServicio);
      }
      if (ev.entregaEmpresario?.tiene) {
        entregaEmpresario += ev.entregaEmpresario.total || 0;
      }
    }

    return {
      eventosCount: targetDownloadEvents.length,
      totalPedidos,
      pagados: normalizeTicketSum(pagados),
      cortesias: normalizeTicketSum(cortesias),
      totalBoletos: normalizeTicketSum(totalBoletos),
      recaudoEntradas,
      recaudoServicio,
      recaudoTotal: recaudoEntradas + recaudoServicio,
      entregaEmpresario,
    };
  }, [targetDownloadEvents]);

  // Eliminar un evento puntual de la base almacenada en IndexedDB
  const handleDeleteEventFromStore = async (ev: UploadedEventSalesData) => {
    if (
      !confirm(
        `¿Eliminar todos los registros almacenados de "${ev.meta.evento}"${
          groupBy === 'evento_espectaculo' && ev.meta.espectaculo ? ` (${ev.meta.espectaculo})` : ''
        } de la base local?`
      )
    ) {
      return;
    }

    const nextRows = rows.filter((r) => {
      const rKey =
        groupBy === 'evento'
          ? normalizeHeader(r.evento)
          : `${normalizeHeader(r.evento)}||${normalizeHeader(r.espectaculo)}`;
      return rKey !== ev.key;
    });

    await saveUploadedDataset({
      rows: nextRows,
      history,
      updatedAt: new Date().toISOString(),
    });
    setRows(nextRows);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      next.delete(ev.key);
      return next;
    });
  };

  // Limpiar toda la base almacenada
  const handleClearAllData = async () => {
    if (!confirm('¿Estás seguro de borrar todos los pedidos e historial almacenados en /informes/upload?')) {
      return;
    }
    await clearUploadedDataset();
    setRows([]);
    setHistory([]);
    setSelectedKeys(new Set());
    setExpandedKeys({});
    setLastUploadSummary(null);
    setStatusesInitialized(false);
    setSelectedStatuses(new Set());
  };

  // Descargar PDF consolidado (usando el mismo endpoint POST /api/reports/download-pdf)
  const handleDownloadPdf = async (
    eventsPayload: UploadedEventSalesData[],
    mode: 'general' | 'individual' = 'general',
    reportType: 'general' | 'detailed' = 'general',
    singleEventKey?: string
  ) => {
    if (eventsPayload.length === 0) {
      alert('No hay eventos seleccionados o visibles para generar el PDF.');
      return;
    }
    if (singleEventKey) setDownloadingSingleKey(`${singleEventKey}_${reportType}`);
    else setIsDownloadingPdf(true);

    try {
      const response = await fetch('/api/reports/download-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          salesData: eventsPayload,
          mode,
          type: reportType,
          layout: pdfLayout,
          targetUrl: mode === 'individual' ? eventsPayload[0]?.url : undefined,
          compareSnapshotId,
        }),
      });

      if (!response.ok) {
        const rawErr = await response.text();
        throw new Error(rawErr.slice(0, 220) || `Error HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      const todayStr = new Date().toISOString().split('T')[0];
      if (mode === 'individual') {
        const safeName = (eventsPayload[0]?.meta.evento || 'Evento')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .slice(0, 40);
        a.download = `Informe_${safeName}_${reportType === 'detailed' ? 'Detallado' : 'General'}_${todayStr}.pdf`;
      } else {
        const prefix = selectedKeys.size > 0 ? 'Informe_Seleccionados_Excel' : 'Informe_Consolidado_Excel';
        const layoutLabel =
          pdfLayout === 'compact_landscape'
            ? 'Compacto'
            : pdfLayout === 'onepage_portrait'
            ? 'Ficha'
            : 'Vertical';
        a.download = `${prefix}_${layoutLabel}_${todayStr}.pdf`;
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (e: any) {
      alert(`No se pudo generar el PDF: ${e.message}`);
    } finally {
      if (singleEventKey) setDownloadingSingleKey(null);
      else setIsDownloadingPdf(false);
    }
  };

  // Descargar Excel consolidado (primero intenta openpyxl corporativo vía API sin Chrome; fallback automático SheetJS)
  const handleDownloadExcel = async () => {
    if (targetDownloadEvents.length === 0) {
      alert('No hay eventos seleccionados o visibles para generar el Excel.');
      return;
    }
    setIsDownloadingExcel(true);
    const todayStr = new Date().toISOString().split('T')[0];
    const filename =
      selectedKeys.size > 0
        ? `Informe_Seleccionados_Excel_${todayStr}.xlsx`
        : `Informe_Consolidado_Excel_${todayStr}.xlsx`;

    try {
      const response = await fetch('/api/reports/download-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ salesData: targetDownloadEvents }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch {
      // Fallback directo en navegador con SheetJS (100% offline / Vercel sin túnel)
      downloadConsolidatedExcelClient(targetDownloadEvents, filename);
    } finally {
      setIsDownloadingExcel(false);
    }
  };

  // Descargar CSV del consolidado
  const handleDownloadCsv = () => {
    if (targetDownloadEvents.length === 0) return;
    const headers = [
      'Evento',
      'Espectaculo',
      'Lugar',
      'PULEP',
      'Pedidos_Unicos',
      'Boletos_Pagados',
      'Cortesias',
      'Total_Boletos',
      'Recaudo_Entradas_COP',
      'Recaudo_Servicio_COP',
      'Recaudo_Total_COP',
      'Entrega_Empresario_COP',
    ];
    const csvRows = targetDownloadEvents.map((ev) => {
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
      const esc = (s: string) => `"${String(s || '').replace(/"/g, '""')}"`;
      return [
        esc(ev.meta.evento),
        esc(ev.meta.espectaculo),
        esc(ev.meta.sitio),
        esc(ev.meta.pulep),
        ev.pedidosUnicos,
        normalizeTicketSum(pag),
        normalizeTicketSum(cor),
        normalizeTicketSum(tot),
        Math.round(ent),
        Math.round(srv),
        Math.round(ent + srv),
        Math.round(emp),
      ].join(',');
    });

    const csv = '\uFEFF' + [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Informe_Consolidado_Upload_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleStatusChip = (status: string) => {
    setSelectedStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Cabecera y Navegación */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-5 rounded-3xl shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                Análisis Consolidado desde Excel
              </h1>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono font-bold">
                /informes/upload · Sin Chrome
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Sube archivos Excel de ventas transaccionales (.xlsx, .xls, .csv), fusiona sin duplicar por número de Pedido, selecciona eventos y descarga informes PDF/Excel.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end md:self-auto flex-wrap">
          <Link
            href="/informes"
            className="px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1.5 transition-all"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-emerald-400" />
            <span>Volver a Informes en Vivo</span>
          </Link>
          {rows.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="px-3.5 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-indigo-400" />
                <span>Historial ({history.length})</span>
              </button>
              <button
                type="button"
                onClick={handleClearAllData}
                className="px-3 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                title="Vaciar base local de Excel cargados"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpiar Base</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Zona de Carga (Drag & Drop + Selector de Modo Fusión / Reemplazo) */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-extrabold text-slate-200 uppercase tracking-wider flex items-center gap-2">
              <Upload className="w-4 h-4 text-emerald-400" />
              Cargar Excel de Ventas por Pedido
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Detecta automáticamente columnas (Pedido, Evento, Espectáculo, Localidad, Referencia, Cupón, Método de pago, Canal, Vendedor, Cantidad, Valor, Servicio, Total, Estado).
            </p>
          </div>

          {/* Selector de Estrategia ante Redundancia */}
          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setUploadMode('merge')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                uploadMode === 'merge'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Si un Pedido ya existe, se actualiza con la versión del nuevo Excel sin duplicarlo; los pedidos previos se conservan."
            >
              🔀 Fusionar (Sin duplicados)
            </button>
            <button
              type="button"
              onClick={() => setUploadMode('replace')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                uploadMode === 'replace'
                  ? 'bg-amber-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Reemplaza completamente la base local con el contenido del nuevo Excel."
            >
              ♻️ Reemplazar Todo
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFileProcess(f);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all cursor-pointer ${
            dragActive
              ? 'border-emerald-400 bg-emerald-500/10'
              : 'border-slate-700 hover:border-emerald-500/50 bg-slate-950/60 hover:bg-slate-950'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileProcess(f);
            }}
          />
          {isParsing ? (
            <div className="flex flex-col items-center gap-2 py-2">
              <RefreshCw className="w-7 h-7 text-emerald-400 animate-spin" />
              <p className="text-sm font-bold text-white">Procesando filas y deduplicando por Pedido...</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                <Upload className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-200">
                Arrastra tu Excel aquí o <span className="text-emerald-400 underline">haz clic para seleccionar</span>
              </p>
              <p className="text-[11px] text-slate-500">
                Soporta .xlsx, .xls y .csv · Base actual almacenada:{' '}
                <strong className="text-slate-300">{rows.length.toLocaleString()} filas</strong> en{' '}
                <strong className="text-emerald-400">{allAggregatedEvents.length} eventos</strong>
              </p>
            </div>
          )}
        </div>

        {/* Banner de error */}
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-rose-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Banner de resultado de Fusión / Deduplicación */}
        {lastUploadSummary && (
          <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-wrap text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-bold text-white">{lastUploadSummary.fileName}</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono text-[11px] font-bold">
                +{lastUploadSummary.newOrders.toLocaleString()} pedidos nuevos
              </span>
              {lastUploadSummary.updatedOrders > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-mono text-[11px] font-bold">
                  ↻ {lastUploadSummary.updatedOrders.toLocaleString()} actualizados (sin duplicar)
                </span>
              )}
              {lastUploadSummary.keptPreviousOrders > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono text-[11px]">
                  {lastUploadSummary.keptPreviousOrders.toLocaleString()} previos conservados
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLastUploadSummary(null)}
              className="text-emerald-400 hover:text-white self-end sm:self-auto cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Panel desplegable de Historial de Cargas */}
        {showHistory && history.length > 0 && (
          <div className="border-t border-slate-800 pt-3 space-y-2">
            <h3 className="text-[11px] font-bold uppercase text-slate-400">
              Historial de Archivos Cargados (Persistido en este navegador)
            </h3>
            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded font-mono font-bold uppercase text-[10px] ${
                        h.mode === 'merge'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {h.mode === 'merge' ? 'Fusión' : 'Reemplazo'}
                    </span>
                    <span className="font-semibold text-white">{h.fileName}</span>
                    <span className="text-slate-500">
                      {new Date(h.uploadedAt).toLocaleString('es-CO', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-slate-400">
                    <span>{h.rowsInFile.toLocaleString()} filas</span>
                    <span className="text-emerald-400">+{h.newOrders} nuevos</span>
                    <span className="text-indigo-400">↻{h.updatedOrders} act.</span>
                    <span className="text-slate-300">Total: {h.totalRowsAfter.toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Estado vacío mientras no haya archivo subido */}
      {!isHydrating && rows.length === 0 && (
        <div className="bg-slate-900/50 border border-slate-800 rounded-3xl p-12 text-center space-y-2">
          <FileSpreadsheet className="w-10 h-10 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-300">Aún no hay ventas cargadas desde Excel</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Sube tu archivo Excel de pedidos en la zona superior para generar el informe consolidado por evento, localidades, cortesías, canales, vendedores y descargar PDF o Excel.
          </p>
        </div>
      )}

      {/* CONTENIDO PRINCIPAL CUANDO HAY DATOS */}
      {rows.length > 0 && (
        <>
          {/* Fila de 6 KPIs Globales */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium block">
                {selectedKeys.size > 0 ? 'Eventos Seleccionados' : 'Eventos en Informe'}
              </span>
              <div className="text-2xl font-extrabold text-white font-mono">
                {kpis.eventosCount}
                <span className="text-xs font-normal text-slate-500 ml-1">
                  / {allAggregatedEvents.length}
                </span>
              </div>
              <div className="text-[11px] text-emerald-400 font-mono">
                {kpis.totalPedidos.toLocaleString()} pedidos
              </div>
            </div>

            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium block">Boletos Pagados</span>
              <div className="text-2xl font-extrabold text-emerald-400 font-mono">
                {kpis.pagados.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500">
                {kpis.totalBoletos > 0
                  ? `${Math.round((kpis.pagados / kpis.totalBoletos) * 100)}% del total`
                  : '0%'}
              </div>
            </div>

            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
                <Gift className="w-3 h-3 text-amber-400" /> Cortesías ($0)
              </span>
              <div className="text-2xl font-extrabold text-amber-400 font-mono">
                {kpis.cortesias.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500">
                {kpis.totalBoletos > 0
                  ? `${Math.round((kpis.cortesias / kpis.totalBoletos) * 100)}% del total`
                  : '0%'}
              </div>
            </div>

            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium block">Total Boletos</span>
              <div className="text-2xl font-extrabold text-white font-mono">
                {kpis.totalBoletos.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500">
                {filteredRowsCount.toLocaleString()} líneas activas
              </div>
            </div>

            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium block">Recaudo Total</span>
              <div className="text-lg sm:text-xl font-extrabold text-emerald-400 font-mono truncate" title={formatCOP(kpis.recaudoTotal)}>
                {formatCOP(kpis.recaudoTotal)}
              </div>
              <div className="text-[10px] text-slate-400 font-mono truncate">
                Entradas: {formatCOP(kpis.recaudoEntradas)}
              </div>
            </div>

            <div className="obsidian-card p-4 space-y-1">
              <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
                <Briefcase className="w-3 h-3 text-indigo-400" /> Entrega Empresario
              </span>
              <div className="text-lg sm:text-xl font-extrabold text-indigo-300 font-mono truncate" title={formatCOP(kpis.entregaEmpresario)}>
                {formatCOP(kpis.entregaEmpresario)}
              </div>
              <div className="text-[10px] text-slate-400 font-mono truncate">
                Servicio: {formatCOP(kpis.recaudoServicio)}
              </div>
            </div>
          </div>

          {/* Barra de Filtros, Estados de Pedido, Agrupación y Exportación */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg space-y-4">
            {/* Fila 1: Chips de Estado del Pedido + Switch de Agrupación */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1 mr-1">
                  <Filter className="w-3.5 h-3.5 text-emerald-400" /> Estado del pedido:
                </span>
                {filterOptions.statuses.map(([st, count]) => {
                  const active = selectedStatuses.has(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => toggleStatusChip(st)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                        active
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-950 text-slate-500 border-slate-800 hover:text-slate-300'
                      }`}
                    >
                      <span>{st}</span>
                      <span className="font-mono text-[10px] opacity-80">({count.toLocaleString()})</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 self-start lg:self-auto">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Agrupar:</span>
                <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setGroupBy('evento_espectaculo');
                      setSelectedKeys(new Set());
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      groupBy === 'evento_espectaculo'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Evento + Espectáculo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGroupBy('evento');
                      setSelectedKeys(new Set());
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      groupBy === 'evento'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Solo Evento
                  </button>
                </div>
              </div>
            </div>

            {/* Fila 2: Filtros rápidos (Buscador, Fechas, Canal, Método de Pago) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Buscar evento, función o lugar..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase shrink-0">Desde</span>
                <input
                  type="date"
                  value={dateFrom}
                  min={filterOptions.minDate || undefined}
                  max={filterOptions.maxDate || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase shrink-0">Hasta</span>
                <input
                  type="date"
                  value={dateTo}
                  min={filterOptions.minDate || undefined}
                  max={filterOptions.maxDate || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono"
                />
              </div>

              <select
                value={canalFilter}
                onChange={(e) => setCanalFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
              >
                <option value="ALL">Todos los Canales ({filterOptions.canales.length})</option>
                {filterOptions.canales.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={metodoFilter}
                onChange={(e) => setMetodoFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
              >
                <option value="ALL">Todos los Métodos ({filterOptions.metodos.length})</option>
                {filterOptions.metodos.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Fila 3: Controles de Selección de Eventos + Botones de Descarga PDF / Excel / CSV */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-2 border-t border-slate-800">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedKeys(new Set(allAggregatedEvents.map((e) => e.key)))}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-300 cursor-pointer"
                >
                  Seleccionar Todos ({allAggregatedEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedKeys(new Set(visibleEvents.map((e) => e.key)))}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-300 cursor-pointer"
                >
                  Solo Visibles ({visibleEvents.length})
                </button>
                {selectedKeys.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedKeys(new Set())}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-[11px] font-bold text-rose-300 cursor-pointer"
                  >
                    Limpiar Selección ({selectedKeys.size})
                  </button>
                )}
                <span className="text-[11px] text-emerald-400 font-semibold ml-1">
                  {selectedKeys.size > 0
                    ? `✓ Descargará ${targetDownloadEvents.length} evento(s) seleccionado(s)`
                    : `Descargará los ${targetDownloadEvents.length} evento(s) visibles`}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Diseño PDF */}
                <select
                  value={pdfLayout}
                  onChange={(e) => setPdfLayout(e.target.value as any)}
                  className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 font-semibold"
                  title="Diseño del informe PDF"
                >
                  <option value="standard_portrait">PDF: Vertical</option>
                  <option value="compact_landscape">PDF: Compacto</option>
                  <option value="onepage_portrait">PDF: Ficha 1 Pág.</option>
                </select>

                {/* Comparativo opcional con snapshots de /informes */}
                {snapshotsList.length > 0 && (
                  <select
                    value={compareSnapshotId}
                    onChange={(e) => setCompareSnapshotId(e.target.value)}
                    className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 font-semibold max-w-[190px]"
                    title="Comparar en PDF contra un snapshot guardado en /informes"
                  >
                    <option value="none">Sin comparativo</option>
                    <option value="previous_day">Vs. Día anterior (/informes)</option>
                    {snapshotsList.map((s) => (
                      <option key={s.id} value={s.id}>
                        Vs. {s.label}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => handleDownloadPdf(targetDownloadEvents, 'general', 'general')}
                  disabled={isDownloadingPdf || targetDownloadEvents.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
                >
                  {isDownloadingPdf ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {selectedKeys.size > 0
                      ? `PDF Seleccionados (${targetDownloadEvents.length})`
                      : 'Descargar PDF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  disabled={isDownloadingExcel || targetDownloadEvents.length === 0}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
                >
                  {isDownloadingExcel ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  )}
                  <span>Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  disabled={targetDownloadEvents.length === 0}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-slate-700 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
          </div>

          {/* Selector de Sub-Vista: Consolidado por Eventos vs Analítica Extra del Excel */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubTab('events')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 border transition-all cursor-pointer ${
                activeSubTab === 'events'
                  ? 'bg-emerald-600 text-white border-emerald-500 shadow'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Consolidado por Eventos ({visibleEvents.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('analytics')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 border transition-all cursor-pointer ${
                activeSubTab === 'analytics'
                  ? 'bg-emerald-600 text-white border-emerald-500 shadow'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Analítica Extra (Diario, Vendedores, Pagos, Cupones)</span>
            </button>
          </div>

          {activeSubTab === 'events' ? (
            /* ============================================================ */
            /* SUB-VISTA 1: TARJETAS CONSOLIDADAS POR EVENTO                */
            /* ============================================================ */
            <div className="space-y-4">
              {visibleEvents.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
                  No hay eventos que coincidan con los filtros actuales.
                </div>
              ) : (
                visibleEvents.map((ev) => {
                  const isSelected = selectedKeys.has(ev.key);
                  const isExpanded = !!expandedKeys[ev.key];
                  let evPagados = 0;
                  let evCortesias = 0;
                  let evTotalBoletos = 0;
                  let evEntradas = 0;
                  let evServicio = 0;
                  for (const l of ev.resumenLocalidades) {
                    evPagados += l.boletosPagados;
                    evCortesias += l.cortesias;
                    evTotalBoletos += l.totalBoletos;
                    evEntradas += parseMoneyNumber(l.recaudoEntradas);
                    evServicio += parseMoneyNumber(l.recaudoServicio);
                  }
                  evPagados = normalizeTicketSum(evPagados);
                  evCortesias = normalizeTicketSum(evCortesias);
                  evTotalBoletos = normalizeTicketSum(evTotalBoletos);
                  const evTotalCop = evEntradas + evServicio;

                  return (
                    <div
                      key={ev.key}
                      className={`bg-slate-900 border rounded-2xl overflow-hidden shadow-lg transition-all ${
                        isSelected
                          ? 'border-emerald-500/60 ring-1 ring-emerald-500/30'
                          : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {/* Cabecera de la tarjeta de evento */}
                      <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleSelectKey(ev.key)}
                            className={`mt-0.5 p-1 rounded-lg transition-colors cursor-pointer ${
                              isSelected ? 'text-emerald-400' : 'text-slate-500 hover:text-slate-300'
                            }`}
                            title={
                              isSelected
                                ? 'Quitar evento de la selección para descarga'
                                : 'Seleccionar evento para descargar informe'
                            }
                          >
                            {isSelected ? (
                              <CheckSquare className="w-5 h-5" />
                            ) : (
                              <Square className="w-5 h-5" />
                            )}
                          </button>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-sm sm:text-base font-extrabold text-white">
                                {ev.meta.evento}
                              </h3>
                              {ev.meta.pulep && (
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-950 text-amber-400 border border-slate-800">
                                  PULEP: {ev.meta.pulep}
                                </span>
                              )}
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-800">
                                {ev.pedidosUnicos.toLocaleString()} pedidos
                              </span>
                            </div>

                            <div className="flex items-center gap-3 flex-wrap text-xs text-slate-400 mt-1">
                              {ev.meta.espectaculo && (
                                <span className="flex items-center gap-1 text-amber-300/90 font-medium">
                                  <Calendar className="w-3.5 h-3.5" />
                                  {ev.meta.espectaculo}
                                </span>
                              )}
                              {ev.meta.sitio && (
                                <span className="flex items-center gap-1">
                                  <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                                  {ev.meta.sitio}
                                </span>
                              )}
                              {ev.entregaEmpresario?.tiene && (
                                <span className="flex items-center gap-1 text-indigo-300 font-mono font-bold bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 rounded-lg text-[11px]">
                                  <Briefcase className="w-3 h-3" />
                                  Empresario: {ev.entregaEmpresario.totalFormatted}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Métricas rápidas + Acciones */}
                        <div className="flex flex-wrap items-center gap-3 sm:gap-4 justify-between lg:justify-end">
                          <div className="flex items-center gap-3 sm:gap-4 font-mono text-xs">
                            <div className="text-right">
                              <span className="block text-[10px] text-slate-500 uppercase">Pagados</span>
                              <span className="font-extrabold text-emerald-400">
                                {evPagados.toLocaleString()}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="block text-[10px] text-slate-500 uppercase">Cortesías</span>
                              <span className="font-extrabold text-amber-400">
                                {evCortesias.toLocaleString()}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="block text-[10px] text-slate-500 uppercase">Total</span>
                              <span className="font-extrabold text-white">
                                {evTotalBoletos.toLocaleString()}
                              </span>
                            </div>
                            <div className="text-right pl-2 border-l border-slate-800">
                              <span className="block text-[10px] text-slate-500 uppercase">Recaudo</span>
                              <span className="font-extrabold text-emerald-400">
                                {formatCOP(evTotalCop)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf([ev], 'individual', 'general', ev.key)}
                              disabled={downloadingSingleKey === `${ev.key}_general`}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-200 cursor-pointer"
                              title="Descargar PDF General de este evento"
                            >
                              {downloadingSingleKey === `${ev.key}_general` ? '...' : 'PDF'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf([ev], 'individual', 'detailed', ev.key)}
                              disabled={downloadingSingleKey === `${ev.key}_detailed`}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[11px] font-bold text-emerald-300 cursor-pointer"
                              title="Descargar PDF Detallado por canales de este evento"
                            >
                              {downloadingSingleKey === `${ev.key}_detailed` ? '...' : 'PDF Det.'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEventFromStore(ev)}
                              className="p-1.5 rounded-lg bg-slate-950 hover:bg-rose-950/60 border border-slate-800 hover:border-rose-500/40 text-slate-500 hover:text-rose-400 cursor-pointer"
                              title="Eliminar este evento de la base almacenada"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedKeys((prev) => ({ ...prev, [ev.key]: !prev[ev.key] }))
                              }
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                              title={isExpanded ? 'Contraer detalle' : 'Ver localidades y canales'}
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Cuerpo expandido: Localidades + Métodos de Pago + Desglose Canales */}
                      {isExpanded && (
                        <div className="border-t border-slate-800 bg-slate-950/60 p-4 sm:p-5 space-y-5">
                          {/* 1. Resumen por Localidad */}
                          <div className="space-y-2">
                            <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                              Resumen por Localidad ({ev.resumenLocalidades.length})
                            </h4>
                            <div className="overflow-x-auto rounded-xl border border-slate-800">
                              <table className="w-full text-left text-xs border-collapse">
                                <thead className="bg-slate-900 text-slate-400 font-mono text-[10px] uppercase border-b border-slate-800">
                                  <tr>
                                    <th className="py-2.5 px-3">Localidad</th>
                                    <th className="py-2.5 px-3 text-right text-emerald-400">Pagados</th>
                                    <th className="py-2.5 px-3 text-right text-amber-400">Cortesías</th>
                                    <th className="py-2.5 px-3 text-right">Total</th>
                                    <th className="py-2.5 px-3 text-right">Recaudo Entradas</th>
                                    <th className="py-2.5 px-3 text-right">Servicio</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/60">
                                  {ev.resumenLocalidades.map((loc, idx) => (
                                    <tr key={idx} className="hover:bg-slate-900/50">
                                      <td className="py-2 px-3 font-semibold text-slate-200">
                                        {loc.localidad}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-emerald-400 font-bold">
                                        {loc.boletosPagados.toLocaleString()}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-amber-400">
                                        {loc.cortesias.toLocaleString()}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-white font-bold">
                                        {loc.totalBoletos.toLocaleString()}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-slate-200">
                                        {loc.recaudoEntradas}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-slate-400">
                                        {loc.recaudoServicio}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>

                          {/* 2. Recaudo por Método de Pago del Evento */}
                          {ev.recaudoMetodos.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                                Recaudo por Método de Pago
                              </h4>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                {ev.recaudoMetodos.map((m, idx) => {
                                  const isEmp = normalizeHeader(m.metodo).includes('empresario');
                                  return (
                                    <div
                                      key={idx}
                                      className={`p-3 rounded-xl border text-xs ${
                                        isEmp
                                          ? 'bg-indigo-950/40 border-indigo-500/40'
                                          : 'bg-slate-900 border-slate-800'
                                      }`}
                                    >
                                      <div className="font-bold text-slate-200 truncate" title={m.metodo}>
                                        {m.metodo}
                                      </div>
                                      <div className="text-sm font-extrabold font-mono text-emerald-400 mt-1">
                                        {m.totalStr}
                                      </div>
                                      <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                        {m.boletos.toLocaleString()} boletas · {m.pedidos.toLocaleString()} pedidos
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* 3. Desglose por Canal, Referencia y Cupón */}
                          <div className="space-y-2">
                            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                              Desglose por Canal, Referencia y Cupón ({ev.detalleCanales.length})
                            </h4>
                            <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-72 overflow-y-auto">
                              <table className="w-full text-left text-[11px] border-collapse">
                                <thead className="bg-slate-900 text-slate-400 font-mono text-[10px] uppercase border-b border-slate-800 sticky top-0">
                                  <tr>
                                    <th className="py-2 px-3">Localidad</th>
                                    <th className="py-2 px-3">Referencia</th>
                                    <th className="py-2 px-3">Canal</th>
                                    <th className="py-2 px-3">Cupón</th>
                                    <th className="py-2 px-3 text-right">Cant.</th>
                                    <th className="py-2 px-3 text-right">Total Entradas</th>
                                    <th className="py-2 px-3 text-right">Total Servicio</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/60">
                                  {ev.detalleCanales.map((ch, idx) => (
                                    <tr
                                      key={idx}
                                      className={
                                        ch.isCortesia
                                          ? 'bg-amber-950/15 hover:bg-amber-950/25'
                                          : 'hover:bg-slate-900/50'
                                      }
                                    >
                                      <td className="py-1.5 px-3 font-semibold text-slate-200">
                                        {ch.localidad}
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-300">
                                        {ch.referencia}
                                        {ch.isCortesia && (
                                          <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold uppercase">
                                            Cortesía
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-400">{ch.canal}</td>
                                      <td className="py-1.5 px-3 font-mono text-indigo-300">{ch.cupon}</td>
                                      <td className="py-1.5 px-3 text-right font-mono font-bold text-white">
                                        {ch.cantidad}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono text-emerald-400">
                                        {ch.totalEntradas}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-mono text-slate-400">
                                        {ch.totalServicio}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* ============================================================ */
            /* SUB-VISTA 2: ANALÍTICA EXTRA DEL EXCEL                       */
            /* ============================================================ */
            <div className="space-y-6">
              {/* Evolución Diaria de Ventas */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      Evolución Diaria de Ventas ({analytics.dailySeries.length} días con movimiento)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Boletos vendidos y recaudo diario según &quot;Fecha y hora de compra&quot;.
                    </p>
                  </div>
                </div>

                {analytics.dailySeries.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No se detectaron fechas de compra válidas en los registros filtrados.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    {(() => {
                      const maxRecaudo = Math.max(
                        1,
                        ...analytics.dailySeries.map((d) => d.recaudo)
                      );
                      const maxBoletos = Math.max(
                        1,
                        ...analytics.dailySeries.map((d) => d.boletos)
                      );
                      return analytics.dailySeries
                        .slice()
                        .reverse()
                        .map((d) => {
                          const widthPct = Math.max(
                            3,
                            Math.round(((d.recaudo > 0 ? d.recaudo / maxRecaudo : d.boletos / maxBoletos)) * 100)
                          );
                          return (
                            <div
                              key={d.date}
                              className="grid grid-cols-12 items-center gap-3 text-xs py-1.5 px-2.5 rounded-xl bg-slate-950/60 border border-slate-800/70"
                            >
                              <div className="col-span-3 sm:col-span-2 font-mono font-bold text-slate-300">
                                {d.date}
                              </div>
                              <div className="col-span-5 sm:col-span-6">
                                <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-gradient-to-r from-emerald-600 to-emerald-400 rounded-full"
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                              </div>
                              <div className="col-span-4 text-right font-mono">
                                <span className="text-emerald-400 font-bold">
                                  {formatCOP(d.recaudo)}
                                </span>
                                <span className="text-slate-400 text-[10px] ml-2">
                                  ({d.boletos.toLocaleString()} bol.)
                                </span>
                              </div>
                            </div>
                          );
                        });
                    })()}
                  </div>
                )}
              </div>

              {/* Grid 2x2: Vendedores, Métodos de Pago, Canales, Cupones */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Ranking de Vendedores */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-3">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-400" />
                    Ranking por Vendedor ({analytics.sellersRanking.length})
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {analytics.sellersRanking.slice(0, 20).map((s, idx) => {
                      const topVal = Math.max(1, analytics.sellersRanking[0]?.recaudo || 1);
                      const pct = Math.max(4, Math.round((s.recaudo / topVal) * 100));
                      return (
                        <div key={idx} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-bold text-slate-200 truncate">
                              #{idx + 1} {s.vendedor}
                            </span>
                            <span className="font-mono font-bold text-emerald-400 shrink-0">
                              {formatCOP(s.recaudo)}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                            <span>{s.pedidos.toLocaleString()} pedidos</span>
                            <span>
                              {s.pagados.toLocaleString()} pag. · {s.cortesias.toLocaleString()} cort. ·{' '}
                              {s.boletos.toLocaleString()} total
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Recaudo por Método de Pago */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-3">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-indigo-400" />
                    Recaudo por Método de Pago ({analytics.paymentMethodsRanking.length})
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {analytics.paymentMethodsRanking.map((m, idx) => {
                      const topVal = Math.max(1, analytics.paymentMethodsRanking[0]?.recaudo || 1);
                      const pct = Math.max(4, Math.round((m.recaudo / topVal) * 100));
                      return (
                        <div key={idx} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-bold text-slate-200 truncate">{m.metodo}</span>
                            <span className="font-mono font-bold text-indigo-300 shrink-0">
                              {formatCOP(m.recaudo)}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                            <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                            <span>{m.pedidos.toLocaleString()} pedidos</span>
                            <span>{m.boletos.toLocaleString()} boletos</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Canales de Transacción */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-3">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
                    Canales de Transacción ({analytics.channelsRanking.length})
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {analytics.channelsRanking.map((c, idx) => {
                      const topVal = Math.max(1, analytics.channelsRanking[0]?.recaudo || 1);
                      const pct = Math.max(4, Math.round((c.recaudo / topVal) * 100));
                      return (
                        <div key={idx} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-bold text-slate-200 truncate">{c.canal}</span>
                            <span className="font-mono font-bold text-emerald-400 shrink-0">
                              {formatCOP(c.recaudo)}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                            <span>{c.pedidos.toLocaleString()} pedidos</span>
                            <span>{c.boletos.toLocaleString()} boletos</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Rendimiento de Cupones de Descuento */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-3">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Tag className="w-4 h-4 text-amber-400" />
                    Cupones de Descuento Utilizados ({analytics.couponsRanking.length})
                  </h3>
                  {analytics.couponsRanking.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">
                      No se registraron cupones de descuento en los pedidos filtrados.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {analytics.couponsRanking.map((c, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                        >
                          <div>
                            <span className="font-mono font-extrabold text-amber-300">{c.cupon}</span>
                            <span className="block text-[10px] text-slate-500 font-mono">
                              {c.pedidos.toLocaleString()} pedidos · {c.boletos.toLocaleString()} boletos
                            </span>
                          </div>
                          <span className="font-mono font-bold text-emerald-400">
                            {formatCOP(c.recaudo)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
