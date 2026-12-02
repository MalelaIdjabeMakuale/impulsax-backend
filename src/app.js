'use strict';

const express = require('express');
const { ScraperService } = require('./services/ScraperService');
const { crearRouter } = require('./routes/licitaciones');

function crearApp({ service = new ScraperService(), timeoutMs = 600000 } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 120000) {
    throw new Error('SCRAPE_TIMEOUT_MS debe ser un entero de al menos 120000');
  }
  const app = express();
  app.use('/api/licitaciones', crearRouter(service, timeoutMs));
  return app;
}

if (require.main === module) {
  const timeoutMs = process.env.SCRAPE_TIMEOUT_MS === undefined ? 600000 : Number(process.env.SCRAPE_TIMEOUT_MS);
  const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválido');
  const server = crearApp({ timeoutMs }).listen(port, () => console.log(`API escuchando en el puerto ${port}`));
  server.requestTimeout = timeoutMs + 5000;
  server.setTimeout(timeoutMs + 5000);
}

module.exports = { crearApp };
