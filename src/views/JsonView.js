'use strict';

const { parsearImporte } = require('../models/LicitacionModel');

function resultado(filtros, licitaciones) {
  return {
    total: licitaciones.length,
    filtros: {
      cpv: filtros.cpvs,
      fechaDesde: filtros.fechaDesde,
      fechaHasta: filtros.fechaHasta,
      importeHasta: parsearImporte(filtros.importeHasta)
    },
    licitaciones
  };
}

function error(message) {
  return { error: message };
}

module.exports = { resultado, error };
