'use strict';

function limpiarTexto(value) {
  return String(value ?? '')
    .replace(/abre en (?:una )?(?:nueva pestaña|pestaña nueva|nueva ventana|ventana nueva)/gi, ' ')
    .replace(/licitación electrónica/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsearImporte(value) {
  const text = limpiarTexto(value).replace(/\s*(?:€|EUR)\s*/gi, '').trim();
  if (!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(text)) {
    throw new Error(`Importe español inválido: ${value}`);
  }
  const number = Number(text.replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(number)) throw new Error(`Importe fuera de rango: ${value}`);
  return number;
}

function crearLicitacion(data) {
  const result = {
    expediente: limpiarTexto(data.expediente),
    descripcion: limpiarTexto(data.descripcion),
    enlace: String(data.enlace ?? '').trim(),
    tipoContrato: limpiarTexto(data.tipoContrato),
    estado: limpiarTexto(data.estado),
    importe: parsearImporte(data.importe),
    presentacion: limpiarTexto(data.presentacion),
    organoContratacion: limpiarTexto(data.organoContratacion)
  };
  if (!result.expediente || !result.enlace || !result.tipoContrato ||
      !result.estado || !result.organoContratacion) {
    throw new Error('La fila de licitación no contiene todos los campos obligatorios');
  }
  let url;
  try {
    url = new URL(result.enlace);
  } catch {
    throw new Error('El enlace de la licitación no es una URL absoluta válida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('El enlace de la licitación debe usar HTTP o HTTPS');
  }
  return result;
}

function validarFiltros(query) {
  const allowed = new Set(['cpvs', 'fechaDesde', 'fechaHasta', 'importeHasta']);
  for (const key of Object.keys(query)) {
    if (!allowed.has(key)) throw new Error(`Parámetro desconocido: ${key}`);
  }
  const values = {
    cpvs: query.cpvs === undefined ? ['48000000', '72000000'] :
      (Array.isArray(query.cpvs) ? query.cpvs : [query.cpvs]).flatMap(value =>
        typeof value === 'string' ? value.split(',').map(item => item.trim()) : [value]),
    fechaDesde: query.fechaDesde ?? '24-11-2026',
    fechaHasta: query.fechaHasta ?? '24-11-2026',
    importeHasta: query.importeHasta ?? '70000,00'
  };
  if (!values.cpvs.length || values.cpvs.some(cpv => typeof cpv !== 'string' || !/^\d{8}$/.test(cpv)) ||
      new Set(values.cpvs).size !== values.cpvs.length) {
    throw new Error('cpvs debe contener códigos únicos de 8 dígitos separados por comas');
  }
  const dateValue = value => {
    if (typeof value !== 'string' || !/^\d{2}-\d{2}-\d{4}$/.test(value)) return NaN;
    const [day, month, year] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day ? date.getTime() : NaN;
  };
  const from = dateValue(values.fechaDesde);
  const to = dateValue(values.fechaHasta);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
    throw new Error('Las fechas deben ser válidas, usar DD-MM-AAAA y estar ordenadas');
  }
  if (typeof values.importeHasta !== 'string' ||
      !/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(values.importeHasta) ||
      parsearImporte(values.importeHasta) < 0) {
    throw new Error('importeHasta debe ser un importe español no negativo');
  }
  return values;
}

module.exports = { limpiarTexto, parsearImporte, crearLicitacion, validarFiltros };
