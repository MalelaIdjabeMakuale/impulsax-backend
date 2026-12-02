'use strict';

const express = require('express');
const { crearController } = require('../controllers/LicitacionController');

function crearRouter(service, timeoutMs) {
  const router = express.Router();
  router.get('/scrape', crearController(service, timeoutMs));
  return router;
}

module.exports = { crearRouter };
