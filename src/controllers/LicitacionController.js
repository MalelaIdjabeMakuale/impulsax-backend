'use strict';

const { validarFiltros } = require('../models/LicitacionModel');
const JsonView = require('../views/JsonView');

function crearController(service, timeoutMs) {
  return async function scrape(req, res) {
    let filtros;
    try {
      filtros = validarFiltros(req.query);
    } catch (error) {
      return res.status(400).json(JsonView.error(error.message));
    }

    const abort = new AbortController();
    let expired = false;
    let timer;
    const deadline = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        expired = true;
        abort.abort();
        reject(new Error('La consulta superó el tiempo máximo'));
      }, timeoutMs);
    });
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on('close', onClose);
    req.setTimeout(timeoutMs + 5000);
    res.setTimeout(timeoutMs + 5000);
    try {
      const { licitaciones, paginasProcesadas } = await Promise.race([
        service.scrape(filtros, { signal: abort.signal }),
        deadline
      ]);
      if (expired) return res.status(504).json(JsonView.error('La consulta superó el tiempo máximo'));
      if (!res.destroyed) {
        console.log(`Consulta completada: ${licitaciones.length} expedientes en ${paginasProcesadas} páginas.`);
        return res.json(JsonView.resultado(filtros, licitaciones));
      }
    } catch (error) {
      if (res.destroyed) return;
      if (expired) return res.status(504).json(JsonView.error('La consulta superó el tiempo máximo'));
      console.error('Error al consultar el portal:', error);
      return res.status(502).json(JsonView.error('No se pudo completar la consulta al portal'));
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
  };
}

module.exports = { crearController };
