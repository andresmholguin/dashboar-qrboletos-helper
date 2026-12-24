'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Evento, EventAvailabilitySummary } from '@/types';
import { formatDateString, getEventTimestamp, getEventEndOfDayTimestamp } from '@/utils/dateFormatter';
import {
  Layers,
  Trash2,
  Star,
  ExternalLink,
  Eye,
  Globe,
  Palette,
  Settings,
  MoreVertical,
  Calendar,
  MapPin,
  Users,
  Ticket,
  Archive,
  BarChart3,
  ChevronDown,
  DollarSign,
  Armchair,
  Tag,
  RefreshCw,
} from 'lucide-react';
import { compareLocalities } from '@/lib/uploadedSalesDb';

interface EventCardProps {
  evento: Evento;
  availability?: EventAvailabilitySummary;
  isAvailabilityLoading?: boolean;
  onToggleFavorite: (id: string, currentStatus: boolean, rowId?: string) => void;
  onDeleteEvent: (id: string, rowId?: string) => void;
  onOpenLocalities: (evento: Evento) => void;
  onOpenArtworks?: (evento: Evento) => void;
  onConfigureSettings?: (evento: Evento) => void;
  onCheckAvailability?: (evento: Evento) => void;
  onArchiveEvent?: (id: string, archivado: boolean, rowId?: string) => void;
}

export default function EventCard({
  evento,
  availability,
  isAvailabilityLoading,
  onToggleFavorite,
  onDeleteEvent,
  onOpenLocalities,
  onOpenArtworks,
  onConfigureSettings,
  onCheckAvailability,
  onArchiveEvent,
}: EventCardProps) {
  const [imgError, setImgError] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isTabsMenuOpen, setIsTabsMenuOpen] = useState(false);
  const [isExtractingDiscounts, setIsExtractingDiscounts] = useState(false);
  const [cachedDiscountUrls, setCachedDiscountUrls] = useState<string[] | null>(null);
  const [bulkStatusMsg, setBulkStatusMsg] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsMenuRef = useRef<HTMLDivElement>(null);

  const handleFavoriteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const targetId = evento.id || evento.rowId;
    if (targetId) {
      onToggleFavorite(targetId, evento.favorito, evento.rowId);
    }
  };

  const handleDeleteClick = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setIsMenuOpen(false);
    const targetId = evento.id || evento.rowId;
    if (targetId && confirm(`¿Estás seguro de que deseas eliminar "${evento.nombre}"?`)) {
      onDeleteEvent(targetId, evento.rowId);
    }
  };

  // Cerrar menús al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
      if (tabsMenuRef.current && !tabsMenuRef.current.contains(event.target as Node)) {
        setIsTabsMenuOpen(false);
      }
    };
    if (isMenuOpen || isTabsMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isMenuOpen, isTabsMenuOpen]);

  let rawImg = evento.imageUrl || (evento as any).imagen || '';
  // Si la imagen proviene del carrusel de banners horizontales (/banners/), sustituir por el afiche vertical canónico (720x639)
  if (evento.id && (rawImg.includes('/banners/') || !rawImg)) {
    rawImg = `https://d1bw1k6fnbki29.cloudfront.net/eventos/${evento.id}/home.jpg`;
  }
  const imageSrc = rawImg;
  useEffect(() => {
    setImgError(false);
  }, [imageSrc]);
  const isArchived = Boolean(evento.archivado);
  const eventEndTime = evento.fecha ? getEventEndOfDayTimestamp(evento.fecha) : Infinity;
  const isFinalized = eventEndTime !== Infinity && Date.now() > eventEndTime;
  const isOnSale = !isArchived && evento.enVenta !== false;
  const localitiesCount = evento.localidades?.length || 0;

  // Localidades ordenadas canónicamente para abrir pestañas en orden limpio
  const sortedLocalities = [...(evento.localidades || [])].sort((a, b) =>
    compareLocalities(a.nombre || '', b.nombre || '')
  );

  const makeAbsoluteUrl = (rawUrl: string): string => {
    if (!rawUrl) return '';
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
    let origin = 'https://dashboard.qrboletos.com';
    if (evento.urlBase) {
      try {
        origin = new URL(evento.urlBase).origin;
      } catch {
        // default origin
      }
    }
    return rawUrl.startsWith('/') ? `${origin}${rawUrl}` : `${origin}/${rawUrl}`;
  };

  const configTargets = sortedLocalities
    .map((loc) => loc.links?.find((l) => l.label === 'Configuración')?.url || loc.url)
    .filter((url): url is string => Boolean(url));

  const priceTargets = sortedLocalities
    .map((loc) => loc.links?.find((l) => l.label === 'Precios')?.url)
    .filter((url): url is string => Boolean(url));

  const seatTargets = sortedLocalities
    .map((loc) => loc.links?.find((l) => l.label === 'Acomodación')?.url)
    .filter((url): url is string => Boolean(url));

  const showBulkMsg = (type: 'info' | 'error', text: string, ms = 4500) => {
    setBulkStatusMsg({ type, text });
    setTimeout(() => {
      setBulkStatusMsg((prev) => (prev?.text === text ? null : prev));
    }, ms);
  };

  const openUrlsInTabs = (targets: string[], typeLabel: string) => {
    const absoluteUrls = targets.map(makeAbsoluteUrl).filter(Boolean);
    if (absoluteUrls.length === 0) {
      showBulkMsg('error', `No se encontraron enlaces de ${typeLabel}.`);
      return;
    }

    showBulkMsg('info', `Abriendo ${absoluteUrls.length} pestañas de ${typeLabel}...`);

    let blocked = false;
    absoluteUrls.forEach((url, idx) => {
      setTimeout(() => {
        try {
          const w = window.open(url, '_blank');
          if (!w || w.closed || typeof w.closed === 'undefined') {
            if (!blocked) {
              blocked = true;
              showBulkMsg('error', 'El navegador bloqueó algunas ventanas emergentes. Permite pop-ups.', 6000);
            }
          }
        } catch {
          if (!blocked) {
            blocked = true;
            showBulkMsg('error', 'El navegador bloqueó algunas ventanas emergentes.', 6000);
          }
        }
      }, idx * 100);
    });
  };

  const handleOpenAllDiscounts = async () => {
    setIsTabsMenuOpen(false);
    if (cachedDiscountUrls && cachedDiscountUrls.length > 0) {
      openUrlsInTabs(cachedDiscountUrls, 'Descuentos');
      return;
    }

    const showUrl =
      evento.urlBase ||
      (evento.promoterId && evento.eventId && evento.showId
        ? `https://dashboard.qrboletos.com/promoters/${evento.promoterId}/events/${evento.eventId}/shows/${evento.showId}`
        : '');

    if (!showUrl) {
      showBulkMsg('error', 'El evento no tiene URL base de show configurada.');
      return;
    }

    setIsExtractingDiscounts(true);
    showBulkMsg('info', 'Consultando precios para abrir descuentos...', 12000);
    try {
      const res = await fetch('/api/chrome/extract-coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          showUrl,
          sections: sortedLocalities.map((l) => ({ id: l.id, nombre: l.nombre })),
          openInChrome: false,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (data.code === 'CHROME_OFFLINE') {
          throw new Error('Chrome no responde en puerto 9222. Inicia "Iniciar_Chrome_Boleteria.bat".');
        }
        throw new Error(data.error || 'No se pudieron extraer las URLs de descuentos.');
      }

      const urls: string[] = data.urls || [];
      setCachedDiscountUrls(urls);

      if (urls.length === 0) {
        showBulkMsg('info', 'No se encontraron precios comerciales para descuentos.');
        return;
      }

      openUrlsInTabs(urls, 'Descuentos');
    } catch (err: any) {
      showBulkMsg('error', err.message || 'Error consultando descuentos.', 6000);
    } finally {
      setIsExtractingDiscounts(false);
    }
  };

  // URLs directas a Informes y Etapas del evento en QRBoletos
  let reportsUrl = '';
  let phasesUrl = '';
  if (evento.urlBase) {
    const m = evento.urlBase.match(/^(https?:\/\/[^\/]+)\/promoters\/([^\/]+)\/events\/([^\/]+)\/shows\/([^\/?#.]+)/i);
    if (m) {
      const [, origin, pId, eId, sId] = m;
      reportsUrl = `${origin}/promoters/${pId}/events/${eId}/shows/${sId}/reports/sales/summary.aspx`;
      phasesUrl = `${origin}/promoters/${pId}/events/${eId}/shows/${sId}/phases.aspx`;
    } else {
      const clean = evento.urlBase.replace(/\/sections.*$/i, '').replace(/\.aspx.*$/i, '').replace(/\/$/, '');
      reportsUrl = `${clean}/reports/sales/summary.aspx`;
      phasesUrl = `${clean}/phases.aspx`;
    }
  } else if (evento.promoterId && evento.eventId && evento.showId) {
    reportsUrl = `https://dashboard.qrboletos.com/promoters/${evento.promoterId}/events/${evento.eventId}/shows/${evento.showId}/reports/sales/summary.aspx`;
    phasesUrl = `https://dashboard.qrboletos.com/promoters/${evento.promoterId}/events/${evento.eventId}/shows/${evento.showId}/phases.aspx`;
  }

  return (
    <article
      className={`group relative bg-slate-900 border rounded-2xl p-4 sm:p-5 shadow-lg hover:shadow-2xl transition-all duration-200 flex flex-col justify-between focus-within:ring-2 focus-within:ring-emerald-500/80 ${
        isMenuOpen || isTabsMenuOpen ? 'z-30' : 'z-0'
      } ${isArchived
        ? 'border-slate-800/80 bg-slate-950/70 hover:border-slate-700'
        : !isOnSale
        ? 'border-amber-500/30 hover:border-amber-500/60 bg-gradient-to-b from-slate-900 via-slate-900 to-amber-950/15'
        : 'border-slate-800 hover:border-slate-700/80 hover:shadow-emerald-950/10'
        }`}
      aria-labelledby={`event-title-${evento.id}`}
    >
      <div>
        {/* 1. Flyer / Banner del Evento */}
        <div
          onDoubleClick={() => onOpenLocalities(evento)}
          title="Doble clic para ver localidades"
          className="w-full aspect-[80/60] relative rounded-xl mb-3.5 border border-slate-800/90 bg-slate-950 flex items-center justify-center group-hover:border-emerald-500/40 transition-all cursor-pointer select-none"
        >
          {/* Contenedor con overflow-hidden para la imagen y el gradiente */}
          <div className="absolute inset-0 rounded-xl overflow-hidden">
            {imageSrc && !imgError ? (
              <img
                src={imageSrc}
                alt={`Afiche del evento ${evento.nombre}`}
                onError={() => setImgError(true)}
                className="w-full h-full object-cover object-top scale-[1.02] group-hover:scale-[1.08] transition-transform duration-1000 ease-out"
                loading="lazy"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 flex flex-col items-center justify-center text-slate-500 font-mono text-[11px] tracking-wider select-none uppercase font-bold gap-1.5">
                <Layers className="w-6 h-6 text-slate-700" />
                <span>QRBoletos</span>
              </div>
            )}

            {/* Gradiente sutil para legibilidad de badges */}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/30 via-transparent to-black/60 pointer-events-none" />
          </div>

          {/* Badges Superiores Izquierdos: ID y Estado */}
          <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 flex-wrap z-10" onDoubleClick={(e) => e.stopPropagation()}>
            {evento.id && (
              <span className="bg-black/80 backdrop-blur-md text-emerald-400 border border-emerald-500/40 px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold shadow-md">
                #{evento.id}
              </span>
            )}
            {isArchived ? (
              <span className="backdrop-blur-md px-2 py-0.5 rounded-lg text-[10px] font-bold tracking-wide shadow-md flex items-center gap-1 bg-slate-950/90 text-slate-400 border border-slate-700/80">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                <span>ARCHIVADO</span>
              </span>
            ) : isFinalized ? (
              <span className="backdrop-blur-md px-2 py-0.5 rounded-lg text-[10px] font-bold tracking-wide shadow-md flex items-center gap-1 bg-slate-900/90 text-slate-300 border border-slate-700/80">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                <span>FINALIZADO</span>
              </span>
            ) : isOnSale ? (
              <span className="backdrop-blur-md px-2 py-0.5 rounded-lg text-[10px] font-bold tracking-wide shadow-md flex items-center gap-1 bg-emerald-950/90 text-emerald-300 border border-emerald-500/50">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>A LA VENTA</span>
              </span>
            ) : (
              <span className="backdrop-blur-md px-2 py-0.5 rounded-lg text-[10px] font-bold tracking-wide shadow-md flex items-center gap-1 bg-amber-950/90 text-amber-300 border border-amber-500/50">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                <span>CONFIGURACIÓN</span>
              </span>
            )}
          </div>

          {/* Acciones Rápidas en Esquina Superior Derecha: Favorito y Menú de Opciones */}
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-20" onDoubleClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={handleFavoriteClick}
              aria-label={evento.favorito ? `Quitar ${evento.nombre} de favoritos` : `Marcar ${evento.nombre} como favorito`}
              title={evento.favorito ? 'Quitar de favoritos' : 'Marcar como favorito'}
              className={`p-2 rounded-xl backdrop-blur-md border transition-all cursor-pointer shadow-md active:scale-90 ${evento.favorito
                ? 'bg-amber-500/20 text-amber-400 border-amber-500/50 hover:bg-amber-500/30'
                : 'bg-black/60 text-slate-300 border-white/10 hover:text-amber-400 hover:bg-black/80'
                }`}
            >
              <Star className="w-3.5 h-3.5" fill={evento.favorito ? 'currentColor' : 'none'} />
            </button>

            {/* Menú Contextual Dropdown */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsMenuOpen(!isMenuOpen);
                }}
                aria-label={`Opciones adicionales para ${evento.nombre}`}
                aria-expanded={isMenuOpen}
                className="p-2 rounded-xl bg-black/60 hover:bg-black/80 text-slate-200 hover:text-white backdrop-blur-md border border-white/10 transition-all cursor-pointer shadow-md active:scale-90"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {isMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-52 max-h-[80vh] overflow-y-auto bg-slate-900/98 backdrop-blur-xl border border-slate-700/80 rounded-xl shadow-2xl py-1.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150 space-y-0.5">
                  {evento.enlace && (
                    <a
                      href={evento.enlace}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setIsMenuOpen(false)}
                      aria-label={`Abrir página oficial de ${evento.nombre} en qrboletos.com`}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Ver en QRBoletos.com</span>
                    </a>
                  )}
                  {reportsUrl && (
                    <a
                      href={reportsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setIsMenuOpen(false)}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Informes de Ventas</span>
                    </a>
                  )}
                  {phasesUrl && (
                    <a
                      href={phasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setIsMenuOpen(false)}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors"
                    >
                      <Layers className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span>Etapas de Venta</span>
                    </a>
                  )}
                  {onOpenArtworks && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        onOpenArtworks(evento);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Palette className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>Actualizar Artes</span>
                    </button>
                  )}
                  {onConfigureSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        onConfigureSettings(evento);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>Configurar Evento</span>
                    </button>
                  )}
                  {onCheckAvailability && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        onCheckAvailability(evento);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Ticket className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Aforo y Cupos en Vivo</span>
                    </button>
                  )}
                  {onArchiveEvent && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        onArchiveEvent(evento.id || evento.rowId || '', !isArchived, evento.rowId);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800/80 flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{isArchived ? 'Desarchivar Evento' : 'Archivar Evento'}</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-slate-800" />
                  <button
                    type="button"
                    onClick={handleDeleteClick}
                    className="w-full px-3 py-2 text-left text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Eliminar Evento</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. Jerarquía Tipográfica y Metadatos del Evento */}
        <div className="space-y-1.5 mb-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <Calendar className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <time dateTime={evento.fecha} className="tracking-wide">
              {formatDateString(evento.fecha)}
            </time>
          </div>

          <h3
            id={`event-title-${evento.id}`}
            className="text-base font-bold text-slate-100 group-hover:text-emerald-400 transition-colors line-clamp-2 leading-snug"
            title={evento.nombre}
          >
            {evento.nombre}
          </h3>

          {/* Barra de Progresión de Aforo Vendido y Total */}
          <div className="pt-2 pb-1 space-y-1.5">
            {isAvailabilityLoading ? (
              <div className="space-y-1.5 animate-pulse">
                <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                  <span>Consultando aforo...</span>
                  <span className="w-12 h-3 bg-slate-800 rounded"></span>
                </div>
                <div className="h-2 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                  <div className="h-full bg-slate-800 w-1/3 rounded-full animate-pulse" />
                </div>
              </div>
            ) : availability ? (
              <>
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-slate-400 font-medium flex items-center gap-1">
                    <Ticket className="w-3 h-3 text-emerald-400" />
                    <span>Aforo Vendido:</span>
                  </span>
                  <span className="font-bold text-slate-200">
                    <span className="text-emerald-400">{availability.totalVendidos.toLocaleString()}</span>
                    <span className="text-slate-500"> / </span>
                    <span>{availability.totalAforo.toLocaleString()}</span>
                    <span className="text-slate-400 text-[10px] ml-1">({availability.porcentaje}%)</span>
                  </span>
                </div>
                <div className="h-2 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/90 shadow-inner">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      availability.porcentaje >= 95
                        ? 'bg-gradient-to-r from-amber-500 to-rose-500'
                        : availability.porcentaje >= 60
                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        : 'bg-gradient-to-r from-cyan-500 to-emerald-400'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(availability.porcentaje > 0 ? 3 : 0, availability.porcentaje))}%` }}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span className="flex items-center gap-1">
                    <Ticket className="w-3 h-3 opacity-40" />
                    <span>Aforo Vendido:</span>
                  </span>
                  <span className="text-[10px]">Sin datos en API</span>
                </div>
                <div className="h-2 w-full bg-slate-950/80 rounded-full border border-slate-850 overflow-hidden">
                  <div className="h-full w-0 bg-slate-800" />
                </div>
              </div>
            )}
          </div>

          {evento.espectaculo && evento.espectaculo !== evento.nombre && (
            <p className="text-xs text-amber-300/90 font-medium line-clamp-1 flex items-center gap-1">
              <span className="text-slate-400 font-normal">Función:</span> {evento.espectaculo}
            </p>
          )}

          {evento.sitio && (
            <p className="flex items-center gap-1.5 text-xs text-slate-300 line-clamp-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>{evento.sitio}</span>
            </p>
          )}
        </div>
      </div>

      {/* 3. Acciones y Pie de Tarjeta */}
      <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
        {/* Contadores y Fecha de Registro (Contraste > 5:1) */}
        <div className="flex items-center justify-between text-xs text-slate-300">
          <span className="flex items-center gap-1.5 font-medium">
            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{localitiesCount} Localidad{localitiesCount !== 1 ? 'es' : ''}</span>
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            {evento.fechaCreacion ? `Añadido: ${evento.fechaCreacion}` : `ID: #${evento.id}`}
          </span>
        </div>

        {/* Botón Principal de Ancho Completo: Gestionar Localidades */}
        <button
          type="button"
          onClick={() => onOpenLocalities(evento)}
          aria-label={`Gestionar aforo y localidades de ${evento.nombre}`}
          className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${localitiesCount > 0
            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40'
            : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
            }`}
        >
          <Eye className="w-4 h-4 shrink-0" />
          <span>Gestionar Localidades</span>
          {localitiesCount > 0 && (
            <span className="bg-black/25 text-white text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ml-0.5">
              {localitiesCount}
            </span>
          )}
        </button>

        {/* Barra de Acciones Secundarias Rápidas: Selector Abrir Pestañas + Botón Informes */}
        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          {/* Izquierda: Selector desplegable para abrir todas las pestañas */}
          <div className="relative" ref={tabsMenuRef}>
            <button
              type="button"
              disabled={localitiesCount === 0 || isExtractingDiscounts}
              onClick={(e) => {
                e.stopPropagation();
                setIsTabsMenuOpen((prev) => !prev);
              }}
              aria-expanded={isTabsMenuOpen}
              title={
                localitiesCount === 0
                  ? 'Extrae localidades primero'
                  : 'Abrir todas las pestañas de Precios, Asientos, Descuentos o Configuración'
              }
              className={`w-full py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-1 border transition-all ${
                localitiesCount === 0
                  ? 'bg-slate-900/60 text-slate-500 border-slate-800/80 cursor-not-allowed opacity-60'
                  : isTabsMenuOpen
                  ? 'bg-slate-800 text-white border-emerald-500/50 ring-1 ring-emerald-500/30 cursor-pointer'
                  : 'bg-slate-800/80 hover:bg-slate-800 text-slate-200 hover:text-white border-slate-700/60 hover:border-emerald-500/40 cursor-pointer active:scale-95'
              }`}
            >
              <span className="flex items-center gap-1.5 truncate">
                {isExtractingDiscounts ? (
                  <RefreshCw className="w-3.5 h-3.5 text-purple-400 animate-spin shrink-0" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span className="truncate">
                  {isExtractingDiscounts ? 'Consultando...' : 'Abrir pestañas'}
                </span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                  isTabsMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isTabsMenuOpen && localitiesCount > 0 && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 bottom-full mb-1.5 w-52 bg-slate-900/98 backdrop-blur-xl border border-slate-700/80 rounded-xl shadow-2xl py-1.5 z-50 animate-in fade-in slide-in-from-bottom-1 duration-150 space-y-0.5"
              >
                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800/80 mb-0.5">
                  Abrir todas en pestañas
                </div>

                <button
                  type="button"
                  disabled={priceTargets.length === 0}
                  onClick={() => {
                    setIsTabsMenuOpen(false);
                    openUrlsInTabs(priceTargets, 'Precios');
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2">
                    <DollarSign className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Precios</span>
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-amber-300 border border-slate-800">
                    {priceTargets.length}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={seatTargets.length === 0}
                  onClick={() => {
                    setIsTabsMenuOpen(false);
                    openUrlsInTabs(seatTargets, 'Asientos');
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2">
                    <Armchair className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>Asientos</span>
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-sky-300 border border-slate-800">
                    {seatTargets.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenAllDiscounts}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Tag className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span>Descuentos</span>
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-purple-300 border border-slate-800">
                    {cachedDiscountUrls ? cachedDiscountUrls.length : '%'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={configTargets.length === 0}
                  onClick={() => {
                    setIsTabsMenuOpen(false);
                    openUrlsInTabs(configTargets, 'Configuración');
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2">
                    <Settings className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>Configuración</span>
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950 text-fuchsia-300 border border-slate-800">
                    {configTargets.length}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Derecha: Botón directo a Informes de Ventas en QRBoletos (summary.aspx) */}
          {reportsUrl ? (
            <a
              href={reportsUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-slate-800/80 hover:bg-slate-800 text-emerald-300 hover:text-emerald-200 border border-slate-700/60 hover:border-emerald-500/40 transition-all cursor-pointer active:scale-95"
              title="Abrir Informe de Ventas en QRBoletos (summary.aspx)"
            >
              <BarChart3 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Informes</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-slate-900/60 text-slate-500 border border-slate-800/80 cursor-not-allowed opacity-60"
              title="Este evento aún no tiene URL de show configurada"
            >
              <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              <span>Informes</span>
            </button>
          )}
        </div>

        {/* Aviso temporal al abrir pestañas o extraer descuentos */}
        {bulkStatusMsg && (
          <div
            className={`text-[10px] px-2.5 py-1.5 rounded-lg border font-medium leading-snug ${
              bulkStatusMsg.type === 'error'
                ? 'bg-rose-950/40 border-rose-500/30 text-rose-300'
                : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
            }`}
          >
            {bulkStatusMsg.text}
          </div>
        )}
      </div>
    </article>
  );
}
